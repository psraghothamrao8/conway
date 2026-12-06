# Conway demo: voice-over script

Rendered video length: **1:49** (1080p60). Timestamps are the moments the beat appears on screen, from `video/out/events.json`.

Read at about 140 words per minute, calm and confident. **Bold** lines are the three lines to land. Record with your own voice, clean it with Adobe Podcast Enhance (55–65%), normalise to −14 LUFS, and duck `music.wav` to about −22 dB under the voice (or use `mix.wav` as is for a no-voice cut).

| Time | On screen | Voice-over | ≈ spoken / window |
|---|---|---|---|
| 0:00 | Title card: the Converging Caliper logo snaps into alignment. | This is Conway: a flight simulator for org design. | 3.9 s / 4.6 s |
| 0:04 | Org Chart lens: Kestrel Pay's reporting tree. | Here's how Kestrel Pay thinks it works. | 3.0 s / 4.6 s |
| 0:09 | One click: the tree explodes into the real work graph; coral lines ignite. | **Every org chart is a polite fiction.** Here's how work actually flows. | 5.2 s / 6.2 s |
| 0:15 | Cockpit dials pulse. | Four point seven handoffs per epic. Platform and Data at 85 percent load. | 5.6 s / 6.0 s |
| 0:21 | Edge spotlight; the evidence drawer staggers in with issue keys. | Every line has evidence behind it: handoffs, blocking links, co-edited runbooks. | 4.7 s / 7.8 s |
| 0:29 | Natural Teams: the Louvain morph; violet membranes form; ghost needles drop. | No LLM guesswork. Seeded Louvain finds the team hiding across five teams: Instant Payouts. | 6.0 s / 9.1 s |
| 0:38 | Back to Current Teams; Ines is dragged toward Instant Payouts; the membrane stretches. | The obvious move: Ines, to Payouts. | 2.6 s / 3.4 s |
| 0:41 | Drop → bus-factor shockwave; orphaned runbooks flare; guardrail card. | **Algorithms don't know who holds the keys at two in the morning.** Six runbooks, orphaned. | 6.4 s / 6.9 s |
| 0:48 | Undo. Rovo panel; the goal is typed; constraints appear; the beam search runs. | Undo. Ask Rovo. A deterministic optimizer does the maths. | 3.9 s / 5.1 s |
| 0:53 | Move Replay: violet trails, dials step down move by move, the runbook handover glides to Tomás. | Six moves land on the dials. Handoffs down 78 percent, zero orphaned runbooks, every team under eighty. | 7.3 s / 9.3 s |
| 1:03 | Diff lens: ghosts and migration arrows. | What changes: six moves. No headcount cuts. | 3.0 s / 6.0 s |
| 1:09 | Cipher Anonymise wave. | Built for clarity, never surveillance. | 2.1 s / 5.2 s |
| 1:14 | Publish modal: Confluence Shutter; before/after table; privacy strip. | One click publishes a Readiness Brief to Confluence: the moves, the numbers, and a runbook handover checklist. | 7.3 s / 10.4 s |
| 1:24 | MCP card: a JSON-RPC tools/call to rebalance-org returns the same plan. | The same deterministic engine is a tool any agent can call, through Rovo or the Forge MCP server. | 7.7 s / 9.2 s |
| 1:33 | Architecture card builds in. | Jira, Confluence and the Teamwork Graph, read as you, into one engine. Nothing leaves Atlassian. | 6.4 s / 8.0 s |
| 1:41 | Close card: results count up; logo. | **Don't ship a reorg you haven't simulated.** Conway. | 3.4 s / 7.2 s |

Total ≈ 183 words (≈ 79 s of speech in a 109 s video), leaving room for the visuals and sound design to breathe.

## Optional 8-second "Your Site" beat (after deploying)

Record Conway on a real dev site (Dataset → Your Site), showing the loading telemetry and real issue keys in the evidence drawer. Insert it before the MCP card: *"Same engine, on a real site."*

## Numbers used (from the engine)

- Handoffs per epic 4.72 → 1.06 (−78%)
- Coupling 0.42 → 0.25
- Orphaned runbooks 2 → 0 (the naive Ines move makes 6)
- Peak load 85% → 74%
- Estimated waiting removed ≈ 4.5 days per epic

### Plan
1. Move Ines Duarte → Instant Payouts
2. Move Priya Raman → Instant Payouts
3. Move Amara Nwosu → Instant Payouts
4. Move Kenji Watanabe → Instant Payouts
5. Pair-move Payout Rails (3 docs) → Instant Payouts
6. Hand over Event Bus runbooks: Ines Duarte → Tomás Silva
