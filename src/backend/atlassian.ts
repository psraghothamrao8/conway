/**
 * Read-only Jira + Confluence access, always as the current user (asUser).
 * Each resolver call does one small slice of work so it stays far below the 25 s limit.
 */
import api, { route } from '@forge/api';
import type { RawChangelog, RawIssue, RawPage } from '../engine';

const TEAM_SCHEMA = 'com.atlassian.jira.plugin.system.customfieldtypes:atlassian-team';

async function jira<T>(r: ReturnType<typeof route>, init?: { method?: string; body?: string }): Promise<T> {
  const res = await api.asUser().requestJira(r, {
    method: init?.method ?? 'GET',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: init?.body,
  });
  if (!res.ok) throw new Error(`Jira ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as T;
}

async function wiki<T>(r: ReturnType<typeof route>, init?: { method?: string; body?: string | Buffer; headers?: Record<string, string> }): Promise<T> {
  const res = await api.asUser().requestConfluence(r, {
    method: init?.method ?? 'GET',
    headers: { Accept: 'application/json', ...(init?.body && typeof init.body === 'string' ? { 'Content-Type': 'application/json' } : {}), ...(init?.headers ?? {}) },
    body: init?.body as never,
  });
  if (!res.ok) throw new Error(`Confluence ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as T;
}

/** Bounded parallelism (p-limit style) without a dependency. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const k = i++;
      out[k] = await fn(items[k]);
    }
  });
  await Promise.all(workers);
  return out;
}

// ---------------------------------------------------------------- Jira

export async function findTeamField(): Promise<string | null> {
  try {
    const fields = await jira<{ id: string; schema?: { custom?: string } }[]>(route`/rest/api/3/field`);
    return fields.find((f) => f.schema?.custom === TEAM_SCHEMA)?.id ?? null;
  } catch {
    return null;
  }
}

interface JiraIssue {
  id: string;
  key: string;
  fields: Record<string, any>;
}

export async function searchPage(args: { nextPageToken?: string; windowDays: number; teamField: string | null }) {
  const fields = ['summary', 'project', 'issuetype', 'parent', 'assignee', 'status', 'created', 'updated', 'issuelinks', 'comment'];
  if (args.teamField) fields.push(args.teamField);
  const body = {
    jql: `updated >= -${Math.max(7, Math.min(180, args.windowDays))}d ORDER BY updated DESC`,
    fields,
    maxResults: 100,
    ...(args.nextPageToken ? { nextPageToken: args.nextPageToken } : {}),
  };
  // Cursor-based /search/jql (the old /search is deprecated)
  const res = await jira<{ issues: JiraIssue[]; nextPageToken?: string; isLast?: boolean }>(route`/rest/api/3/search/jql`, { method: 'POST', body: JSON.stringify(body) });
  const users: Record<string, string> = {};
  const ids: Record<string, string> = {};
  const issues: RawIssue[] = res.issues.map((it) => {
    const f = it.fields;
    ids[it.id] = it.key;
    if (f.assignee?.accountId) users[f.assignee.accountId] = f.assignee.displayName;
    const commenters = (f.comment?.comments ?? []).slice(-30).map((c: any) => {
      if (c.author?.accountId) users[c.author.accountId] = c.author.displayName;
      return { author: c.author?.accountId, at: c.created };
    });
    const blockedBy: string[] = [];
    for (const l of f.issuelinks ?? []) if (/block/i.test(l.type?.name ?? '') && l.inwardIssue?.key) blockedBy.push(l.inwardIssue.key);
    const team = args.teamField ? f[args.teamField] : null;
    return {
      key: it.key,
      summary: String(f.summary ?? '').slice(0, 140),
      project: f.project?.key ?? 'PROJ',
      isEpic: f.issuetype?.hierarchyLevel === 1 || f.issuetype?.name === 'Epic',
      parentKey: f.parent?.key ?? null,
      assignee: f.assignee?.accountId ?? null,
      statusCategory: f.status?.statusCategory?.key ?? 'indeterminate',
      created: f.created,
      updated: f.updated,
      blockedBy,
      commenters: commenters.filter((c: { author?: string }) => !!c.author),
      team: team && (team.id || team.teamId) ? { id: String(team.id ?? team.teamId), name: String(team.name ?? team.title ?? 'Team') } : null,
    };
  });
  return { issues, users, ids, nextPageToken: res.isLast ? undefined : res.nextPageToken };
}

/** Assignee + status history for up to 40 issues (bulk API, falling back to per-issue). */
export async function changelogs(keys: { id: string; key: string }[]): Promise<RawChangelog[]> {
  const blank = (key: string): RawChangelog => ({ key, assignees: [], statuses: [] });
  const byId = new Map(keys.map((k) => [k.id, k.key]));
  try {
    const out = new Map<string, RawChangelog>();
    let token: string | undefined;
    do {
      const res = await jira<{ issueChangeLogs: { issueId: string; changeHistories: { created: string; items: { fieldId?: string; field: string; to?: string | null }[] }[] }[]; nextPageToken?: string }>(
        route`/rest/api/3/changelog/bulkfetch`,
        { method: 'POST', body: JSON.stringify({ issueIdsOrKeys: keys.map((k) => k.id), fieldIds: ['assignee', 'status'], maxResults: 1000, ...(token ? { nextPageToken: token } : {}) }) },
      );
      for (const log of res.issueChangeLogs ?? []) {
        const key = byId.get(log.issueId) ?? log.issueId;
        const cl = out.get(key) ?? blank(key);
        for (const h of log.changeHistories)
          for (const item of h.items) {
            if ((item.fieldId ?? item.field) === 'assignee') cl.assignees.push({ to: item.to ?? null, at: h.created });
            if ((item.fieldId ?? item.field) === 'status') cl.statuses.push({ at: h.created });
          }
        out.set(key, cl);
      }
      token = res.nextPageToken;
    } while (token);
    return keys.map((k) => sortCl(out.get(k.key) ?? blank(k.key)));
  } catch {
    return mapLimit(keys, 6, async (k) => {
      try {
        const res = await jira<{ values: { created: string; items: { field: string; fieldId?: string; to?: string | null }[] }[] }>(route`/rest/api/3/issue/${k.key}/changelog?maxResults=100`);
        const cl = blank(k.key);
        for (const h of res.values)
          for (const item of h.items) {
            if ((item.fieldId ?? item.field) === 'assignee') cl.assignees.push({ to: item.to ?? null, at: h.created });
            if ((item.fieldId ?? item.field) === 'status') cl.statuses.push({ at: h.created });
          }
        return sortCl(cl);
      } catch {
        return blank(k.key);
      }
    });
  }
}

function sortCl(cl: RawChangelog): RawChangelog {
  cl.assignees.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  cl.statuses.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return cl;
}

export async function userNames(accountIds: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (let i = 0; i < accountIds.length; i += 50) {
    const chunk = accountIds.slice(i, i + 50);
    const qs = chunk.map((a) => `accountId=${encodeURIComponent(a)}`).join('&');
    try {
      const res = await jira<{ values: { accountId: string; displayName: string; accountType?: string }[] }>(route`/rest/api/3/user/bulk?maxResults=50&${qs as unknown as never}`);
      for (const u of res.values) if (u.accountType !== 'app') out[u.accountId] = u.displayName;
    } catch {
      /* names are optional; unknown people are dropped */
    }
  }
  return out;
}

// ---------------------------------------------------------------- Confluence

export async function pagesPage(cursor?: string) {
  const res = cursor
    ? await wiki<{ results: any[]; _links?: { next?: string } }>(route`/wiki/api/v2/pages?limit=100&sort=-modified-date&cursor=${cursor}`)
    : await wiki<{ results: any[]; _links?: { next?: string } }>(route`/wiki/api/v2/pages?limit=100&sort=-modified-date`);
  const next = res._links?.next ? new URL(res._links.next, 'https://x').searchParams.get('cursor') ?? undefined : undefined;
  return {
    pages: res.results.map((p) => ({ id: String(p.id), title: String(p.title ?? ''), spaceId: String(p.spaceId), authorId: p.authorId, createdAt: p.createdAt, version: p.version?.number ?? 1 })),
    cursor: next,
  };
}

export async function pageActivity(ids: { id: string; title: string; spaceId: string; authorId: string; createdAt: string }[]): Promise<RawPage[]> {
  return mapLimit(ids, 6, async (p) => {
    const page: RawPage = { ...p, versions: [], commenters: [] };
    try {
      const v = await wiki<{ results: { authorId: string; createdAt: string }[] }>(route`/wiki/api/v2/pages/${p.id}/versions?limit=50`);
      page.versions = v.results.filter((x) => x.authorId).map((x) => ({ authorId: x.authorId, at: x.createdAt }));
    } catch {
      page.versions = [{ authorId: p.authorId, at: p.createdAt }];
    }
    try {
      const c = await wiki<{ results: { version?: { authorId: string; createdAt: string } }[] }>(route`/wiki/api/v2/pages/${p.id}/footer-comments?limit=50`);
      page.commenters = c.results.filter((x) => x.version?.authorId).map((x) => ({ authorId: x.version!.authorId, at: x.version!.createdAt }));
    } catch {
      /* comments are optional */
    }
    return page;
  });
}

export async function spaceNames(ids: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (let i = 0; i < ids.length; i += 50) {
    const qs = ids.slice(i, i + 50).join(',');
    try {
      const res = await wiki<{ results: { id: string; name: string }[] }>(route`/wiki/api/v2/spaces?ids=${qs}&limit=50`);
      for (const s of res.results) out[String(s.id)] = s.name;
    } catch {
      /* optional */
    }
  }
  return out;
}

export async function writableSpaces() {
  const res = await wiki<{ results: { id: string; key: string; name: string; type: string }[] }>(route`/wiki/api/v2/spaces?limit=50&status=current&sort=name`);
  return res.results.map((s) => ({ id: String(s.id), key: s.key, name: s.name }));
}

/**
 * Reorg Readiness Brief: a v2 page in *storage format*, then the PNG via the v1
 * attachment API so <ac:image><ri:attachment/></ac:image> renders it.
 */
export async function publishBrief(args: { spaceId: string; title: string; storage: string; pngBase64: string; filename: string }) {
  const page = await wiki<{ id: string; _links: { webui: string; base?: string } }>(route`/wiki/api/v2/pages`, {
    method: 'POST',
    body: JSON.stringify({ spaceId: args.spaceId, status: 'current', title: args.title, body: { representation: 'storage', value: args.storage } }),
  });
  if (args.pngBase64) {
    const boundary = `----conway${Date.now().toString(16)}`;
    const png = Buffer.from(args.pngBase64, 'base64');
    const head = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${args.filename}"\r\nContent-Type: image/png\r\n\r\n`,
      'utf8',
    );
    const mid = Buffer.from(`\r\n--${boundary}\r\nContent-Disposition: form-data; name="minorEdit"\r\n\r\ntrue\r\n--${boundary}--\r\n`, 'utf8');
    const res = await api.asUser().requestConfluence(route`/wiki/rest/api/content/${page.id}/child/attachment`, {
      method: 'PUT',
      headers: { 'X-Atlassian-Token': 'nocheck', 'Content-Type': `multipart/form-data; boundary=${boundary}`, Accept: 'application/json' },
      body: Buffer.concat([head, png, mid]) as never,
    });
    if (!res.ok) throw new Error(`Attachment upload failed (${res.status})`);
  }
  return { id: page.id, webui: page._links.webui, base: page._links.base };
}

