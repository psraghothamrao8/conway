import { describe, expect, it } from 'vitest';
import { assembleSnapshot, compile, discoverTeams, rebalanceOrg } from './index';

import { fakeSite } from './ingest.test.fixture';

describe('site ingestion assembler', () => {
  it('produces a valid snapshot the engine can run on', () => {
    const r = assembleSnapshot(fakeSite());
    expect(r.snapshot.people.length).toBe(10);
    expect(r.snapshot.teams.length).toBeGreaterThanOrEqual(2);
    expect(r.snapshot.epics.length).toBe(4);
    expect(r.snapshot.edges.length).toBeGreaterThan(5);
    expect(r.sparse).toBe(false);
    const m = compile(r.snapshot);
    expect(m.domains).toContain('APP');
    const nt = discoverTeams(m);
    expect(nt.clusters.length).toBeGreaterThanOrEqual(1);
    const plan = rebalanceOrg(r.snapshot, { maxMoves: 3 });
    expect(plan.steps.length).toBeLessThanOrEqual(3);
  });
  it('flags sparse sites honestly', () => {
    const s = fakeSite();
    s.issues = s.issues.slice(0, 3);
    expect(assembleSnapshot(s).sparse).toBe(true);
  });
});

describe('Teamwork Graph rosters', () => {
  it('prefer Teamwork Graph teams when they cover the people', async () => {
    const { assembleSnapshot } = await import('./index');
    const site = (await import('./ingest.test.fixture')).fakeSiteForTwg();
    const r = assembleSnapshot(site);
    expect(r.teamSource).toBe('teamwork-graph');
    expect(r.snapshot.teams.map((t) => t.name).sort()).toEqual(['Alpha', 'Beta']);
  });
});
