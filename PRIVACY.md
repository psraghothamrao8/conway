# Conway: privacy policy

*Last updated: 6 December 2026*

Conway is an Atlassian Forge app for Jira and Confluence that simulates team changes before they are announced. This policy explains what data Conway handles and what happens to it.

## Where Conway runs

Conway runs entirely on Atlassian's Forge platform (it is eligible for the *Runs on Atlassian* program). Its code runs in Forge functions and in your browser inside Jira. **Conway sends no data to any server outside Atlassian:** no external APIs, analytics, trackers, cookies or third-party fonts.

## What Conway reads

Only when you open Conway and choose **Your Site**, Conway reads the following, **as you** and only within your existing Jira and Confluence permissions:

- **Jira:** issues from the last 90 days. This covers keys, titles, epics, assignees, assignee history, issue links and comment authors.
- **Confluence:** pages updated in the last 90 days. This covers titles, spaces, version authors and comment authors.
- **Teams:** team membership from the Atlassian Teamwork Graph, or the Atlassian Team field, when available.

From this, Conway builds a collaboration model: people (Atlassian account ID, display name and team), teams, and weighted links between people.

## What Conway stores, and for how long

- **One compact snapshot per user** is kept in Forge storage (Atlassian-hosted key-value storage), keyed by your Atlassian account ID. It lets the Conway Rovo agent and MCP tools answer questions about your site.
- **Every snapshot is written with a 24-hour time-to-live.** Forge deletes it automatically, even if you never open Conway again. Conway also deletes an expired snapshot if it finds one.
- Opening **Your Site** again replaces your snapshot and restarts the 24 hours.
- Conway does not copy data to any system of its own.

## What Conway writes

Conway writes to your site only when you choose **Publish**. It then creates a *Reorg Readiness Brief* page, with a snapshot image, in a Confluence space you pick. That page is ordinary Confluence content: you own it, and you can edit or delete it like any other page. With **Anonymise** on, the brief shows stable aliases instead of names.

## The Rovo agent and MCP tools

The Conway Rovo agent and the MCP tools call Conway's own deterministic engine. They use your snapshot, or the synthetic reference org if you have none. Rovo's language model is provided and governed by Atlassian under its Rovo terms; Conway does not send your data to any other AI service. MCP tools are available to external clients only if a site or organisation admin turns them on, and every call is authorised through Atlassian.

## What Conway never does

- Rate, rank or monitor individuals, or colour any person as a problem.
- Propose headcount cuts.
- Sell, share or use your data for any purpose other than the simulation you asked for.

## Synthetic data

The built-in *Kestrel Pay* reference org is entirely synthetic. Any resemblance to real people is coincidental.

## Contact

Questions or requests: open an issue at **https://github.com/psraghothamrao8/conway/issues**.
