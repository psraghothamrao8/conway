/**
 * rebalance-org: a deterministic beam search over team assignments.
 * Rovo never invents moves; it only translates goals into these constraints
 * and narrates the plan this function returns.
 *
 * J = 0.50·H/H₀ + 0.35·C/C₀ + 0.15·maxLoad + 10·SoftPenalty
 */
import type { Constraints, Move, PlanResult, PlanStep } from './types';
import { type Assignment, type Eval, type Model, applyMove, cloneAssignment, evaluate, personFriction, summarize, teamAffinity } from './model';

export const DEFAULT_CONSTRAINTS: Required<Omit<Constraints, 'maxHandoffs' | 'handoffScope'>> & Pick<Constraints, 'maxHandoffs' | 'handoffScope'> = {
  maxHandoffs: undefined,
  handoffScope: null,
  maxLoad: 0.8,
  maxOrphans: 0,
  maxMoves: 6,
  minTeamSize: 3,
  lockManagers: true,
};

interface Node {
  a: Assignment;
  r: Eval;
  moves: Move[];
  J: number;
  key: string;
  movedPeople: Set<string>;
  movedServices: Set<string>;
}

function stateKey(a: Assignment): string {
  const h = a.handovers
    .map((x) => `${x.s}:${x.from}>${x.to}`)
    .sort()
    .join(',');
  return Array.prototype.join.call(a.person, '') + '/' + Array.prototype.join.call(a.service, '') + '/' + h;
}

function moveKey(mv: Move): string {
  switch (mv.type) {
    case 'person':
      return `p:${mv.personId}>${mv.to}`;
    case 'service':
      return `s:${mv.serviceId}>${mv.to}`;
    case 'handover':
      return `h:${mv.serviceId}:${mv.from}>${mv.to}`;
    case 'swap':
      return `x:${mv.a}<>${mv.b}`;
  }
}

export function resolveConstraints(c: Constraints = {}): Constraints & typeof DEFAULT_CONSTRAINTS {
  return { ...DEFAULT_CONSTRAINTS, ...Object.fromEntries(Object.entries(c).filter(([, v]) => v !== undefined)) } as Constraints &
    typeof DEFAULT_CONSTRAINTS;
}