// ---------------------------------------------------------------- Teamwork Graph (Preview)

const TWG_USER_TEAMS = `query conway_userTeams($userId: ID!, $first: Int, $after: String) {
  atlassianUserInTeams(userId: $userId, first: $first, after: $after) {
    edges { node { ... on AtlassianTeam { id displayName } } }
    pageInfo { hasNextPage endCursor }
  }
}`;

/**
 * Team memberships from the Teamwork Graph (curated query, asUser only).
 * A missing scope or consent returns empty data with HTTP 200, so errors in the
 * body are treated as "could not read", never as "no teams".
 */
export async function twgTeams(accountIds: string[]): Promise<{ teams: Record<string, { id: string; name: string }[]>; error?: string }> {
  const teams: Record<string, { id: string; name: string }[]> = {};
  let error: string | undefined;
  await mapLimit(accountIds, 3, async (accountId) => {
    const out: { id: string; name: string }[] = [];
    let after: string | undefined;
    for (let page = 0; page < 4; page++) {
      try {
        const res = await api.asUser().requestTeamworkGraph(TWG_USER_TEAMS, { userId: `ari:cloud:identity::user/${accountId}`, first: 25, after }, 'conway_userTeams');
        const body = (await res.json()) as { data?: any; errors?: { message: string }[] };
        if (body.errors?.length) {
          error = body.errors[0].message.slice(0, 160);
          break;
        }
        const conn = body.data?.atlassianUserInTeams;
        for (const e of conn?.edges ?? []) if (e?.node?.id) out.push({ id: String(e.node.id), name: String(e.node.displayName ?? 'Team') });
        if (!conn?.pageInfo?.hasNextPage) break;
        after = conn.pageInfo.endCursor;
      } catch (e) {
        error = (e as Error).message.slice(0, 160);
        break;
      }
    }
    if (out.length) teams[accountId] = out;
  });
  return { teams, error };
}
