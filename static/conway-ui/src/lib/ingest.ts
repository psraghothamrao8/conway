/**
 * "Your Site" ingestion, driven from the browser as a series of small resolver
 * calls (each well under Forge's 25 s limit), with live telemetry on the loading card.
 */
import { assembleSnapshot, discover, type RawChangelog, type RawIssue, type RawPage, type Snapshot } from '@engine';
import { invoke } from './backend';
import type { LoadStage } from './store';

export type IngestResult = { kind: 'ok'; snapshot: Snapshot } | { kind: 'sparse'; message: string; snapshot?: Snapshot };

const WINDOW_DAYS = 90;
const MAX_JIRA_PAGES = 20; // 100 issues per call → up to 2,000 issues
const MAX_CHANGELOG_ISSUES = 400;
const MAX_PAGE_LISTS = 5; // 100 pages per call → up to 500
const TOP_PAGES = 120;

export async function ingestSite(onStages: (s: LoadStage[]) => void): Promise<IngestResult> {
  const stages: LoadStage[] = [
    { key: 'roster', label: 'Team field & roster', state: 'pending' },
    { key: 'jira', label: 'Issues & epics (90 days)', state: 'pending' },
    { key: 'changelog', label: 'Assignee changelogs', state: 'pending' },
    { key: 'twg', label: 'Teamwork Graph teams', state: 'pending' },
    { key: 'confluence', label: 'Confluence pages', state: 'pending' },
    { key: 'activity', label: 'Page authorship (top 120)', state: 'pending' },
    { key: 'graph', label: 'Collaboration graph', state: 'pending' },
    { key: 'louvain', label: 'Louvain communities', state: 'pending' },
  ];
  const set = (key: string, patch: Partial<LoadStage>) => {
    const i = stages.findIndex((s) => s.key === key);
    stages[i] = { ...stages[i], ...patch };
    onStages(stages.map((s) => ({ ...s })));
  };
  onStages(stages);

  set('roster', { state: 'active' });
  const init = await invoke<{ teamField: string | null; siteUrl: string | null }>('ingest:init');
  set('roster', { state: 'done', count: init.teamField ? 1 : 0, label: init.teamField ? 'Team field found (Teamwork Graph teams)' : 'No Team field: project = team' });

  set('jira', { state: 'active' });
  const issues: RawIssue[] = [];
  const users: Record<string, string> = {};
  const ids: Record<string, string> = {};
  let token: string | undefined;
  for (let i = 0; i < MAX_JIRA_PAGES; i++) {
    const page = await invoke<{ issues: RawIssue[]; users: Record<string, string>; ids: Record<string, string>; nextPageToken?: string }>('ingest:jira-page', {
      nextPageToken: token,
      windowDays: WINDOW_DAYS,
      teamField: init.teamField,
    });
    issues.push(...page.issues);
    Object.assign(users, page.users);
    Object.assign(ids, page.ids);
    set('jira', { count: issues.length });
    token = page.nextPageToken;
    if (!token) break;
  }
  set('jira', { state: 'done', count: issues.length });

  // Changelogs only for epic children (where handoffs matter), 40 per call, 6 calls in flight.
  set('changelog', { state: 'active' });
  const epicKeys = new Set(issues.filter((i) => i.isEpic).map((i) => i.key));
  const keyToId = Object.fromEntries(Object.entries(ids).map(([id, key]) => [key, id]));
  const targets = issues
    .filter((i) => i.parentKey && epicKeys.has(i.parentKey))
    .slice(0, MAX_CHANGELOG_ISSUES)
    .map((i) => ({ id: keyToId[i.key] ?? i.key, key: i.key }));
  const batches: { id: string; key: string }[][] = [];
  for (let i = 0; i < targets.length; i += 40) batches.push(targets.slice(i, i + 40));
  const changelogs: Record<string, RawChangelog> = {};
  let done = 0;
  await pool(batches, 6, async (b) => {
    const res = await invoke<RawChangelog[]>('ingest:jira-changelogs', { issues: b });
    for (const cl of res) changelogs[cl.key] = cl;
    done += b.length;
    set('changelog', { count: done });
  });
  set('changelog', { state: 'done', count: Object.keys(changelogs).length });

  // Teamwork Graph: team membership for the most active people (asUser, curated query).
  set('twg', { state: 'active' });
  const activity = new Map<string, number>();
  for (const i of issues) for (const p of [i.assignee, ...i.commenters.map((c) => c.author)]) if (p) activity.set(p, (activity.get(p) ?? 0) + 1);
  const topPeople = [...activity.entries()].sort((a, b) => b[1] - a[1]).slice(0, 120).map(([id]) => id);
  const twgTeams: Record<string, { id: string; name: string }[]> = {};
  try {
    const batches2: string[][] = [];
    for (let i = 0; i < topPeople.length; i += 40) batches2.push(topPeople.slice(i, i + 40));
    for (const b of batches2) {
      const res = await invoke<{ teams: Record<string, { id: string; name: string }[]>; error?: string }>('ingest:twg-teams', { accountIds: b });
      Object.assign(twgTeams, res.teams);
      set('twg', { count: Object.keys(twgTeams).length });
      if (res.error && !Object.keys(twgTeams).length) break;
    }
  } catch {
    /* Preview API: fall back to the Team field / projects */
  }
  set('twg', Object.keys(twgTeams).length ? { state: 'done', count: Object.keys(twgTeams).length } : { state: 'skipped', label: 'Teamwork Graph: no access, using Jira teams' });

  // Confluence: list recent pages, keep the 120 most active.
  set('confluence', { state: 'active' });
  type Lite = { id: string; title: string; spaceId: string; authorId: string; createdAt: string; version: number };
  const lite: Lite[] = [];
  let cursor: string | undefined;
  try {
    for (let i = 0; i < MAX_PAGE_LISTS; i++) {
      const res = await invoke<{ pages: Lite[]; cursor?: string }>('ingest:confluence-pages', { cursor });
      lite.push(...res.pages);
      set('confluence', { count: lite.length });
      cursor = res.cursor;
      if (!cursor) break;
    }
    set('confluence', { state: 'done', count: lite.length });
  } catch {
    set('confluence', { state: 'skipped', label: 'Confluence not available' });
  }

  set('activity', { state: 'active' });
  const top = lite.sort((a, b) => b.version - a.version || (a.id < b.id ? -1 : 1)).slice(0, TOP_PAGES);
  const pages: RawPage[] = [];
  const pageBatches: Lite[][] = [];
  for (let i = 0; i < top.length; i += 20) pageBatches.push(top.slice(i, i + 20));
  await pool(pageBatches, 6, async (b) => {
    const res = await invoke<RawPage[]>('ingest:confluence-activity', { pages: b, withSpaceNames: true });
    pages.push(...res);
    set('activity', { count: pages.length });
  });
  set('activity', { state: top.length ? 'done' : 'skipped', count: pages.length });

  // Names for Confluence-only authors
  const missing = [...new Set(pages.flatMap((p) => [...p.versions.map((v) => v.authorId), ...p.commenters.map((c) => c.authorId)]))].filter((id) => id && !users[id]);
  if (missing.length) Object.assign(users, await invoke<Record<string, string>>('ingest:users', { accountIds: missing.slice(0, 200) }));

  set('graph', { state: 'active' });
  const siteName = init.siteUrl ? new URL(init.siteUrl).host.split('.')[0] : 'Your site';
  const result = assembleSnapshot({ siteName, fetchedAt: new Date().toISOString(), windowDays: WINDOW_DAYS, users, issues, changelogs, twgTeams, pages: pages.sort((a, b) => (a.id < b.id ? -1 : 1)) });
  set('graph', { state: 'done', count: result.snapshot.edges.length });

  set('louvain', { state: 'active' });
  if (result.sparse) {
    set('louvain', { state: 'skipped' });
    return { kind: 'sparse', message: result.reason ?? 'Not enough signal.', snapshot: result.snapshot };
  }
  const d = discover(result.snapshot);
  set('louvain', { state: 'done', count: d.clusters.length });
  return { kind: 'ok', snapshot: result.snapshot };
}

async function pool<T>(items: T[], limit: number, fn: (x: T) => Promise<void>) {
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (i < items.length) await fn(items[i++]);
    }),
  );
}