export function rebalance(m: Model, base: Assignment, constraints: Constraints = {}, beamWidth = 8): PlanResult {
  const t0 = Date.now();
  const c = resolveConstraints(constraints);
  const scope = c.handoffScope ? m.domainIdx.get(c.handoffScope) ?? -1 : -1;
  const r0 = evaluate(m, base, scope);
  const H0 = Math.max(1e-6, scope >= 0 ? r0.Hscoped : r0.H);
  const C0 = Math.max(1e-6, r0.C);
  const T = base.teamIds.length;

  const hOf = (r: Eval) => (scope >= 0 ? r.Hscoped : r.H);
  const sizeViolations = (r: Eval) => {
    let v = 0;
    for (let t = 0; t < T; t++) if (r.sizes[t] > 0 && r.sizes[t] < c.minTeamSize) v += c.minTeamSize - r.sizes[t];
    for (let t = 0; t < T; t++) if (r.sizes[t] === 0 && base.person.includes(t)) v += c.minTeamSize;
    return v;
  };
  const orphanServices = (r: Eval) => new Set(r.orphanArts.map((x) => m.artService[x])).size;
  const feasible = (r: Eval) =>
    (c.maxHandoffs == null || hOf(r) <= c.maxHandoffs + 1e-9) &&
    r.peakLoad <= c.maxLoad + 1e-9 &&
    r.orphaned <= c.maxOrphans &&
    sizeViolations(r) === 0;

  const baseTerms = (r: Eval) => 0.5 * (hOf(r) / H0) + 0.35 * (r.C / C0) + 0.15 * r.peakLoad;
  const hardPenalty = (r: Eval) =>
    (c.maxHandoffs != null ? Math.max(0, hOf(r) - c.maxHandoffs) / c.maxHandoffs : 0) +
    Math.max(0, r.peakLoad - c.maxLoad) / c.maxLoad +
    0.2 * sizeViolations(r);
  /** Final score: every orphan above the limit is a hard failure. */
  const finalJ = (r: Eval) => baseTerms(r) + 10 * (hardPenalty(r) + 0.25 * Math.max(0, r.orphaned - c.maxOrphans));
  /** Search score: orphans that can still be repaired with remaining moves are only a small anticipated cost. */
  const searchJ = (r: Eval, depth: number) => {
    const remaining = c.maxMoves - depth;
    const os = r.orphaned > c.maxOrphans ? orphanServices(r) : 0;
    const soft = os <= remaining ? 0.006 * os : 0.006 * remaining + 0.25 * (os - remaining);
    return baseTerms(r) + 10 * (hardPenalty(r) + soft);
  };

  const managers = new Set<number>();
  if (c.lockManagers) for (let p = 0; p < m.P; p++) if (m.isManager[p]) managers.add(p);

  const candidates = (n: Node): Move[] => {
    const out: Move[] = [];
    const seen = new Set<string>();
    const push = (mv: Move) => {
      const k = moveKey(mv);
      if (!seen.has(k)) {
        seen.add(k);
        out.push(mv);
      }
    };
    // 1) Bus-factor repairs for orphaned artifacts (service pair-move, or runbook handover)
    const byService = new Map<number, number[]>();
    for (const x of n.r.orphanArts) {
      const s = m.artService[x];
      if (!byService.has(s)) byService.set(s, []);
      byService.get(s)!.push(x);
    }
    for (const [s, arts] of [...byService.entries()].sort((x, y) => x[0] - y[0])) {
      const owner = n.a.service[s];
      const holders = new Map<number, number>();
      for (const x of arts) {
        const au = m.artAuthors[x];
        const w = m.artWeights[x];
        for (let i = 0; i < au.length; i++) if (n.a.person[au[i]] !== owner) holders.set(au[i], (holders.get(au[i]) ?? 0) + w[i]);
      }
      const h = [...holders.entries()].sort((x, y) => y[1] - x[1] || x[0] - y[0])[0]?.[0];
      if (h == null) continue;
      const sid = m.services[s].id;
      if (!n.movedServices.has(sid) && n.a.person[h] !== owner) push({ type: 'service', serviceId: sid, to: n.a.teamIds[n.a.person[h]] });
      // successor: owner-team member with most authorship on this service, else strongest tie to the holder
      const own = new Map<number, number>();
      for (const x of m.serviceArtifacts[s]) {
        const au = m.artAuthors[x];
        const w = m.artWeights[x];
        for (let i = 0; i < au.length; i++) if (au[i] !== h && n.a.person[au[i]] === owner) own.set(au[i], (own.get(au[i]) ?? 0) + w[i]);
      }
      let succ = [...own.entries()].sort((x, y) => y[1] - x[1] || x[0] - y[0])[0]?.[0];
      if (succ == null) {
        let bestW = 0;
        for (const e of m.adj[h]) {
          const q = m.ea[e] === h ? m.eb[e] : m.ea[e];
          if (n.a.person[q] === owner && m.ew[e] > bestW) {
            bestW = m.ew[e];
            succ = q;
          }
        }
      }
      if (succ != null && !n.a.handovers.some((x) => x.s === s && x.from === h))
        push({ type: 'handover', serviceId: sid, from: m.people[h].id, to: m.people[succ].id });
    }

    // 2) Single-person moves for the top 60% of friction
    const f = personFriction(m, n.a);
    const ranked = Array.from({ length: m.P }, (_, p) => p)
      .filter((p) => f[p] > 0 && !managers.has(p) && !n.movedPeople.has(m.people[p].id))
      .sort((x, y) => f[y] - f[x] || x - y);
    const top = ranked.slice(0, Math.ceil(ranked.length * 0.6));
    const prefer = new Map<number, number>();
    for (const p of top) {
      const aff = teamAffinity(m, n.a, p);
      const opts = Array.from({ length: T }, (_, t) => t)
        .filter((t) => t !== n.a.person[p] && aff[t] > 0)
        .sort((x, y) => aff[y] - aff[x] || x - y)
        .slice(0, 2);
      if (opts.length) prefer.set(p, opts[0]);
      for (const t of opts) push({ type: 'person', personId: m.people[p].id, to: n.a.teamIds[t] });
    }

    // 3) Two-person swaps (top 15 pairs)
    const swaps: [number, number, number][] = [];
    const head = top.slice(0, 14);
    for (const p of head)
      for (const q of head) {
        if (p >= q) continue;
        if (prefer.get(p) === n.a.person[q] && prefer.get(q) === n.a.person[p]) swaps.push([p, q, f[p] + f[q]]);
      }
    swaps
      .sort((x, y) => y[2] - x[2] || x[0] - y[0] || x[1] - y[1])
      .slice(0, 15)
      .forEach(([p, q]) => push({ type: 'swap', a: m.people[p].id, b: m.people[q].id }));
    return out;
  };

  const rootKey = stateKey(base);
  let beam: Node[] = [{ a: base, r: r0, moves: [], J: searchJ(r0, 0), key: rootKey, movedPeople: new Set(), movedServices: new Set() }];
  const visited = new Set<string>([rootKey]);
  let best: { node: Node; J: number } | null = feasible(r0) ? { node: beam[0], J: finalJ(r0) } : null;
  let closest: { node: Node; J: number } = { node: beam[0], J: finalJ(r0) };
  let explored = 0;

  for (let depth = 1; depth <= c.maxMoves; depth++) {
    const next: Node[] = [];
    for (const n of beam) {
      for (const mv of candidates(n)) {
        const a = applyMove(m, cloneAssignment(n.a), mv);
        const key = stateKey(a);
        if (visited.has(key)) continue;
        visited.add(key);
        const r = evaluate(m, a, scope);
        explored++;
        const movedPeople = new Set(n.movedPeople);
        const movedServices = new Set(n.movedServices);
        if (mv.type === 'person') movedPeople.add(mv.personId);
        if (mv.type === 'swap') {
          movedPeople.add(mv.a);
          movedPeople.add(mv.b);
        }
        if (mv.type === 'service') movedServices.add(mv.serviceId);
        const node: Node = { a, r, moves: [...n.moves, mv], J: searchJ(r, depth), key, movedPeople, movedServices };
        next.push(node);
        const fj = finalJ(r);
        if (fj < closest.J - 1e-12) closest = { node, J: fj };
        if (feasible(r) && (!best || fj < best.J - 1e-9)) best = { node, J: fj };
      }
    }
    if (!next.length) break;
    next.sort((x, y) => x.J - y.J || (moveKey(x.moves[x.moves.length - 1]) < moveKey(y.moves[y.moves.length - 1]) ? -1 : 1));
    beam = next.slice(0, beamWidth);
  }

  const chosen = (best ?? closest).node;
  const steps = replay(m, base, chosen.moves, scope);
  const after = summarize(m, chosen.a, chosen.r, scope >= 0);
  const before = summarize(m, base, r0, scope >= 0);
  const runbookTransfers = chosen.moves
    .filter((mv): mv is Extract<Move, { type: 'handover' }> => mv.type === 'handover')
    .map((mv) => {
      const s = m.sIdx.get(mv.serviceId)!;
      const from = m.pIdx.get(mv.from)!;
      return {
        serviceId: mv.serviceId,
        serviceName: m.services[s].name,
        from: mv.from,
        to: mv.to,
        artifacts: m.serviceArtifacts[s].filter((x) => Array.prototype.includes.call(m.artAuthors[x], from)).map((x) => m.artIds[x]),
      };
    });

  let blockingConstraint: string | undefined;
  if (!best) {
    const r = closest.node.r;
    if (r.orphaned > c.maxOrphans) blockingConstraint = `maxOrphans=${c.maxOrphans} (closest plan leaves ${r.orphaned})`;
    else if (r.peakLoad > c.maxLoad) blockingConstraint = `maxLoad=${Math.round(c.maxLoad * 100)}% (closest plan peaks at ${Math.round(r.peakLoad * 100)}%)`;
    else if (c.maxHandoffs != null && hOf(r) > c.maxHandoffs) blockingConstraint = `maxHandoffs=${c.maxHandoffs} (closest plan reaches ${hOf(r).toFixed(2)})`;
    else blockingConstraint = `minTeamSize=${c.minTeamSize}`;
  }

  return {
    feasible: !!best,
    constraints: c,
    before,
    after,
    steps,
    runbookTransfers,
    blockingConstraint,
    waitingRemovedHours: Math.max(0, (r0.H - chosen.r.H) * m.snap.stats.waitHours),
    explored,
    millis: Date.now() - t0,
  };
}

