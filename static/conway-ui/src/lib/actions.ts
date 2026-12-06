import {
  applyMoves,
  baselineAssignment,
  describeMove,
  discover,
  evaluate,
  generateKestrelPay,
  modelOf,
  parseConstraints,
  simulateReorg,
  summarize,
  type MetricsSummary,
  type Move,
  type Snapshot,
} from '@engine';
import { clock } from './clock';
import { bus, getState, setState, type DialId, type DrawerTab, type FeedItem, type Lens, type LoadStage } from './store';
import * as backend from './backend';

let feedId = 1;
let toastId = 1;

export function toast(text: string, kind: 'info' | 'success' | 'warning' = 'info') {
  const t = { id: toastId++, kind, text, at: clock.now() };
  setState((s) => ({ toasts: [...s.toasts, t].slice(-3) }));
  clock.wait(4200).then(() => setState((s) => ({ toasts: s.toasts.filter((x) => x.id !== t.id) })));
}

// ---- boot & datasets ----------------------------------------------------------

export async function boot() {
  try {
    if (localStorage.getItem('conway.coach') === 'done') setState({ coach: -1 });
  } catch {
    /* storage may be unavailable in sandboxed iframes */
  }
  // The Forge bridge handshake can take a few seconds inside Jira: never block the first frame on it.
  const env = backend.detectForge().then((env) => {
    const host = env.siteUrl ? new URL(env.siteUrl).host.split('.')[0] : null;
    setState({ inForge: env.inForge, siteName: host, ...(env.colorMode ? { theme: env.colorMode } : {}) });
  });
  await Promise.all([env, loadReference(true)]);
}

const REF_STAGES: Omit<LoadStage, 'state'>[] = [
  { key: 'roster', label: 'Team roster' },
  { key: 'jira', label: 'Epics & issues' },
  { key: 'changelog', label: 'Assignee changelogs' },
  { key: 'confluence', label: 'Confluence authorship' },
  { key: 'graph', label: 'Collaboration graph' },
  { key: 'louvain', label: 'Louvain communities' },
];

export async function loadReference(first = false) {
  setState({ phase: 'loading', dataset: 'reference', stages: REF_STAGES.map((s) => ({ ...s, state: 'pending' })) });
  const snap = generateKestrelPay();
  const counts: Record<string, number> = {
    roster: snap.people.length,
    jira: snap.stats.epicCount,
    changelog: snap.issues.filter((i) => i.assignees.length > 1).length,
    confluence: snap.stats.pageCount,
    graph: snap.edges.length,
    louvain: 0,
  };
  const natural = discover(snap);
  counts.louvain = natural.clusters.length;
  for (let i = 0; i < REF_STAGES.length; i++) {
    setState((s) => ({ stages: s.stages.map((st, k) => ({ ...st, state: k < i ? 'done' : k === i ? 'active' : 'pending', count: k <= i ? counts[st.key] : st.count })) }));
    await clock.wait(first ? 210 : 120);
  }
  setState((s) => ({ stages: s.stages.map((st) => ({ ...st, state: 'done', count: counts[st.key] })) }));
  await clock.wait(first ? 260 : 120);
  installSnapshot(snap, 'reference', natural);
}

export async function loadSite() {
  if (!getState().inForge) {
    toast('Your Site needs Conway installed on an Atlassian site. Showing the Reference Org.', 'info');
    return;
  }
  const { ingestSite } = await import('./ingest');
  try {
    const result = await ingestSite((stages) => setState({ phase: 'loading', dataset: 'site', stages }));
    if (result.kind === 'sparse') {
      setState({ phase: 'sparse', errorText: result.message, snap: result.snapshot ?? null });
      return;
    }
    installSnapshot(result.snapshot, 'site');
    backend.saveSnapshot(result.snapshot).catch(() => toast('Snapshot could not be saved for Rovo; Rovo will use the reference org.', 'warning'));
  } catch (e) {
    setState({ phase: 'error', errorText: (e as Error).message });
  }
}

export function installSnapshot(snap: Snapshot, dataset: 'reference' | 'site', natural = discover(snap)) {
  const m = modelOf(snap);
  const a = baselineAssignment(m);
  const baseline = summarize(m, a, evaluate(m, a), false);
  setState({
    snap,
    dataset,
    natural,
    baseline,
    metrics: baseline,
    ghost: null,
    moves: [],
    redoStack: [],
    phase: 'ready',
    lens: 'current',
    lensChangedAt: clock.now(),
    selection: null,
    breach: null,
    drawer: null,
    rovo: { prompt: '', status: 'idle', feed: [], plan: null, replayIndex: -1 },
  });
}

// ---- scenario -----------------------------------------------------------------

