import type { RawSite } from './index';

// A small fake site: two projects whose epics bounce between them.
export function fakeSite(): RawSite {
  const users: Record<string, string> = {};
  const A = Array.from({ length: 5 }, (_, i) => `a${i}`);
  const B = Array.from({ length: 5 }, (_, i) => `b${i}`);
  for (const id of [...A, ...B]) users[id] = `User ${id.toUpperCase()}`;
  const now = '2026-12-06T00:00:00.000Z';
  const issues: RawSite['issues'] = [];
  const changelogs: RawSite['changelogs'] = {};
  for (let e = 0; e < 4; e++) {
    issues.push({ key: `APP-${e}`, summary: `Epic ${e}`, project: 'APP', isEpic: true, parentKey: null, assignee: null, statusCategory: 'indeterminate', created: now, updated: now, blockedBy: [], commenters: [] });
    for (let k = 0; k < 5; k++) {
      const key = `APP-${e}${k}`;
      const a = A[k];
      const b = B[(k + e) % 5];
      issues.push({ key, summary: `Task ${key}`, project: k % 2 ? 'API' : 'APP', isEpic: false, parentKey: `APP-${e}`, assignee: b, statusCategory: 'indeterminate', created: now, updated: now, blockedBy: k ? [`APP-${e}${k - 1}`] : [], commenters: [{ author: a, at: now }] });
      changelogs[key] = { key, assignees: [{ to: a, at: '2026-11-01T00:00:00.000Z' }, { to: b, at: '2026-11-02T00:00:00.000Z' }], statuses: [{ at: '2026-11-03T00:00:00.000Z' }] };
    }
  }
  // extra in-project work so each person has a home project
  for (const id of [...A, ...B])
    for (let k = 0; k < 3; k++)
      issues.push({ key: `${id}-${k}`, summary: 'Ops', project: id.startsWith('a') ? 'APP' : 'API', isEpic: false, parentKey: null, assignee: id, statusCategory: 'new', created: now, updated: now, blockedBy: [], commenters: [] });
  const pages: RawSite['pages'] = [0, 1, 2].map((i) => ({ id: `${i}`, title: i === 0 ? 'Runbook: deploy rollback' : `Design ${i}`, spaceId: 'S1', spaceName: 'Engineering', authorId: A[0], createdAt: now, versions: [{ authorId: A[0], at: now }, { authorId: B[i], at: now }], commenters: [] }));
  return { siteName: 'acme', fetchedAt: now, windowDays: 90, users, issues, changelogs, pages };
}


export function fakeSiteForTwg(): RawSite {
  const s = fakeSite();
  s.twgTeams = {};
  for (const id of Object.keys(s.users)) s.twgTeams[id] = [{ id: id.startsWith('a') ? 'T1' : 'T2', name: id.startsWith('a') ? 'Alpha' : 'Beta' }];
  return s;
}
