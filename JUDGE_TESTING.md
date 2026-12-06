# Testing Conway (for judges)

Conway needs no configuration, no API keys and no external services. Everything runs on Atlassian Forge, and it opens on a built-in reference org, so it works even on an empty test site.

## 1. Install (1 minute)

1. Open the installation link: **`<INSTALL_LINK>`**. You must be an admin of the site you install on.
2. Pick your site and approve the scopes. Conway reads Jira and Confluence **as you**. Its only write is the Confluence page you choose to publish.
3. The app installs into **Jira** and **Confluence**. Confluence is used only to publish the Readiness Brief. Without it, Publish falls back to a Markdown + PNG download.

## 2. The 3-minute tour (works on any site, even an empty one)

Open **Jira → Apps → Conway**. Conway loads **Kestrel Pay**, a synthetic 42-person reference org. It always carries a *Synthetic* badge, and it uses exactly the same format and engine as real site data.

| Step | Do this | You should see |
|---|---|---|
| 1 | Press `1` to `4`, or use the lens switcher | **Org Chart** (how you think you work) → **Current Teams** (how work actually flows; coral lines are cross-team friction) → **Natural Teams** (seeded Louvain) → **Diff** |
| 2 | Click any coral line or person | The **Inspect** drawer shows the evidence: real issue keys, handoffs, co-edited runbooks |
| 3 | In **Current Teams**, drag **Ines Duarte** into **Instant Payouts** (or select her, press `Enter`, then choose *Move to…*) | Handoffs drop, but a **bus-factor shockwave** fires: orphaned runbooks jump from 2 to 6, and the Guardrails tab names them |
| 4 | `Ctrl+Z` | Back to the baseline |
| 5 | Click **Simulate with Rovo** (bottom right), keep the pre-filled goal, and run it | The goal becomes numeric constraints. A deterministic beam search returns a 6-move plan and **replays it move by move**: handoffs per epic 4.72 → 1.06, 0 orphaned runbooks, every team under 80% load |
| 6 | Press `A` (Anonymise) | Every name becomes a stable alias, on screen and in the brief |
| 7 | **Publish** → pick a Confluence space → Publish | A **Reorg Readiness Brief** page with a before/after table, the ordered moves, a runbook handover checklist and the snapshot image |
| 8 | **Play 90s Story** (top bar) | A guided tour that drives the real UI. `Esc` stops it |

## 3. Your Site (real data)

Open the dataset menu (top left) → **Your Site**. Conway reads the last 90 days of your Jira issues (changelogs, links, comments) and Confluence pages (versions, comments) as you. The loading card shows each step and the team source it used:

1. **Teamwork Graph** team membership, if the graph scopes were granted;
2. otherwise the Atlassian **Team** field on issues;
3. otherwise **one team per Jira project**.

A meaningful simulation needs at least **6 active people**, **2 teams** and **10 collaboration links** in that window. A fresh test site usually has less. Conway then says so honestly, rather than inventing a result. It offers *Explore Reference Org* or *Inspect raw graph anyway*.

## 4. Rovo agent (bonus: Best Agents)

Your site needs **Rovo** enabled. Open **Rovo chat → Agents → Conway** and try a conversation starter:

- *Cut handoffs under 2 per epic with zero orphaned runbooks and loads below 80%.*
- *What happens if we move Ines Duarte to Instant Payouts?*

The agent calls four Forge actions (`simulate-reorg`, `discover-teams`, `rebalance-org`, `explain-team`). The numbers come from the same deterministic engine, never from the LLM. If you have opened **Your Site** in Conway within the last 24 hours, the agent uses that snapshot. Otherwise it uses Kestrel Pay and says so (`isDemoData: true`).

## 5. MCP server (bonus: Best app with Atlassian MCP)

The same four actions are exposed as MCP tools via `rovo:mcp`.

1. A site or org admin enables them: **admin.atlassian.com → Apps → Sites → your site → Connected apps → Conway** → turn on the tools.
2. Point any MCP client at **`https://mcp.atlassian.com/forge/625815a2-22ca-4905-9b58-798478858c7c`**, complete the OAuth consent, and pick your site.
3. `tools/list` shows the four tools. For example, `rebalance-org` with `{"maxHandoffs":2,"maxCognitiveLoad":80,"maxOrphans":0,"maxMoves":6}` returns the same plan as the UI.

The tools are also available to custom agents in **Rovo Studio**.

## 6. Privacy and data

- Read-only, as the signed-in user. The only write is the brief you publish.
- Nothing leaves Atlassian: all computation runs in Forge functions and your browser, and fonts are bundled. The app is eligible for *Runs on Atlassian*.
- A compact snapshot is kept in Forge storage so the Rovo agent and MCP tools can reuse it. It is written with a native 24-hour TTL, so Forge deletes it even if nobody opens Conway again.
- Conway never colours a person red, never ranks individuals and never proposes headcount cuts.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Conway isn't under Apps | Reload Jira once after installing |
| "Not enough cross-team signal yet" | Expected on a fresh site; use the Reference Org |
| Publish has no spaces listed | Conway also needs to be installed in Confluence; otherwise use the download option |
| No Conway agent in Rovo chat | Rovo isn't enabled on the site |
| MCP client sees no tools | An admin must enable external MCP exposure (step 5.1) |