export function metricsFor(moves: Move[]): MetricsSummary {
  const snap = getState().snap!;
  const m = modelOf(snap);
  const a = applyMoves(m, baselineAssignment(m), moves);
  return summarize(m, a, evaluate(m, a), false);
}

function setMoves(moves: Move[], redoStack: Move[] = []) {
  setState({ moves, redoStack, metrics: metricsFor(moves), ghost: getState().lens === 'natural' ? getState().ghost : null });
}

/** Apply a user (or story) move. Returns the orphans it created, if any. */
export function applyMove(mv: Move, opts: { quiet?: boolean } = {}) {
  const s = getState();
  if (!s.snap) return [];
  const before = s.metrics!;
  const next = [...s.moves, mv];
  const after = metricsFor(next);
  const was = new Set(before.orphanIds);
  const created = after.orphanIds.filter((id) => !was.has(id));
  setState({ moves: next, redoStack: [], metrics: after, ghost: null });
  if (s.coach === 1) advanceCoach(2);
  if (created.length && !opts.quiet) {
    const orphans = created.map((id) => {
      const art = s.snap!.artifacts.find((x) => x.id === id)!;
      return { id, title: art.title, service: s.snap!.services.find((v) => v.id === art.serviceId)?.name ?? '' };
    });
    const personId = mv.type === 'person' ? mv.personId : mv.type === 'swap' ? mv.a : '';
    setState({ breach: { move: mv, orphans, at: clock.now() }, guardrailFlashAt: clock.now() });
    bus.emit({ type: 'shockwave', personId, artifactIds: created });
    openDrawer('guardrails');
  }
  return created;
}

export function undo() {
  const s = getState();
  if (!s.moves.length) return;
  const last = s.moves[s.moves.length - 1];
  setMoves(s.moves.slice(0, -1), [...s.redoStack, last]);
  if (s.breach && s.breach.move === last) setState({ breach: null });
}

export function redo() {
  const s = getState();
  if (!s.redoStack.length) return;
  const mv = s.redoStack[s.redoStack.length - 1];
  setMoves([...s.moves, mv], s.redoStack.slice(0, -1));
}

export function resetScenario() {
  setMoves([]);
  setState({ breach: null, rovo: { ...getState().rovo, plan: null, status: 'idle', replayIndex: -1 } });
}

export function previewMove(mv: Move | null) {
  const s = getState();
  if (!s.snap) return;
  setState({ ghost: mv ? metricsFor([...s.moves, mv]) : s.lens === 'natural' ? s.natural?.metrics ?? null : null });
}

// ---- lenses, UI ----------------------------------------------------------------

export function setLens(lens: Lens) {
  const s = getState();
  if (s.lens === lens) return;
  setState({
    lens,
    lensChangedAt: clock.now(),
    ghost: lens === 'natural' ? s.natural?.metrics ?? null : null,
    moveMenu: null,
    selection: s.selection?.type === 'edge' ? null : s.selection,
  });
  if (lens === 'natural' && s.coach === 0) advanceCoach(1);
}

export function advanceCoach(n: number) {
  setState({ coach: n });
  if (n >= 3 || n < 0) {
    clock.wait(n >= 3 ? 2600 : 0).then(() => {
      setState({ coach: -1 });
      try {
        localStorage.setItem('conway.coach', 'done');
      } catch {
        /* ignore */
      }
    });
  }
}

export function toggleAnonymise(v?: boolean) {
  const s = getState();
  const next = v ?? !s.anonymise;
  if (next === s.anonymise) return;
  setState({ anonymise: next, anonymiseAt: clock.now() });
}

export function openDrawer(tab: DrawerTab) {
  const s = getState();
  setState({ drawer: tab, drawerAt: s.drawer === tab ? s.drawerAt : clock.now() });
}

export function closeDrawer() {
  setState({ drawer: null, selection: null });
}

export function select(sel: ReturnType<typeof getState>['selection']) {
  setState({ selection: sel, moveMenu: null });
  if (sel) openDrawer('inspect');
}

export function pulseDials(dials: DialId[]) {
  setState({ pulse: { dials, at: clock.now() } });
}

export function displayName(id: string): string {
  const s = getState();
  const p = s.snap?.people.find((x) => x.id === id);
  if (!p) return s.snap?.leader?.id === id ? s.snap.leader.name : id;
  return s.anonymise ? p.alias : p.name;
}

// ---- Rovo ------------------------------------------------------------------------

