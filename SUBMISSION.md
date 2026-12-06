# Codegeist 2026 submission sheet

**Status: SUBMITTED on 7 Dec 2026.**
- Devpost: https://devpost.com/software/conway-simulate-your-org-before-you-ship-a-reorg
- Video: https://youtu.be/GdWGZPCwQS0
- Category: Apps for Software Teams; bonus: Best apps with Teamwork Graph integration.
- The entry stays editable until 22 Dec 2026, 12:00 PT.

Everything below is ready. Only the steps marked **YOU** need your own click (agreeing to rules or terms, which I'm not allowed to do for you).

## 0. Join the hackathon (YOU, 30 seconds)
On codegeist2026.devpost.com → **Join hackathon**. The dropdowns are pre-filled in the open tab. Tick *Working solo*, the two agreement boxes, then **Register**.

## 1. Project basics
- **Project name:** Conway
- **Elevator pitch (≤ 200 chars):** A flight simulator for org design on Jira, Confluence & the Teamwork Graph. Test team moves, catch bus-factor risks and ship a reorg plan Rovo can't hallucinate.
- **Built with:** atlassian-forge, jira, confluence, rovo, teamwork-graph, mcp, typescript, react, canvas, graphology, d3, vite, forge-kvs
- **Try it out links:**
  - https://github.com/psraghothamrao8/conway
  - https://github.com/psraghothamrao8/conway/blob/main/JUDGE_TESTING.md
- **Video demo link:** the YouTube URL (see `video/youtube.md`)
- **Image gallery:** `docs/gallery/*.png` (3:2), plus `docs/poster.png`
- **About the project:** paste `DEVPOST.md` (Markdown is supported)

## 2. Hackathon questions
- **Category:** Apps for Software Teams
- **Bonus prizes:** Best Agents (Rovo), Best app with Atlassian MCP, Best apps with Teamwork Graph integration
- **Installation link:** Developer console → Conway → Distribution → copy icon next to *Installation link* (production, *Sharing with anyone*, Jira + Confluence)
- **Testing instructions:** "Install with the link above (site admin; Jira + Confluence). Open Jira → Apps → Conway. It works on an empty site: it opens on the synthetic Kestrel Pay org. Press **Play 90s Story**, or follow the 3-minute tour in https://github.com/psraghothamrao8/conway/blob/main/JUDGE_TESTING.md. Rovo agent: Rovo chat → Agents → Conway (needs Rovo on the site). MCP: an admin enables the tools in admin.atlassian.com → Apps → Sites → Connected apps → Conway; endpoint https://mcp.atlassian.com/forge/625815a2-22ca-4905-9b58-798478858c7c. No API keys or configuration needed."
- **How it meets the main technology requirement:** "Conway is a Forge app (manifest with `jira:globalPage` Custom UI, Forge resolvers and functions, Forge KVS, `rovo:agent` with 4 `action`s, and `rovo:mcp`). It integrates with Jira (REST v3 search/jql, changelogs, links, comments), Confluence (v2 pages and versions, plus page and attachment writes for the brief), Rovo (agent + actions) and the Teamwork Graph (team membership). It's eligible for Runs on Atlassian: all compute is in Forge or the browser, and no data leaves Atlassian."
- **Bonus write-up: Rovo agent:** "The Conway agent (`rovo:agent`) exposes four actions: simulate-reorg, discover-teams, rebalance-org and explain-team. Rovo translates a goal like 'cut handoffs under 2 per epic, keep every team below 80% load, zero orphaned runbooks' into numeric constraints. Our deterministic engine (seeded Louvain + beam search) computes the plan, and the agent narrates only numbers returned by the actions, so it can't hallucinate moves. It flags synthetic data (`isDemoData`) honestly."
- **Bonus write-up: MCP:** "The same four actions are exposed as MCP tools through `rovo:mcp` (https://mcp.atlassian.com/forge/625815a2-22ca-4905-9b58-798478858c7c). Any external agent can ask Conway before it reorganises anything, and gets the identical plan the UI and Rovo show: same inputs, same output."
- **Bonus write-up: Teamwork Graph:** "Team membership comes from the Teamwork Graph (`atlassianUserInTeams`, scopes `read:graph:team:atlassian` / `read:graph:user:atlassian`). It falls back to the Atlassian Team field, then to Jira projects, and the loading card shows which source was used. Teams are the core input: Conway compares the teams you have with the teams the work forms."

## 3. Submit (YOU)
Devpost shows a final "I agree" before **Submit project**. Drafts can be edited until 22 Dec 2026, 12:00 PT (23 Dec, 01:30 IST).
