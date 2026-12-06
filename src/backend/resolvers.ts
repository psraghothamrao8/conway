/**
 * Custom UI resolvers. The browser drives ingestion as a series of small calls
 * (3–6 s each), assembles the snapshot with the shared engine, then commits it.
 */
import Resolver from '@forge/resolver';
import { rebalanceOrg, SNAPSHOT_FILENAME, type Constraints, type Move, type Snapshot } from '../engine';
import * as atl from './atlassian';
import { loadSnapshot, reference, saveSnapshot } from './store';

const resolver = new Resolver();
type Req = { payload: any; context: { accountId?: string; siteUrl?: string; cloudId?: string } };

resolver.define('ingest:init', async ({ context }: Req) => {
  const teamField = await atl.findTeamField();
  return { teamField, siteUrl: context.siteUrl ?? null };
});

resolver.define('ingest:jira-page', async ({ payload }: Req) => atl.searchPage({ nextPageToken: payload?.nextPageToken, windowDays: payload?.windowDays ?? 90, teamField: payload?.teamField ?? null }));

resolver.define('ingest:jira-changelogs', async ({ payload }: Req) => atl.changelogs((payload?.issues ?? []).slice(0, 40)));

resolver.define('ingest:twg-teams', async ({ payload }: Req) => atl.twgTeams((payload?.accountIds ?? []).slice(0, 40)));

resolver.define('ingest:users', async ({ payload }: Req) => atl.userNames((payload?.accountIds ?? []).slice(0, 200)));

resolver.define('ingest:confluence-pages', async ({ payload }: Req) => atl.pagesPage(payload?.cursor));

resolver.define('ingest:confluence-activity', async ({ payload }: Req) => {
  const pages = await atl.pageActivity((payload?.pages ?? []).slice(0, 20));
  const names = payload?.withSpaceNames ? await atl.spaceNames([...new Set(pages.map((p) => p.spaceId))]) : {};
  return pages.map((p) => ({ ...p, spaceName: names[p.spaceId] }));
});

resolver.define('ingest:commit', async ({ payload, context }: Req) => {
  if (!context.accountId) throw new Error('No user context');
  const snap = payload?.snapshot as Snapshot;
  if (!snap || snap.version !== 1) throw new Error('Invalid snapshot');
  return saveSnapshot(context.accountId, snap);
});

resolver.define('engine:rebalance', async ({ payload, context }: Req) => {
  let snap = reference();
  if (payload?.dataset === 'site') {
    const loaded = await loadSnapshot(context.accountId);
    // Never answer a site question with the reference org: fail, and the UI runs the same engine locally.
    if (loaded.isDemoData) throw new Error('No site snapshot stored for this user');
    snap = loaded.snap;
  }
  return rebalanceOrg(snap, (payload?.constraints ?? {}) as Constraints, (payload?.moves ?? []) as Move[]);
});

resolver.define('confluence:spaces', async () => atl.writableSpaces());

resolver.define('confluence:publish', async ({ payload, context }: Req) => {
  const { spaceId, title, storage, pngBase64 } = payload ?? {};
  if (!spaceId || !title || !storage) throw new Error('spaceId, title and storage are required');
  const res = await atl.publishBrief({ spaceId, title: String(title).slice(0, 250), storage, pngBase64: pngBase64 ?? '', filename: SNAPSHOT_FILENAME });
  const base = res.base ?? (context.siteUrl ? `${context.siteUrl}/wiki` : '');
  return { id: res.id, url: `${base}${res.webui}` };
});

export const handler = resolver.getDefinitions();
