# Conway

**Simulate your org before you ship a reorg.** A flight simulator for org design, built natively on Atlassian Forge for Jira, Confluence, Rovo and the Teamwork Graph.

Conway reads 90 days of real collaboration (who hands work to whom, which issues block which, who co-edits which runbooks). It shows how your teams *actually* work, finds the teams the work *wants*, and lets you test moves before you announce them. It catches the move that would orphan the runbooks only one person can run, and hands you a deterministic plan that fixes the handoffs without breaking anything.

![Conway](docs/poster.png)

**Judges:** start with [JUDGE_TESTING.md](JUDGE_TESTING.md) (install, a 3-minute tour, Rovo and MCP). Privacy: [PRIVACY.md](PRIVACY.md).

## What's in the box

| Piece | Where | What it does |
|---|---|---|
| Conway engine | `src/engine/` | Pure, deterministic TypeScript, shared by the UI, Rovo and MCP: time-decayed collaboration graph, handoffs per epic, coupling, bus factor and orphaned runbooks, cognitive load, seeded Louvain, beam-search optimizer, Readiness Brief builder |
| Reference org | `src/engine/kestrel.ts` | **Kestrel Pay** (synthetic, always badged): 42 engineers, 6 teams, 18 epics, 135 runbooks/ADRs/specs. Same format as real ingestion |
| Site ingestion | `src/engine/ingest.ts`, `static/conway-ui/src/lib/ingest.ts`, `src/backend/atlassian.ts` | Reads Jira (cursor-based `/search/jql`, changelogs, links, comments) and Confluence (v2 pages, versions, comments) as the user, plus Teamwork Graph team membership; falls back to the Atlassian Team field, then project = team |
| Custom UI | `static/conway-ui/` | Canvas 2D + React HUD: 4 lenses, cockpit dials, drawer, Rovo panel, publish, Story Mode, keyboard support, dark mode, reduced motion |
| Rovo agent + actions | `manifest.yml`, `src/backend/actions.ts`, `prompts/agent-prompt.txt` | `simulate-reorg`, `discover-teams`, `rebalance-org`, `explain-team`. Rovo translates goals into constraints; the engine computes |
| Forge MCP server | `manifest.yml` (`rovo:mcp`) | The same four actions as tools for external AI clients |
| Readiness Brief | `src/engine/report.ts`, `src/backend/atlassian.ts` | Confluence v2 page in storage format + v1 PNG attachment, or a Markdown + PNG download |
| Demo video pipeline | `scripts/video/` | Frame-exact 1080p60 render of Story Mode + cards, synthesized soundtrack |

## The numbers (from the engine, never hard-coded)

Kestrel Pay, story prompt *"Cut handoffs under 2 per epic, keep every team below 80% load, and leave zero orphaned runbooks. Six moves max."*

| Metric | Before | Naive move (Ines → Instant Payouts) | Rovo 6-move plan |
|---|---|---|---|
| Handoffs per epic | 4.72 | 3.44 | **1.06** (−78%) |
| Coupling | 0.42 | 0.37 | **0.25** |
| Orphaned runbooks | 2 | **6** (bus-factor shockwave) | **0** |
| Peak cognitive load | 85% | 75% | **74%** |

The plan: move Ines Duarte, Priya Raman, Amara Nwosu and Kenji Watanabe to Instant Payouts. Pair-move Payout Rails with its owner. Hand over the Event Bus runbooks from Ines to Tomás Silva. The unit tests lock these *behaviours* (not decimals): the naive drag orphans more than 3 runbooks; the plan cuts handoffs by more than 50% with 0 orphans and every team under 80%.

## Run it locally (no Atlassian site needed)

```
npm install
npm --prefix static/conway-ui install
npm test                      # engine + ingestion tests
npm run ui:dev                # http://localhost:5173 (standalone mode, Reference Org)
```

Outside Atlassian, the UI runs the identical engine in the browser. Keys: `1`–`4` lenses, `A` anonymise, `P` play story, `Ctrl+Z` undo, `Tab` cycles people on the canvas, `Enter` opens "Move to…", `Esc` exits Story Mode.

## Deploy to your Atlassian site (you need to run these)

These steps need your Atlassian account and API token, so run them yourself:

