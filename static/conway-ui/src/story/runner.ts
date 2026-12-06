/**
 * Story Mode: a declarative 10-step script that drives the *real* UI state
 * (never a recording). Esc, or any click on the canvas, drops into free exploration.
 * All timing runs on the shared clock, so the capture script renders it frame-exact.
 */
import { STORY_PROMPT, modelOf, baselineAssignment, type Snapshot } from '@engine';
import { clock } from '../lib/clock';
import { bus, getState, setState } from '../lib/store';
import * as actions from '../lib/actions';
import { storyPublishPreview } from '../hud/PublishModal';

class Cancelled extends Error {}
let token: { cancelled: boolean } | null = null;

const TOTAL = 10;

function caption(step: number, text: string, sub?: string) {
  setState({ story: { step, total: TOTAL, caption: text, sub, at: clock.now() } });
}

async function wait(ms: number) {
  const t = token;
  await clock.wait(ms);
  if (!t || t.cancelled) throw new Cancelled();
}

function heaviestCross(snap: Snapshot) {
  let best = snap.edges[0];
  const team = new Map(snap.people.map((p) => [p.id, p.teamId]));
  for (const e of snap.edges) if (team.get(e.a) !== team.get(e.b) && e.w > (best && team.get(best.a) !== team.get(best.b) ? best.w : -1)) best = e;
  return best;
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
const first = (name: string) => name.split(' ')[0];

export async function playStory() {
  if (token) return;
  const s0 = getState();
  if (!s0.snap || s0.phase !== 'ready') return;
  token = { cancelled: false };
  const snap = s0.snap;
  const m = modelOf(snap);
  void baselineAssignment(m);
  try {
    // reset to a clean stage
    actions.resetScenario();
    actions.toggleAnonymise(false);
    setState({ drawer: null, selection: null, publish: { open: false, stage: 'form', at: 0 }, coach: -1, layersOpen: false, datasetMenu: false, rovo: { prompt: '', status: 'idle', feed: [], plan: null, replayIndex: -1 } });
    const base = getState().baseline!;
    const org = snap.org.name;
    const ines = snap.people.find((p) => p.name === 'Ines Duarte') ?? snap.people.find((p) => p.title.startsWith('Staff')) ?? snap.people[0];
    const payouts = snap.teams.find((t) => t.id === 'payouts') ?? snap.teams[snap.teams.length - 1];
    const homeTeam = snap.teams.find((t) => t.id === ines.teamId)!;

    // 1 · Org Chart
    if (getState().lens !== 'org') {
      actions.setLens('org');
      await wait(900);
    }
    caption(0, `How ${org} thinks it works.`, `${snap.people.length} engineers, ${snap.teams.length} teams, one tidy reporting tree.`);
    await wait(4600);

    // 2 · Org Chart → Current Teams
    actions.setLens('current');
    caption(1, 'Every org chart is a polite fiction.', 'Click once, and Conway shows how work actually moves: 90 days of Jira and Confluence.');
    await wait(6200);

    // 3 · The dials pulse with the pain
    actions.pulseDials(['handoffs', 'coupling', 'load']);
    caption(2, `${base.handoffs.toFixed(1)} handoffs per epic. ${pct(base.coupling)} of collaboration crosses a team boundary.`, `${snap.teams.find((t) => t.id === base.peakTeamId)?.name ?? 'One team'} is running at ${pct(base.peakLoad)} cognitive load.`);
    await wait(6000);

    // 4 · Edge spotlight + evidence drawer
    const e = heaviestCross(snap);
    actions.select({ type: 'edge', a: e.a, b: e.b });
    const na = snap.people.find((p) => p.id === e.a)!;
    const nb = snap.people.find((p) => p.id === e.b)!;
    caption(3, `The heaviest line: ${na.name} ↔ ${nb.name}.`, 'Real evidence behind every line: handoffs, blocking links, co-edited runbooks.');
    await wait(7800);

    // 5 · Natural Teams (Louvain)
    actions.select(null);
    actions.closeDrawer();
    actions.setLens('natural');
    const nat = getState().natural!;
    const natPay = nat.clusters.find((c) => c.members.includes(ines.id));
    caption(4, `Louvain finds the team hiding across ${natPay ? new Set(natPay.members.map((id) => snap.people.find((p) => p.id === id)!.teamId)).size : 4} teams: ${natPay?.name ?? 'a natural cluster'}.`, `No LLM guesswork. Seeded community detection. Ghost needles: handoffs ${base.handoffs.toFixed(2)} → ${nat.metrics.handoffs.toFixed(2)} if adopted.`);
    await wait(8000);

    // 6 · Naive drag: Ines → Instant Payouts → shockwave
    actions.setLens('current');
    await wait(1100);
    caption(5, `Leadership's first idea: move ${ines.name} to ${payouts.name}.`, `${first(ines.name)} is the glue between ${homeTeam.name} and every payout.`);
    await wait(1500);
    await new Promise<void>((resolve) => bus.emit({ type: 'ghostDrag', personId: ines.id, teamId: payouts.id, durationMs: 1900, resolve }));
    const after = getState().metrics!;
    await wait(500);
    caption(5, "Algorithms don't know who holds the keys at two in the morning.", `Handoffs fall to ${after.handoffs.toFixed(2)}, but orphaned runbooks jump ${base.orphaned} → ${after.orphaned}. Nobody left in ${homeTeam.name} can run them.`);
    await wait(6400);

    // 7 · Undo → Rovo → Rebalance → Move Replay
    actions.undo();
    actions.closeDrawer();
    caption(6, 'Undo. Ask Rovo for a plan that respects the guardrails.', 'Rovo only translates the goal into constraints. A deterministic optimizer does the maths.');
    await wait(1200);
    actions.openDrawer('scenario');
    await wait(500);
    for (let i = 1; i <= STORY_PROMPT.length; i += 3) {
      setState((st) => ({ rovo: { ...st.rovo, prompt: STORY_PROMPT.slice(0, i) } }));
      await wait(24);
    }
    setState((st) => ({ rovo: { ...st.rovo, prompt: STORY_PROMPT } }));
    await wait(500);
    const run = actions.runRovo(STORY_PROMPT, { replayGapMs: 760 });
    await wait(1700);
    caption(6, 'Beam search over every candidate move, swap and runbook handover.', 'Then Move Replay: each step lands on the dials.');
    await run;
    if (token?.cancelled) throw new Cancelled();
    const plan = getState().rovo.plan;
    if (plan) {
      caption(6, `${plan.steps.length} moves. Handoffs −${Math.round((1 - plan.after.handoffs / plan.before.handoffs) * 100)}%, ${plan.after.orphaned} orphaned runbooks, every team under ${Math.round((plan.constraints.maxLoad ?? 0.8) * 100)}%.`, `About ${(plan.waitingRemovedHours / 24).toFixed(1)} days of waiting removed per epic (estimate from 90-day history).`);
    }
    await wait(4200);

    // 8 · Diff
    actions.closeDrawer();
    actions.setLens('diff');
    caption(7, 'What changes: six moves. No headcount cuts.', 'Ghosts show where people sit today; arrows show the plan.');
    await wait(6000);

    // 9 · Anonymise
    actions.toggleAnonymise(true);
    caption(8, 'Built for clarity, never surveillance.', 'One switch replaces every name with a stable alias, on screen and in the brief.');
    await wait(5200);

    // 10 · Publish preview
    caption(9, 'One click: a Reorg Readiness Brief in Confluence.', 'Storage-format page, snapshot attached, runbook transfer checklist. Preview only; nothing is written.');
    await storyPublishPreview();
    await wait(2600);
    setState((st) => ({ publish: { ...st.publish, open: false } }));
    caption(9, "Don't ship a reorg you haven't simulated.", 'Now explore: drag anyone, ask Rovo, or press Esc.');
    await wait(4200);
  } catch (err) {
    if (!(err instanceof Cancelled)) console.error(err);
  } finally {
    token = null;
    setState({ story: null });
  }
}

export function stopStory() {
  if (!token) return;
  token.cancelled = true;
  token = null;
  setState({ story: null });
}

export function storyRunning(): boolean {
  return token != null;
}
