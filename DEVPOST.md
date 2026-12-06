# CONWAY: simulate your org before you ship a reorg

*A flight simulator for Jira, Confluence & the Teamwork Graph.*

Category: Software Teams · Bonus: Rovo agent + Forge MCP server (rovo:mcp) + Teamwork Graph

## Inspiration
Every engineering org ships reorgs like a deploy to production with no staging environment. Someone redraws the boxes in a slide deck, announces it on a Monday, and three weeks later learns that the one engineer who could run the payout failover now sits in a different team. Conway's Law says your systems mirror your communication structure. We wanted a wind tunnel for it.

## What it does
Conway reads 90 days of real collaboration from Jira and Confluence (handoffs, blocking links, co-edited runbooks, comments) and teams from the Teamwork Graph. It turns them into a live, interactive model of how work actually flows.

- **Four lenses tell one story.** *Org Chart* shows how you think you work. *Current Teams* shows how you actually work: coral lines are cross-team friction, with real evidence behind every line. *Natural Teams* shows how the work wants to be organised, using seeded Louvain community detection. *Diff* shows what changes.
- **Drag anyone, see the consequences instantly.** Four cockpit dials show handoffs per epic, coupling, orphaned runbooks and peak cognitive load. Ghost needles predict the result before you drop.
- **Guardrails no algorithm knows about.** Move the person who is the only editor of six runbooks and Conway fires a bus-factor shockwave. It names every runbook left with no editor in the owning team.
- **Rovo, without the hallucination.** Ask the Conway agent "cut handoffs under 2 per epic, keep every team below 80% load, leave zero orphaned runbooks". Rovo translates that into constraints. A deterministic beam search finds the plan, people moves plus runbook handovers, and replays it move by move.
- **One click to a Reorg Readiness Brief** in Confluence: before/after table, ordered moves, runbook transfer checklist, snapshot image, anonymisation status.
- **The same engine as MCP tools**, so any agent can ask Conway before it reorganises anything.
- **Built for clarity, never surveillance.** Anonymise swaps every name for a stable alias, on screen and in the brief. No person is ever coloured red, and Conway never proposes headcount cuts.

On the synthetic reference org (Kestrel Pay, 42 engineers), the naive move cuts handoffs but orphans 6 runbooks. Rovo's 6-move plan cuts handoffs per epic by 78% (4.72 → 1.06), leaves 0 orphaned runbooks and keeps every team under 80% load. It removes an estimated 4.5 days of waiting per epic, based on 90-day history.

## How we built it
- **Forge**: `jira:globalPage` Custom UI, resolvers that read as the user in small slices under the 25 s limit (cursor-based `/rest/api/3/search/jql`, bulk changelogs, Confluence v2), Forge KVS for a compact chunked snapshot written with a native 24-hour TTL (Forge deletes it even if nobody reads it again), `rovo:agent` with 4 actions, and `rovo:mcp` exposing the same actions.
- **Teamwork Graph**: team membership through the curated `atlassianUserInTeams` query, falling back to the Atlassian Team field, then to projects.
- **One deterministic engine** in TypeScript, shared by the browser, Rovo and MCP, so the numbers match everywhere. It covers:
  - time-decayed edge weights;
  - handoffs per epic that are safe with parallel work;
  - a bus-factor set and orphan rule;
  - a cognitive-load formula that doesn't reward one giant team;
  - seeded Louvain (graphology);
  - a beam-search optimizer that may pass through infeasible intermediate states, so it can move someone and then repair the damage.
- **UI**: Canvas 2D for the graph, a React/SVG HUD, and one shared clock for every animation (13 of them, with reduced-motion fallbacks). Story Mode is a 90-second guided tour that drives the real UI. Fonts are bundled; nothing loads from a CDN.
- **Video**: rendered frame by frame on the app's virtual clock (perfectly smooth 1080p60). It uses a locally synthesized soundtrack, and every number on screen comes from the engine.

## Runs on Atlassian
Conway is eligible for the Runs on Atlassian program, per Forge's own deployment check. All processing happens in Forge functions and the browser; nothing leaves Atlassian. It reads as the user (`asUser`), writes only the brief you choose to publish, and keeps a compact snapshot in Forge storage that Forge itself deletes after at most 24 hours (native KVS TTL). At 120 people, 15 teams and 2,000 issues, the full analysis runs in under a second.

## Real-world data, scale and everyday use
- **Messy data:** app and automation accounts (`accountType: app`) are excluded, and every signal decays exponentially (45-day time constant), so stale pages and old tickets fade out. A site without enough cross-team signal gets an honest "not enough signal yet" state instead of invented teams.
- **Scale:** on a synthetic 120-person, 15-team, 2,000-issue org, graph assembly takes 30 ms, Louvain 30 ms and a full rebalance 0.6 s. Site reads are paged in small slices that each finish well inside Forge's 25-second resolver limit.
- **Not just for reorg week:** re-run Conway at quarterly planning to catch cross-team coupling and single-editor runbooks creeping up before delivery slows.

## Challenges
Making "AI org design" trustworthy. We kept the LLM out of the maths entirely. We also chose honest metrics, waiting removed measured from history, over speculative cycle-time predictions. And we made a synthetic dataset whose story emerges from the real engine rather than from scripted numbers. Our tests lock behaviours (the naive drag orphans more than 3 runbooks; the plan cuts handoffs by more than 50% with zero orphans), not decimals.

## Accomplishments that we're proud of
- **The two reveals.** The org chart explodes into the real work graph, then Louvain shows the team the work wants. Both are driven by the same engine, so a judge sees the insight instead of reading about it.
- **A guardrail no other tool has.** The bus-factor shockwave catches the move that looks great on handoffs and would quietly orphan the runbooks only one person can run.
- **Rovo without hallucination.** The agent never invents a move or a number. It translates goals into constraints and narrates a plan computed by deterministic code. The Rovo agent, the MCP tools and the UI always agree.
- **Privacy by construction.** It reads as the user, offers one-click anonymisation, never colours a person red, proposes no headcount cuts, and keeps stored snapshots under a native 24-hour TTL.
- **Production polish.** Frame-exact animation on one shared clock, reduced-motion support, keyboard support, dark mode, and an honest "not enough signal yet" state for sparse sites.

## What we learned
- Org design is a graph problem hiding inside Jira and Confluence data: handoffs, blocking links and co-edited runbooks are a far better signal than the reporting tree.
- The most valuable thing an LLM can do here is translate intent. Leaving the maths to a deterministic optimizer made the whole product more trustworthy.
- Forge's limits (25 s resolvers, KVS value sizes) shaped a better design: small read slices, a compact chunked snapshot, and an engine that rebalances a 120-person org in under a second.

## What's next
Snapshots over time ("did last quarter's reorg actually help?"), Compass service ownership as a first-class input, and on-call schedules as a load signal.

## Try it
- **Code:** https://github.com/psraghothamrao8/conway
- **Judge guide:** https://github.com/psraghothamrao8/conway/blob/main/JUDGE_TESTING.md
- **Privacy:** https://github.com/psraghothamrao8/conway/blob/main/PRIVACY.md

## Built with
Atlassian Forge · Custom UI · Rovo agents & actions · Forge MCP server (rovo:mcp) · Teamwork Graph API · Jira REST v3 · Confluence REST v2 · Forge KVS · TypeScript · React 19 · Canvas 2D · d3-force · graphology (Louvain) · Vite
