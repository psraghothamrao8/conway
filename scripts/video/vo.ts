/**
 * Voice-over script pinned to the rendered video's real event timings.
 *   npx tsx scripts/video/vo.ts   (reads video/out/events.json → video/VO_SCRIPT.md)
 * Numbers come from the engine run that produced the video.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '../..');
const ev = JSON.parse(fs.readFileSync(path.join(ROOT, 'video/out/events.json'), 'utf8')) as {
  durationMs: number;
  events: { t: number; type: string; data?: any }[];
  plan: { before: any; after: any; steps: string[]; waitDays: number };
};
const p = ev.plan;
const pct = (x: number) => `${Math.round(x * 100)}%`;
const cut = Math.round((1 - p.after.handoffs / p.before.handoffs) * 100);
const ts = (ms: number) => {
  const s = Math.max(0, ms) / 1000;
  return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
};
const firstCaption = (step: number, nth = 0) => ev.events.filter((e) => e.type === 'caption' && e.data?.step === step)[nth]?.t;
const find = (type: string) => ev.events.find((e) => e.type === type)?.t ?? 0;

const beats: { t: number; shot: string; vo: string }[] = [
  { t: find('card:intro'), shot: 'Title card: the Converging Caliper logo snaps into alignment.', vo: 'This is Conway: a flight simulator for org design.' },
  { t: firstCaption(0) ?? find('story:start'), shot: "Org Chart lens: Kestrel Pay's reporting tree.", vo: "Here's how Kestrel Pay thinks it works." },
  { t: firstCaption(1) ?? 0, shot: 'One click: the tree explodes into the real work graph; coral lines ignite.', vo: "**Every org chart is a polite fiction.** Here's how work actually flows." },
  { t: firstCaption(2) ?? 0, shot: 'Cockpit dials pulse.', vo: `${spell(p.before.handoffs)} handoffs per epic. Platform and Data at ${Math.round(p.before.peakLoad * 100)} percent load.` },
  { t: firstCaption(3) ?? 0, shot: 'Edge spotlight; the evidence drawer staggers in with issue keys.', vo: 'Every line has evidence behind it: handoffs, blocking links, co-edited runbooks.' },
  { t: firstCaption(4) ?? 0, shot: 'Natural Teams: the Louvain morph; violet membranes form; ghost needles drop.', vo: 'No LLM guesswork. Seeded Louvain finds the team hiding across five teams: Instant Payouts.' },
  { t: firstCaption(5) ?? 0, shot: 'Back to Current Teams; Ines is dragged toward Instant Payouts; the membrane stretches.', vo: 'The obvious move: Ines, to Payouts.' },
  { t: find('shockwave'), shot: 'Drop → bus-factor shockwave; orphaned runbooks flare; guardrail card.', vo: "**Algorithms don't know who holds the keys at two in the morning.** Six runbooks, orphaned." },
  { t: firstCaption(6) ?? 0, shot: 'Undo. Rovo panel; the goal is typed; constraints appear; the beam search runs.', vo: 'Undo. Ask Rovo. A deterministic optimizer does the maths.' },
  { t: find('rovo:replaying'), shot: 'Move Replay: violet trails, dials step down move by move, the runbook handover glides to Tomás.', vo: `Six moves land on the dials. Handoffs down ${cut} percent, zero orphaned runbooks, every team under eighty.` },
  { t: firstCaption(7) ?? 0, shot: 'Diff lens: ghosts and migration arrows.', vo: 'What changes: six moves. No headcount cuts.' },
  { t: firstCaption(8) ?? 0, shot: 'Cipher Anonymise wave.', vo: 'Built for clarity, never surveillance.' },
  { t: firstCaption(9) ?? 0, shot: 'Publish modal: Confluence Shutter; before/after table; privacy strip.', vo: 'One click publishes a Readiness Brief to Confluence: the moves, the numbers, and a runbook handover checklist.' },
  { t: find('card:mcp'), shot: 'MCP card: a JSON-RPC tools/call to rebalance-org returns the same plan.', vo: 'The same deterministic engine is a tool any agent can call, through Rovo or the Forge MCP server.' },
  { t: find('card:arch'), shot: 'Architecture card builds in.', vo: 'Jira, Confluence and the Teamwork Graph, read as you, into one engine. Nothing leaves Atlassian.' },
  { t: find('card:close'), shot: 'Close card: results count up; logo.', vo: "**Don't ship a reorg you haven't simulated.** Conway." },
];
function spell(x: number) {
  const words = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
  const r = Math.round(x * 10) / 10;
  return `${words[Math.floor(r)] ?? Math.floor(r)} point ${words[Math.round((r % 1) * 10)]}`.replace(/^./, (c) => c.toUpperCase());
}

const lines: string[] = [];
lines.push('# Conway demo: voice-over script', '');
lines.push(`Rendered video length: **${ts(ev.durationMs)}** (1080p60). Timestamps are the moments the beat appears on screen, from \`video/out/events.json\`.`, '');
lines.push('Read at about 140 words per minute, calm and confident. **Bold** lines are the three lines to land. Record with your own voice, clean it with Adobe Podcast Enhance (55–65%), normalise to −14 LUFS, and duck `music.wav` to about −22 dB under the voice (or use `mix.wav` as is for a no-voice cut).', '');
lines.push('| Time | On screen | Voice-over | ≈ spoken / window |', '|---|---|---|---|');
const sorted = beats.filter((x) => x.t != null).sort((a, b) => a.t - b.t);
sorted.forEach((b, i) => {
  const words = b.vo.replace(/\*\*/g, '').split(/\s+/).filter(Boolean).length;
  const window = ((sorted[i + 1]?.t ?? ev.durationMs) - b.t) / 1000;
  lines.push(`| ${ts(b.t)} | ${b.shot} | ${b.vo} | ${(words / 2.33).toFixed(1)} s / ${window.toFixed(1)} s |`);
});
const totalWords = sorted.reduce((n, b) => n + b.vo.replace(/\*\*/g, '').split(/\s+/).filter(Boolean).length, 0);
lines.push('', `Total ≈ ${totalWords} words (≈ ${Math.round(totalWords / 2.33)} s of speech in a ${Math.round(ev.durationMs / 1000)} s video), leaving room for the visuals and sound design to breathe.`);
lines.push('', '## Optional 8-second "Your Site" beat (after deploying)', '', 'Record Conway on a real dev site (Dataset → Your Site), showing the loading telemetry and real issue keys in the evidence drawer. Insert it before the MCP card: *"Same engine, on a real site."*', '');
lines.push('## Numbers used (from the engine)', '', `- Handoffs per epic ${p.before.handoffs.toFixed(2)} → ${p.after.handoffs.toFixed(2)} (−${cut}%)`, `- Coupling ${p.before.coupling.toFixed(2)} → ${p.after.coupling.toFixed(2)}`, `- Orphaned runbooks ${p.before.orphaned} → ${p.after.orphaned} (the naive Ines move makes 6)`, `- Peak load ${pct(p.before.peakLoad)} → ${pct(p.after.peakLoad)}`, `- Estimated waiting removed ≈ ${p.waitDays} days per epic`, '', '### Plan', ...p.steps.map((s, i) => `${i + 1}. ${s}`));
fs.writeFileSync(path.join(ROOT, 'video/VO_SCRIPT.md'), lines.join('\n') + '\n');
console.log(`VO_SCRIPT.md written (${beats.length} beats, ${ts(ev.durationMs)})`);