/** Re-apply moves one by one to produce per-step metrics (feeds Move Replay and the Brief). */
export function replay(m: Model, base: Assignment, moves: Move[], scope = -1): PlanStep[] {
  const a = cloneAssignment(base);
  return moves.map((mv, i) => {
    applyMove(m, a, mv);
    const r = evaluate(m, a, scope);
    return { index: i, move: mv, label: describeMove(m, base, mv), kind: mv.type, after: summarize(m, a, r, scope >= 0) };
  });
}

export function describeMove(m: Model, a: Assignment, mv: Move, anonymise = false): string {
  const pn = (id: string) => {
    const p = m.people[m.pIdx.get(id) ?? -1];
    return p ? (anonymise ? p.alias : p.name) : id;
  };
  const tn = (id: string) => a.teamNames[a.teamIds.indexOf(id)] ?? id;
  switch (mv.type) {
    case 'person':
      return `Move ${pn(mv.personId)} → ${tn(mv.to)}`;
    case 'service': {
      const s = m.sIdx.get(mv.serviceId)!;
      return `Pair-move ${m.services[s].name} (${m.serviceArtifacts[s].length} docs) → ${tn(mv.to)}`;
    }
    case 'handover': {
      const s = m.sIdx.get(mv.serviceId)!;
      return `Hand over ${m.services[s].name} runbooks: ${pn(mv.from)} → ${pn(mv.to)}`;
    }
    case 'swap':
      return `Swap ${pn(mv.a)} ⇄ ${pn(mv.b)}`;
  }
}