1. **Node ≥ 24.22** is needed by Forge CLI 15/16 (this machine has 24.18). Either upgrade Node, or use the CLI 14.2 already in `devDependencies` (`npx forge …`; it supports `rovo:mcp`).
2. `npx forge login`: paste your Atlassian email and an [API token](https://id.atlassian.com/manage-profile/security/api-tokens).
3. `npx forge register`: this replaces the placeholder `app.id` in `manifest.yml`.
4. `npm run ui:build`, then `npx forge lint`, then `npx forge deploy`.
5. `npx forge install --product jira` and pick your site. Then `npx forge install --product confluence --site <same site>` so the brief can be written.
6. In Jira: **Apps → Conway**. Rovo: open Rovo chat, pick the **Conway** agent.
7. MCP (optional): an org admin enables external MCP access for the app in Atlassian Administration. The server URL is `https://mcp.atlassian.com/forge/<app-uuid>`.
8. Teamwork Graph (optional): an org admin grants the `read:graph:team:atlassian` / `read:graph:user:atlassian` scopes. Without them, Conway falls back to the Atlassian Team field, then projects.

### Day-1 checks after the first deploy

- [ ] "Your Site" loads; the loading card shows which team source was used (Teamwork Graph, Team field, or projects).
- [ ] Publish writes a page **and** the snapshot image renders inside it (storage format + v1 attachment).
- [ ] The Rovo agent answers the conversation starters. If Rovo actions don't receive your `accountId`, they fall back to Kestrel Pay and say `isDemoData: true` (Gemini's guardrail #3).
- [ ] An MCP client lists the four tools.
- [ ] `content.styles: unsafe-inline` can probably be removed (React sets styles through the CSSOM); try removing it, then lint and reload.

## Live verification (6 Dec 2026, `conway-sim.atlassian.net`, Forge development environment)

| Check | Result |
|---|---|
| Jira global page | Loads inside Jira; responsive down to ~1046×529 (sidebar open, short laptop screens) |
| "Your Site" ingestion | Real Jira `/search/jql`, changelogs, Confluence v2 pages and activity, as the user; Teamwork Graph → Team field → project fallback; honest sparse state on an empty site |
| Readiness Brief | v2 storage-format page created; v1 PNG attachment renders through `ac:image` |
| `engine:rebalance` in Forge | Same 6-move plan as the browser; 1,989 states in ~1.1 s on the Forge runtime |
| `forge lint` / deploy | No issues; version eligible for the **Runs on Atlassian** program |
| Scale (local stress test) | 120 people, 15 teams, 2,000 issues: assemble 30 ms, Louvain 30 ms, rebalance 0.6 s; compact KVS snapshot 298 KB (2 chunks) |
| Rovo agent / MCP | Pending: Rovo must be activated on the site (Teamwork Collection trial) before the agent appears in Rovo chat |
| Deploys (6 Dec, evening) | development **v2.2.0** (Jira + Confluence installs on conway-sim up to date); production **v2.0.0**, ready for the sharing link. Both lint-clean and eligible for Runs on Atlassian |
| Snapshot privacy | Unit-tested: every snapshot key is written with a native KVS TTL (≤ 24 h), so Forge deletes it unread; an expired snapshot found on read is deleted too; re-saves clean up leftover chunks; `engine:rebalance` refuses to answer a *site* question from the reference org |

### Redeploying and sharing with judges

Put your Atlassian email and an [API token](https://id.atlassian.com/manage-profile/security/api-tokens) in `.env` (template: `.env.example`; git-ignored). Never put your password there. The scripts load `.env` into their own process only:

```
powershell -ExecutionPolicy Bypass -File scripts/redeploy.ps1                          # build, lint, deploy to development
powershell -ExecutionPolicy Bypass -File scripts/redeploy.ps1 -Upgrade                 # …and upgrade both installs after scope changes
powershell -ExecutionPolicy Bypass -File scripts/redeploy.ps1 -Environment production  # the build judges install
```

**Installation link (required by the Codegeist rules):** sharing has been on since 6 Dec 2026 (*Sharing with anyone*, Jira + Confluence; support via this repo's Issues, privacy via `PRIVACY.md`). The link covers the latest production deploy. To change it, go to [developer console](https://developer.atlassian.com/console/myapps/) → Conway → **Distribution** → Edit → **Sharing** (not "within organization", so judges outside your org can install). Fill in the app details, pick **Jira and Confluence**, save, and copy the link into `JUDGE_TESTING.md`.

### Judging readiness (judging runs 5 Jan – 3 Feb 2027)

| Item | Status |
|---|---|
| What judges install | The **production** environment, through the sharing link (*Sharing with anyone*, Jira + Confluence). Make the final production deploy **before** copying the link into Devpost, then leave production alone until judging ends. |
| Clock safety | Kestrel Pay is generated from a fixed date (`2026-12-06T09:00Z`), so its numbers are identical on every day of judging. Site ingestion uses the real clock and a 90-day window. |
| Data retention | Site snapshots carry a native KVS TTL (≤ 24 h), so nothing piles up during judging. |
| Judges' own sites | The Rovo agent needs Rovo on the judge's site. MCP needs an admin to enable the tools (see `JUDGE_TESTING.md`). Everything else works on an empty site. |
| `conway-sim` trials | Teamwork Collection Standard trial (with Rovo) started on 6 Dec 2026; it lasts 14 days and **auto-renews unless cancelled**. Record the Rovo parts of the video before about 20 Dec. Service Collection Standard has its next bill date on 6 Jan 2027. Neither affects judges, who use their own sites. |
| Deploys after 5 Jan | May be blocked without `app.rovo` (below). Existing installs keep working. |

### Before 5 Jan 2027: `app.rovo` metadata

The Forge docs say that from 5 Jan 2027, apps with `rovo:mcp` must define `app.rovo`, or *future* deployments may be blocked (existing installs keep working). As of 6 Dec 2026, neither the stable nor the `next` `@forge/manifest` schema (13.9.1 / 13.10.0-next.4) accepts it, so adding it now would fail validation. When the CLI supports it, add this under `app:` (the description is 88 of 100 characters; the keywords are 38 of 50):

```yaml
  rovo:
    tag: conway
    description: Simulate reorgs and team moves on real Jira and Confluence work before you announce them
    keywords: [reorg, team-topology, org-design, bus-factor]
```

## Design decisions (from the Claude × Gemini design review)

- **Deterministic maths, not LLM advice.** Seeded Louvain (seed 202612, resolution 1.05) and a beam search (K = 8). Rovo only translates goals and narrates.
- **Honest metrics.** "Estimated waiting removed" uses the 90-day P90-trimmed mean wait after cross-team handoffs. There is no cycle-time prediction.
- **Never a surveillance tool.** No person is ever coloured red, Anonymise is one click (aliases on screen and in the brief), managers stay put, and there are no headcount cuts.
- **Fonts bundled, no CDN, nothing leaves Atlassian.**

## Demo video

The voiced cut (about 3:15, 1080p60) is produced entirely from this repo:

```
<venv>/python video/vo/tts.py     # Kokoro neural TTS (Apache-2.0, offline) voices video/vo/script.json → video/vo/out/*.wav
<venv>/python video/vo/qa.py      # Whisper transcribes every clip and diffs it against the script (catches mispronunciations)
npm run ui:build
npx tsx scripts/video/render.ts   # frame-exact render: Story Mode re-timed to the voice, camera rig, cold open, live proof shots
npx tsx scripts/video/audio.ts    # original synthesized music + SFX, synced to the render's events
npx tsx scripts/video/mix.ts      # voice on its beats, music ducked under it, -14 LUFS → video/out/conway-final.mp4 + conway.srt
npx tsx scripts/video/gallery.ts  # Devpost gallery stills → docs/gallery/
```

How it works:
- **Voice-driven timing.** The renderer passes each narration clip's length into Story Mode (`window.__vo`). Every beat holds until its line has finished, so picture and voice never drift. The product itself ignores this.
- **Camera.** A CSS transform on the app root, rendered at 2× device pixels and downsampled to 1080p, gives sub-pixel, perfectly sharp punch-ins and pans per beat.
- **Live proof.** `video/proof/` holds real screenshots of Conway inside Jira and the brief it published to Confluence on `conway-sim.atlassian.net`.

`<venv>` is a Python 3.12 venv with `kokoro`, `soundfile` and `faster-whisper`.
