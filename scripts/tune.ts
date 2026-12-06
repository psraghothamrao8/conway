import { generateKestrelPay } from '../src/engine/kestrel';
import { compile, baselineAssignment, applyMoves, evaluate, summarize } from '../src/engine/model';
import { discoverTeams } from '../src/engine/natural';
import { rebalance } from '../src/engine/optimizer';

const t0 = Date.now();
const snap = generateKestrelPay();
const m = compile(snap);
const base = baselineAssignment(m);
const fmt = (s: ReturnType<typeof summarize>) =>
  `H=${s.handoffs.toFixed(2)} C=${s.coupling.toFixed(2)} orph=${s.orphaned} peak=${Math.round(s.peakLoad * 100)}% (${s.peakTeamId}) loads=${Object.entries(s.loads).map(([k, v]) => k + ':' + Math.round(v * 100)).join(' ')}`;
console.log(`people=${m.P} edges=${m.E} issues=${m.I} epics=${m.K} artifacts=${m.A} wait=${snap.stats.waitHours}h gen=${Date.now() - t0}ms`);
const r0 = evaluate(m, base);
console.log('BASE   ', fmt(summarize(m, base, r0, false)));
console.log('perEpic', Array.from(r0.perEpic).map((x) => x.toFixed(0)).join(' '));
const naive = applyMoves(m, base, [{ type: 'person', personId: 'kp-ines', to: 'payouts' }]);
console.log('NAIVE  ', fmt(summarize(m, naive, evaluate(m, naive), false)));
const nt = discoverTeams(m);
console.log('NATURAL', fmt(summarize(m, nt.assignment, evaluate(m, nt.assignment), false)), 'res', nt.resolution, 'Q', nt.modularity.toFixed(3));
for (const c of nt.clusters) console.log('  ', c.name.padEnd(22), c.members.map((x) => x.replace('kp-', '')).join(','));
const plan = rebalance(m, base, { maxHandoffs: 2.0, maxLoad: 0.8, maxOrphans: 0, maxMoves: 6 });
console.log('PLAN feasible', plan.feasible, plan.blockingConstraint ?? '', 'explored', plan.explored, plan.millis + 'ms');
for (const s of plan.steps) console.log('  ', s.label.padEnd(60), fmt(s.after));
console.log('AFTER  ', fmt(plan.after), 'waitRemoved', (plan.waitingRemovedHours / 24).toFixed(1) + 'd/epic');
const kh = evaluate(m, base).keyHolderOf;
console.log('keyholders', m.people.map((p, i) => [p.id.replace('kp-', ''), kh[i]]).filter((x) => (x[1] as number) >= 4).map((x) => x.join(':')).join(' '));
console.log('top edges', snap.edges.slice().sort((a, b) => b.w - a.w).slice(0, 6).map((e) => `${e.a.replace('kp-', '')}-${e.b.replace('kp-', '')}:${e.w.toFixed(1)}`).join(' '));
// load breakdown
import { DOMAINS } from '../src/engine/types';
function breakdown(label: string, a: typeof base) {
  const r = evaluate(m, a);
  const T = a.teamIds.length;
  for (let t = 0; t < T; t++) {
    const dom = new Float64Array(DOMAINS.length); let act = 0;
    for (let i = 0; i < m.I; i++) if (a.person[m.final[i]] === t) { dom[m.issueDomain[i]]++; act += m.issueActive[i]; }
    for (let s = 0; s < m.S; s++) if (a.service[s] === t) dom[m.serviceDomain[s]] += 3;
    const tot = dom.reduce((x, y) => x + y, 0); let ent = 0; dom.forEach((c) => { if (c) { const p = c / tot; ent -= p * Math.log(p); } });
    let cr = 0, to = 0; for (let e = 0; e < m.E; e++) { const ta = a.person[m.ea[e]], tb = a.person[m.eb[e]]; if (ta === t || tb === t) { to += m.ew[e]; if (ta !== tb) cr += m.ew[e]; } }
    console.log(`  ${label} ${a.teamIds[t].padEnd(9)} n=${r.sizes[t]} Deff=${Math.exp(ent).toFixed(2)} A=${(act / r.sizes[t]).toFixed(1)} X=${(cr / to).toFixed(2)} L=${Math.round(r.loads[t] * 100)}`);
  }
}
breakdown('base', base);
// runbook sole holders
const sole = new Map<string, number>();
const art = snap.artifacts;
for (const a of art) { if (a.kind !== 'runbook') continue; const tot = a.authors.reduce((x, y) => x + y[1], 0); const top = a.authors.slice().sort((x, y) => y[1] - x[1])[0]; if (top[1] >= 0.5 * tot) sole.set(top[0], (sole.get(top[0]) ?? 0) + 1); }
console.log('runbook sole holders', [...sole.entries()].filter((x) => x[1] >= 3).map((x) => x[0].replace('kp-', '') + ':' + x[1]).join(' '));