function feed(item: Omit<FeedItem, 'id' | 'at'>) {
  setState((s) => ({ rovo: { ...s.rovo, feed: [...s.rovo.feed, { ...item, id: feedId++, at: clock.now() }] } }));
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

export async function runRovo(prompt: string, opts: { replayGapMs?: number } = {}) {
  const s = getState();
  if (!s.snap || s.rovo.status === 'thinking' || s.rovo.status === 'replaying') return;
  openDrawer('scenario');
  setState({ rovo: { ...s.rovo, prompt, status: 'thinking', plan: null, replayIndex: -1 } });
  feed({ role: 'user', text: prompt });
  await clock.wait(520);
  const { constraints, understood } = parseConstraints(prompt);
  feed({ role: 'rovo', text: understood.length ? 'Translating your goal into engine constraints:' : 'Using default guardrails:', detail: understood.length ? understood : ['every team ≤ 80% cognitive load', 'zero orphaned runbooks', 'at most 6 moves'] });
  await clock.wait(620);
  const startMoves = s.moves;
  const { plan, where } = await backend.rebalance(s.snap, s.dataset, constraints, startMoves);
  const snap = s.snap;
  const m = modelOf(snap);
  feed({
    role: 'engine',
    text: `rebalance-org · deterministic beam search (K=8, depth ${plan.constraints.maxMoves ?? 6})`,
    detail: [`${plan.explored.toLocaleString()} states explored in ${Math.max(1, plan.millis)} ms (${where === 'forge' ? 'Forge function' : 'in-browser engine'})`, `same inputs → same plan, every time`],
  });
  await clock.wait(480);
  if (!plan.feasible) {
    setState((st) => ({ rovo: { ...st.rovo, status: 'infeasible', plan } }));
    feed({
      role: 'rovo',
      text: `I couldn't satisfy every constraint. The blocker is ${plan.blockingConstraint}. The closest plan is listed below; nothing has been applied.`,
    });
    return;
  }
  const b = plan.before;
  const a = plan.after;
  const handovers = plan.steps.filter((x) => x.kind === 'handover');
  const base = baselineAssignment(m);
  const narr =
    `Found a ${plan.steps.length}-move plan. Handoffs per epic ${b.handoffs.toFixed(2)} → ${a.handoffs.toFixed(2)} (−${Math.round((1 - a.handoffs / b.handoffs) * 100)}%), coupling ${b.coupling.toFixed(2)} → ${a.coupling.toFixed(2)}, ` +
    `orphaned runbooks ${b.orphaned} → ${a.orphaned}, peak load ${pct(b.peakLoad)} → ${pct(a.peakLoad)}.` +
    (handovers.length ? ` The key is pairing the people moves with ${handovers.length === 1 ? 'a runbook handover' : 'runbook handovers'}, so nobody leaves knowledge behind.` : '');
  feed({ role: 'rovo', text: narr, detail: plan.steps.map((st, i) => `${i + 1}. ${describeMove(m, base, st.move, getState().anonymise)}`) });
  setState((st) => ({ rovo: { ...st.rovo, status: 'replaying', plan } }));
  await clock.wait(500);
  await replayPlan(startMoves, plan.steps.map((x) => x.move), opts.replayGapMs ?? 640);
  setState((st) => ({ rovo: { ...st.rovo, status: 'done', replayIndex: plan.steps.length } }));
  pulseDials(['handoffs', 'coupling', 'orphaned', 'load']);
  toast(`Plan applied: ${plan.steps.length} moves · ${a.orphaned} orphaned · peak load ${pct(a.peakLoad)}`, 'success');
}

/** Rovo Move Replay: apply moves one by one along violet trails while the dials step. */
export async function replayPlan(startMoves: Move[], moves: Move[], gap: number) {
  for (let i = 0; i < moves.length; i++) {
    const mv = moves[i];
    if (mv.type === 'person') bus.emit({ type: 'trail', kind: 'person', fromId: mv.personId, teamId: mv.to });
    else if (mv.type === 'service') bus.emit({ type: 'trail', kind: 'service', fromId: `svc:${mv.serviceId}`, teamId: mv.to });
    else if (mv.type === 'handover') bus.emit({ type: 'trail', kind: 'handover', fromId: mv.from, toId: mv.to });
    else bus.emit({ type: 'trail', kind: 'person', fromId: mv.a });
    setState((s) => ({ rovo: { ...s.rovo, replayIndex: i } }));
    setMoves([...startMoves, ...moves.slice(0, i + 1)]);
    await clock.wait(gap);
  }
  setState({ breach: null });
}

export async function applyClosestPlan() {
  const s = getState();
  if (!s.rovo.plan) return;
  setState({ rovo: { ...s.rovo, status: 'replaying' } });
  await replayPlan(s.moves, s.rovo.plan.steps.map((x) => x.move), 600);
  setState((st) => ({ rovo: { ...st.rovo, status: 'done' } }));
}

// ---- story helpers -----------------------------------------------------------------

export function newOrphansIfApplied(mv: Move): number {
  const s = getState();
  const sim = simulateReorg(s.snap!, [...s.moves, mv]);
  return sim.after.orphaned - s.metrics!.orphaned;
}
