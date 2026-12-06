/**
 * Rovo agent actions, also exposed as Forge MCP tools (rovo:mcp).
 * Rovo never invents org moves: these handlers run the deterministic engine and
 * return the numbers the agent must cite. Cold start → the SYNTHETIC reference org,
 * flagged with isDemoData so the agent says so.
 */
import { applyMoves, baselineAssignment, describeMove, discover, explainTeam, modelOf, rebalanceOrg, simulateReorg, type Constraints, type Move, type Snapshot } from '../engine';
import { loadSnapshot } from './store';

type Ctx = { principal?: { accountId?: string }; accountId?: string } | undefined;
type Payload = Record<string, unknown> & { context?: { accountId?: string } };

const pct = (x: number) => `${Math.round(x * 100)}%`;

function accountOf(payload: Payload, context: Ctx): string | undefined {
  return context?.principal?.accountId ?? context?.accountId ?? payload?.context?.accountId;
}

function norm(s: string) {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function findPerson(snap: Snapshot, q: string) {
  const n = norm(q);
  return snap.people.find((p) => p.id === q || norm(p.name) === n || norm(p.alias) === n) ?? snap.people.find((p) => norm(p.name).includes(n) && n.length >= 3);
}
function findTeam(snap: Snapshot, q: string) {
  const n = norm(q);
  return snap.teams.find((t) => t.id === q || norm(t.name) === n) ?? snap.teams.find((t) => norm(t.name).includes(n) && n.length >= 3);
}
function findService(snap: Snapshot, q: string) {
  const n = norm(q);
  return snap.services.find((s) => s.id === q || norm(s.name) === n) ?? snap.services.find((s) => norm(s.name).includes(n) && n.length >= 3);
}

/** Accepts LLM-friendly moves: {"person":"Ines Duarte","to":"Instant Payouts"} etc. */
export function parseMoves(snap: Snapshot, movesJson: unknown): { moves: Move[]; errors: string[] } {
  const errors: string[] = [];
  let list: any[] = [];
  try {
    const v = typeof movesJson === 'string' ? JSON.parse(movesJson) : movesJson;
    list = Array.isArray(v) ? v : v ? [v] : [];
  } catch {
    return { moves: [], errors: ['movesJson must be a JSON array, e.g. [{"person":"Ines Duarte","to":"Instant Payouts"}]'] };
  }
  const moves: Move[] = [];
  for (const raw of list) {
    const to = raw.to ? findTeam(snap, String(raw.to)) : undefined;
    if (raw.handover || raw.type === 'handover') {
      const svc = findService(snap, String(raw.handover ?? raw.service ?? raw.serviceId ?? ''));
      const from = findPerson(snap, String(raw.from ?? ''));
      const toP = findPerson(snap, String(raw.to ?? ''));
      if (svc && from && toP) moves.push({ type: 'handover', serviceId: svc.id, from: from.id, to: toP.id });
      else errors.push(`Could not resolve handover ${JSON.stringify(raw)}`);
    } else if (raw.service || raw.serviceId) {
      const svc = findService(snap, String(raw.service ?? raw.serviceId));
      if (svc && to) moves.push({ type: 'service', serviceId: svc.id, to: to.id });
      else errors.push(`Could not resolve service move ${JSON.stringify(raw)}`);
    } else {
      const p = findPerson(snap, String(raw.person ?? raw.personId ?? raw.name ?? ''));
      if (p && to) moves.push({ type: 'person', personId: p.id, to: to.id });
      else errors.push(`Could not resolve ${JSON.stringify(raw)}${to ? '' : ' (unknown team)'}`);
    }
  }
  return { moves, errors };
}

function header(snap: Snapshot, isDemoData: boolean, expired: boolean) {
  return {
    dataset: snap.org.name,
    isDemoData,
    note: expired
      ? 'Your site snapshot passed its 24-hour limit and was deleted. These numbers come from the SYNTHETIC reference org (Kestrel Pay). Open Conway in Jira and choose "Your Site" to refresh it.'
      : isDemoData
        ? 'No site snapshot for this user yet. These numbers come from the SYNTHETIC reference org (Kestrel Pay). Open Conway in Jira and choose "Your Site" to analyse real data.'
        : `Live snapshot of ${snap.org.name}, ingested ${snap.ingestedAt}.`,
    teams: snap.teams.map((t) => t.name),
  };
}

export async function simulateReorgAction(payload: Payload, context?: Ctx) {
  const { snap, isDemoData, expired } = await loadSnapshot(accountOf(payload, context));
  const { moves, errors } = parseMoves(snap, payload.movesJson);
  if (!moves.length) return { ...header(snap, isDemoData, expired), error: errors.join('; ') || 'No moves given.' };
  const r = simulateReorg(snap, moves);
  const m = modelOf(snap);
  return {
    ...header(snap, isDemoData, expired),
    moves: moves.map((mv) => describeMove(m, baselineAssignment(m), mv)),
    unresolved: errors,
    before: brief(r.before),
    after: brief(r.after),
    newlyOrphanedRunbooks: r.newOrphans.map((o) => `${o.title} (${o.service})`),
    guardrails: r.guardrails,
    estimatedWaitingRemovedDaysPerEpic: Math.round((r.waitingRemovedHours / 24) * 10) / 10,
    summary: `Handoffs per epic ${r.before.handoffs.toFixed(2)} → ${r.after.handoffs.toFixed(2)}; coupling ${r.before.coupling.toFixed(2)} → ${r.after.coupling.toFixed(2)}; orphaned runbooks ${r.before.orphaned} → ${r.after.orphaned}; peak load ${pct(r.before.peakLoad)} → ${pct(r.after.peakLoad)}.`,
  };
}

export async function discoverTeamsAction(payload: Payload, context?: Ctx) {
  const { snap, isDemoData, expired } = await loadSnapshot(accountOf(payload, context));
  const res = typeof payload.resolution === 'number' && payload.resolution > 0 ? payload.resolution : undefined;
  const d = discover(snap, res);
  const name = (id: string) => snap.people.find((p) => p.id === id)?.name ?? id;
  return {
    ...header(snap, isDemoData, expired),
    method: `Seeded Louvain community detection (seed 202612, resolution ${d.resolution}), modularity ${d.modularity.toFixed(3)}`,
    naturalTeams: d.clusters.map((c) => ({ name: c.name, size: c.members.length, members: c.members.map(name), drawnFrom: [...new Set(c.members.map((id) => snap.teams.find((t) => t.id === snap.people.find((p) => p.id === id)?.teamId)?.name))] })),
    ifAdopted: brief(d.metrics),
    caveat: 'Louvain ignores ownership and load. Use rebalance-org for a plan that respects guardrails.',
  };
}

export async function rebalanceOrgAction(payload: Payload, context?: Ctx) {
  const { snap, isDemoData, expired } = await loadSnapshot(accountOf(payload, context));
  const num = (k: string) => (typeof payload[k] === 'number' ? (payload[k] as number) : typeof payload[k] === 'string' && payload[k] !== '' ? Number(payload[k]) : undefined);
  let load = num('maxCognitiveLoad');
  if (load != null && load > 1) load = load / 100;
  const c: Constraints = { maxHandoffs: num('maxHandoffs'), maxLoad: load, maxOrphans: num('maxOrphans'), maxMoves: num('maxMoves') };
  const plan = rebalanceOrg(snap, c);
  return {
    ...header(snap, isDemoData, expired),
    feasible: plan.feasible,
    blockingConstraint: plan.blockingConstraint,
    constraints: plan.constraints,
    steps: plan.steps.map((s, i) => `${i + 1}. ${s.label} → handoffs ${s.after.handoffs.toFixed(2)}, orphaned ${s.after.orphaned}, peak load ${pct(s.after.peakLoad)}`),
    runbookTransfers: plan.runbookTransfers.map((t) => `${t.serviceName}: ${snap.people.find((p) => p.id === t.from)?.name} → ${snap.people.find((p) => p.id === t.to)?.name} (${t.artifacts.length} runbooks)`),
    before: brief(plan.before),
    after: brief(plan.after),
    estimatedWaitingRemovedDaysPerEpic: Math.round((plan.waitingRemovedHours / 24) * 10) / 10,
    search: `Deterministic beam search (K=8): ${plan.explored} states in ${plan.millis} ms. Same inputs always return the same plan.`,
  };
}

export async function explainTeamAction(payload: Payload, context?: Ctx) {
  const { snap, isDemoData, expired } = await loadSnapshot(accountOf(payload, context));
  const t = findTeam(snap, String(payload.teamId ?? payload.team ?? ''));
  if (!t) return { ...header(snap, isDemoData, expired), error: `Unknown team. Known teams: ${snap.teams.map((x) => x.name).join(', ')}` };
  const e = explainTeam(snap, t.id);
  return { ...header(snap, isDemoData, expired), ...e, load: e ? pct(e.load) : undefined };
}

function brief(s: { handoffs: number; coupling: number; orphaned: number; peakLoad: number; peakTeamId: string | null }) {
  return { handoffsPerEpic: Number(s.handoffs.toFixed(2)), coupling: Number(s.coupling.toFixed(2)), orphanedRunbooks: s.orphaned, peakCognitiveLoad: pct(s.peakLoad), peakTeam: s.peakTeamId };
}

export { applyMoves };
