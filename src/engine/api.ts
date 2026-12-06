/**
 * The four Conway actions. Identical implementations back the Custom UI,
 * the Rovo agent actions and the rovo:mcp tools.
 */
import type { Constraints, MetricsSummary, Move, PlanResult, Snapshot } from './types';
import { type Assignment, applyMoves, baselineAssignment, compile, evaluate, summarize, type Model, personFriction, teamAffinity } from './model';
import { discoverTeams, type NaturalCluster } from './natural';
import { rebalance, replay } from './optimizer';

const cache = new WeakMap<Snapshot, Model>();
export function modelOf(snap: Snapshot): Model {
  let m = cache.get(snap);
  if (!m) {
    m = compile(snap);
    cache.set(snap, m);
  }
  return m;
}

export interface SimulateResult {
  before: MetricsSummary;
  after: MetricsSummary;
  delta: { handoffs: number; coupling: number; orphaned: number; peakLoad: number };
  newOrphans: { id: string; title: string; service: string; formerHolder: string | null }[];
  guardrails: { id: string; ok: boolean; message: string }[];
  waitingRemovedHours: number;
  steps: ReturnType<typeof replay>;
}

export function simulateReorg(snap: Snapshot, moves: Move[], base?: Assignment): SimulateResult {
  const m = modelOf(snap);
  const a0 = base ?? baselineAssignment(m);
  const r0 = evaluate(m, a0);
  const a1 = applyMoves(m, a0, moves);
  const r1 = evaluate(m, a1);
  const before = summarize(m, a0, r0, false);
  const after = summarize(m, a1, r1, false);
  const was = new Set(before.orphanIds);
  const newOrphans = after.orphanIds
    .filter((id) => !was.has(id))
    .map((id) => {
      const art = snap.artifacts.find((x) => x.id === id)!;
      const svc = snap.services.find((s) => s.id === art.serviceId);
      const top = art.authors.slice().sort((x, y) => y[1] - x[1])[0];
      return { id, title: art.title, service: svc?.name ?? art.serviceId, formerHolder: top ? top[0] : null };
    });
  return {
    before,
    after,
    delta: {
      handoffs: after.handoffs - before.handoffs,
      coupling: after.coupling - before.coupling,
      orphaned: after.orphaned - before.orphaned,
      peakLoad: after.peakLoad - before.peakLoad,
    },
    newOrphans,
    guardrails: guardrails(snap, after),
    waitingRemovedHours: Math.max(0, (r0.H - r1.H) * snap.stats.waitHours),
    steps: replay(m, a0, moves),
  };
}

export function guardrails(snap: Snapshot, s: MetricsSummary, maxLoad = 0.8) {
  const overloaded = Object.entries(s.loads).filter(([, v]) => v > maxLoad);
  const tn = (id: string) => snap.teams.find((t) => t.id === id)?.name ?? id;
  return [
    {
      id: 'orphans',
      ok: s.orphaned === 0,
      message: s.orphaned === 0 ? 'Every runbook has an owner-team editor' : `${s.orphaned} runbook${s.orphaned === 1 ? '' : 's'} with no editor left in the owning team`,
    },
    {
      id: 'load',
      ok: overloaded.length === 0,
      message:
        overloaded.length === 0
          ? `Peak: ${tn(s.peakTeamId ?? '')} at ${Math.round(s.peakLoad * 100)}% (limit ${Math.round(maxLoad * 100)}%)`
          : overloaded.map(([t, v]) => `${tn(t)} at ${Math.round(v * 100)}% (limit ${Math.round(maxLoad * 100)}%)`).join(', '),
    },
  ];
}

export function discover(snap: Snapshot, resolution?: number) {
  const m = modelOf(snap);
  const nt = discoverTeams(m, resolution);
  const r = evaluate(m, nt.assignment);
  return { ...nt, metrics: summarize(m, nt.assignment, r, false) };
}

export function rebalanceOrg(snap: Snapshot, constraints: Constraints, moves: Move[] = []): PlanResult {
  const m = modelOf(snap);
  const base = applyMoves(m, baselineAssignment(m), moves);
  return rebalance(m, base, constraints);
}

export interface TeamExplanation {
  teamId: string;
  name: string;
  size: number;
  load: number;
  externalPartners: { teamId: string; name: string; weight: number }[];
  frictionPeople: { id: string; name: string; friction: number; pulledToward: string | null }[];
  ownedServices: string[];
  orphaned: { id: string; title: string }[];
}

export function explainTeam(snap: Snapshot, teamId: string, moves: Move[] = []): TeamExplanation | null {
  const m = modelOf(snap);
  const a = applyMoves(m, baselineAssignment(m), moves);
  const t = a.teamIds.indexOf(teamId);
  if (t < 0) return null;
  const r = evaluate(m, a);
  const partners = new Float64Array(a.teamIds.length);
  for (let e = 0; e < m.E; e++) {
    const ta = a.person[m.ea[e]];
    const tb = a.person[m.eb[e]];
    if (ta === t && tb !== t) partners[tb] += m.ew[e];
    if (tb === t && ta !== t) partners[ta] += m.ew[e];
  }
  const f = personFriction(m, a);
  const people = [];
  for (let p = 0; p < m.P; p++) {
    if (a.person[p] !== t) continue;
    const aff = teamAffinity(m, a, p);
    let bt = -1;
    for (let q = 0; q < aff.length; q++) if (q !== t && (bt < 0 || aff[q] > aff[bt])) bt = q;
    people.push({ id: m.people[p].id, name: m.people[p].name, friction: Math.round(f[p] * 10) / 10, pulledToward: bt >= 0 && aff[bt] > aff[t] ? a.teamNames[bt] : null });
  }
  people.sort((x, y) => y.friction - x.friction);
  return {
    teamId,
    name: a.teamNames[t],
    size: r.sizes[t],
    load: Math.round(r.loads[t] * 1000) / 1000,
    externalPartners: Array.from(partners)
      .map((w, q) => ({ teamId: a.teamIds[q], name: a.teamNames[q], weight: Math.round(w * 10) / 10 }))
      .filter((x) => x.weight > 0)
      .sort((x, y) => y.weight - x.weight)
      .slice(0, 4),
    frictionPeople: people.slice(0, 5),
    ownedServices: m.services.filter((_, s) => a.service[s] === t).map((s) => s.name),
    orphaned: r.orphanArts.filter((x) => a.service[m.artService[x]] === t).map((x) => ({ id: m.artIds[x], title: snap.artifacts.find((q) => q.id === m.artIds[x])?.title ?? '' })),
  };
}

export type { NaturalCluster };
