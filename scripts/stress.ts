// Stress test: a realistic large site (120 people, 15 teams, 2,000 issues, 120 pages).
import { assembleSnapshot, compile, discoverTeams, rebalanceOrg, type RawSite } from '../src/engine';
import { mulberry32 } from '../src/engine/rng';

const rng = mulberry32(7);
const P = 120, T = 15, ISSUES = 2000, EPICS = 120, PAGES = 120;
const users: Record<string, string> = {};
const people = Array.from({ length: P }, (_, i) => `u${i}`);
people.forEach((p) => (users[p] = `Person ${p}`));
const teamOf = (i: number) => i % T;
const now = '2026-12-06T00:00:00.000Z';
const issues: RawSite['issues'] = [];
const changelogs: RawSite['changelogs'] = {};
for (let e = 0; e < EPICS; e++) issues.push({ key: `E-${e}`, summary: `Epic ${e}`, project: `P${e % T}`, isEpic: true, parentKey: null, assignee: null, statusCategory: 'indeterminate', created: now, updated: now, blockedBy: [], commenters: [], team: { id: `t${e % T}`, name: `Team ${e % T}` } });
for (let i = 0; i < ISSUES; i++) {
  const home = Math.floor(rng() * P);
  const crossTeam = rng() < 0.3;
  const other = crossTeam ? Math.floor(rng() * P) : (home + T * (1 + Math.floor(rng() * 6))) % P;
  const key = `I-${i}`;
  const epic = rng() < 0.7 ? `E-${Math.floor(rng() * EPICS)}` : null;
  issues.push({ key, summary: `Issue ${i}`, project: `P${teamOf(home)}`, isEpic: false, parentKey: epic, assignee: people[other], statusCategory: rng() < 0.5 ? 'done' : 'indeterminate', created: now, updated: now, blockedBy: rng() < 0.15 && i > 0 ? [`I-${Math.floor(rng() * i)}`] : [], commenters: [{ author: people[Math.floor(rng() * P)], at: now }], team: { id: `t${teamOf(home)}`, name: `Team ${teamOf(home)}` } });
  if (epic) changelogs[key] = { key, assignees: [{ to: people[home], at: '2026-11-01T00:00:00.000Z' }, { to: people[other], at: '2026-11-03T00:00:00.000Z' }], statuses: [{ at: '2026-11-04T00:00:00.000Z' }] };
}
const pages: RawSite['pages'] = Array.from({ length: PAGES }, (_, i) => ({ id: `${i}`, title: i % 4 ? `Spec ${i}` : `Runbook ${i}`, spaceId: `S${i % 10}`, spaceName: `Space ${i % 10}`, authorId: people[i % P], createdAt: now, versions: [{ authorId: people[i % P], at: now }, { authorId: people[(i * 7) % P], at: now }, { authorId: people[(i * 13) % P], at: now }], commenters: [] }));
const site: RawSite = { siteName: 'bigco', fetchedAt: now, windowDays: 90, users, issues, changelogs, pages };

let t = Date.now();
const r = assembleSnapshot(site);
const tAssemble = Date.now() - t;
const json = JSON.stringify(r.snapshot);
t = Date.now();
const m = compile(r.snapshot);
const nt = discoverTeams(m);
const tLouvain = Date.now() - t;
t = Date.now();
const plan = rebalanceOrg(r.snapshot, { maxLoad: 0.85, maxOrphans: 999, maxMoves: 6 });
const tPlan = Date.now() - t;
console.log(`people=${r.snapshot.people.length} teams=${r.snapshot.teams.length} issues=${r.snapshot.issues.length} edges=${r.snapshot.edges.length} services=${r.snapshot.services.length} artifacts=${r.snapshot.artifacts.length}`);
console.log(`snapshot JSON ${(json.length / 1024).toFixed(0)} KB (KVS chunks of 180 KB: ${Math.ceil(json.length / 180000)})`);
console.log(`assemble ${tAssemble} ms · louvain ${tLouvain} ms (${nt.clusters.length} clusters) · rebalance ${tPlan} ms (${plan.explored} states, feasible=${plan.feasible})`);
import { compactEdges } from '../src/engine';
const compact = JSON.stringify({ ...r.snapshot, edges: [], compactEdges: compactEdges(r.snapshot.edges), issues: r.snapshot.issues.map((i) => ({ ...i, title: '' })) });
console.log(`compact storage form ${(compact.length / 1024).toFixed(0)} KB (chunks: ${Math.ceil(compact.length / 180000)})`);
