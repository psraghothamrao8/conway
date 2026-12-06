import { describe, expect, it } from 'vitest';
import {
  generateKestrelPay,
  compile,
  baselineAssignment,
  applyMoves,
  evaluate,
  discoverTeams,
  rebalanceOrg,
  simulateReorg,
  parseConstraints,
  STORY_PROMPT,
  buildBrief,
  fnv1a,
} from './index';

// Gemini's sign-off guardrail #4: lock behaviours, not decimals.
describe('Kestrel Pay story invariants', () => {
  const snap = generateKestrelPay();
  const m = compile(snap);
  const base = baselineAssignment(m);
  const r0 = evaluate(m, base);

  it('is deterministic', () => {
    const again = generateKestrelPay();
    expect(fnv1a(JSON.stringify(again))).toBe(fnv1a(JSON.stringify(snap)));
  });

  it('has the reference org shape', () => {
    expect(snap.people).toHaveLength(42);
    expect(snap.epics).toHaveLength(18);
    expect(snap.artifacts.length).toBeGreaterThanOrEqual(120);
    expect(snap.edges.length).toBeGreaterThan(200);
  });

  it('starts with a painful baseline', () => {
    expect(r0.H).toBeGreaterThan(4);
    expect(r0.peakLoad).toBeGreaterThan(0.8);
    expect(r0.orphaned).toBe(2);
  });

  it('dragging Ines Duarte to Instant Payouts pushes orphaned above 3', () => {
    const sim = simulateReorg(snap, [{ type: 'person', personId: 'kp-ines', to: 'payouts' }]);
    expect(sim.after.orphaned).toBeGreaterThan(3);
    expect(sim.after.handoffs).toBeLessThan(sim.before.handoffs);
    expect(sim.newOrphans.length).toBeGreaterThanOrEqual(4);
  });

  it('the story rebalance cuts handoffs by more than 50% with zero orphans and every team under 80%', () => {
    const { constraints } = parseConstraints(STORY_PROMPT);
    const plan = rebalanceOrg(snap, constraints);
    expect(plan.feasible).toBe(true);
    expect(plan.after.handoffs).toBeLessThan(plan.before.handoffs * 0.5);
    expect(plan.after.orphaned).toBe(0);
    for (const v of Object.values(plan.after.loads)) expect(v).toBeLessThan(0.8);
    expect(plan.steps.length).toBeLessThanOrEqual(6);
    expect(plan.steps.some((s) => s.kind === 'handover')).toBe(true);
  });

  it('rebalance is deterministic', () => {
    const { constraints } = parseConstraints(STORY_PROMPT);
    const a = rebalanceOrg(snap, constraints).steps.map((s) => s.label);
    const b = rebalanceOrg(snap, constraints).steps.map((s) => s.label);
    expect(a).toEqual(b);
  });

  it('Louvain finds 3–8 natural teams, including an Instant Payouts cluster with Ines', () => {
    const nt = discoverTeams(m);
    expect(nt.clusters.length).toBeGreaterThanOrEqual(3);
    expect(nt.clusters.length).toBeLessThanOrEqual(8);
    const payouts = nt.clusters.find((c) => c.name === 'Instant Payouts');
    expect(payouts?.members).toContain('kp-ines');
    const r = evaluate(m, nt.assignment);
    expect(r.H).toBeLessThan(r0.H);
  });

  it('reports infeasibility honestly', () => {
    const plan = rebalanceOrg(snap, { maxHandoffs: 0.1, maxMoves: 2 });
    expect(plan.feasible).toBe(false);
    expect(plan.blockingConstraint).toBeTruthy();
  });

  it('parses the story prompt', () => {
    const { constraints } = parseConstraints(STORY_PROMPT);
    expect(constraints).toMatchObject({ maxHandoffs: 2, maxLoad: 0.8, maxOrphans: 0, maxMoves: 6 });
  });

  it('builds a storage-format brief with the snapshot image and anonymisation', () => {
    const moves = applyMoves(m, base, []) && [{ type: 'person' as const, personId: 'kp-ines', to: 'payouts' }];
    const b = buildBrief({ snap, moves, anonymise: true });
    expect(b.storage).toContain('<ri:attachment ri:filename="conway-snapshot.png"');
    expect(b.storage).not.toContain('Ines Duarte');
    expect(b.markdown).toContain('| Handoffs per epic |');
  });
});

describe('compact KVS storage form', () => {
  it('round-trips to identical engine results', async () => {
    const { compactEdges, expandEdges, generateKestrelPay: gen, rebalanceOrg: reb, parseConstraints: pc, STORY_PROMPT: sp } = await import('./index');
    const snap = gen();
    const stored = JSON.parse(JSON.stringify({ ...snap, edges: [], compactEdges: compactEdges(snap.edges), issues: snap.issues.map((i) => ({ ...i, title: '' })) }));
    const restored = { ...stored, edges: expandEdges(stored.compactEdges) };
    delete restored.compactEdges;
    const c = pc(sp).constraints;
    const a = reb(snap, c);
    const b = reb(restored, c);
    expect(b.steps.map((s) => s.label)).toEqual(a.steps.map((s) => s.label));
    expect(b.after.handoffs).toBeCloseTo(a.after.handoffs, 2);
    expect(b.after.orphaned).toBe(a.after.orphaned);
  });
});
