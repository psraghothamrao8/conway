/**
 * Assemble a Conway snapshot from raw, read-only site data (Jira + Confluence).
 * Pure function: the Forge resolvers fetch, the browser calls this, the result is
 * exactly the same Snapshot shape the Kestrel Pay generator produces.
 */
import type { Artifact, Epic, Issue, Person, Service, Snapshot, Team } from './types';
import { buildEdges, type Interaction } from './edges';
import { mulberry32, shuffle } from './rng';

export interface RawIssue {
  key: string;
  summary: string;
  project: string;
  isEpic: boolean;
  parentKey: string | null;
  assignee: string | null;
  statusCategory: 'new' | 'indeterminate' | 'done' | string;
  created: string;
  updated: string;
  /** Keys of issues that block this one ("is blocked by"). */
  blockedBy: string[];
  commenters: { author: string; at: string }[];
  /** Atlassian Team field (backed by Teams / Teamwork Graph), if the site uses it. */
  team?: { id: string; name: string } | null;
}

export interface RawChangelog {
  key: string;
  assignees: { to: string | null; at: string }[];
  statuses: { at: string }[];
}

export interface RawPage {
  id: string;
  title: string;
  spaceId: string;
  spaceName?: string;
  authorId: string;
  createdAt: string;
  versions: { authorId: string; at: string }[];
  commenters: { authorId: string; at: string }[];
}

export interface RawSite {
  siteName: string;
  fetchedAt: string;
  windowDays: number;
  users: Record<string, string>;
  issues: RawIssue[];
  changelogs: Record<string, RawChangelog>;
  pages: RawPage[];
  /** accountId → Atlassian Teams from the Teamwork Graph, when readable. */
  twgTeams?: Record<string, { id: string; name: string }[]>;
}

export interface AssembleResult {
  snapshot: Snapshot;
  sparse: boolean;
  reason?: string;
  teamSource: Team['source'];
}

const HUES = ['#2563EB', '#0D9488', '#4F46E5', '#B45309', '#BE123C', '#475569'];
const RUNBOOK = /runbook|playbook|on-?call|incident|rollback|failover|recovery|outage|postmortem|post-mortem/i;
const ADR = /\badr\b|decision|architecture/i;

function daysBetween(a: string, b: string): number {
  return Math.max(0, (Date.parse(b) - Date.parse(a)) / 86400000);
}

export function assembleSnapshot(raw: RawSite): AssembleResult {
  const now = raw.fetchedAt;
  const inters: Interaction[] = [];
  const activity = new Map<string, number>();
  const bump = (id: string | null | undefined, n = 1) => {
    if (id) activity.set(id, (activity.get(id) ?? 0) + n);
  };

  // ---- assignee sequences
  const seqOf = (iss: RawIssue): string[] => {
    const cl = raw.changelogs[iss.key];
    const seq: string[] = [];
    if (cl) for (const a of cl.assignees) if (a.to && seq[seq.length - 1] !== a.to) seq.push(a.to);
    if (iss.assignee && seq[seq.length - 1] !== iss.assignee) seq.push(iss.assignee);
    return seq;
  };
  const issueSeq = new Map(raw.issues.map((i) => [i.key, seqOf(i)]));
  for (const i of raw.issues) {
    for (const p of issueSeq.get(i.key)!) bump(p, 2);
    for (const c of i.commenters) bump(c.author);
  }
  for (const pg of raw.pages) {
    for (const v of pg.versions) bump(v.authorId);
    for (const c of pg.commenters) bump(c.authorId, 0.5);
  }

  // People: the most active humans, capped for readability.
  const people = [...activity.entries()]
    .filter(([id, n]) => n >= 3 && raw.users[id])
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, 120)
    .map(([id]) => id)
    .sort();
  const inSet = new Set(people);

  // ---- teams: Teamwork Graph membership → Atlassian Team field → project = team
  const teamVotes = new Map<string, Map<string, { name: string; n: number }>>();
  let teamSource: Team['source'] = 'project';
  const twgCovered = people.filter((p) => raw.twgTeams?.[p]?.length).length;
  const useTwg = twgCovered >= Math.max(4, people.length * 0.5);
  const hasTeamField = !useTwg && raw.issues.filter((i) => i.team).length >= Math.max(5, raw.issues.length * 0.2);
  if (useTwg) teamSource = 'teamwork-graph';
  else if (hasTeamField) teamSource = 'teams-api';
  for (const i of raw.issues) {
    const tid = hasTeamField ? (i.team ? `team:${i.team.id}` : null) : `proj:${i.project}`;
    const tname = hasTeamField ? i.team?.name : i.project;
    if (!tid || !tname) continue;
    for (const p of issueSeq.get(i.key)!) {
      if (!inSet.has(p)) continue;
      if (!teamVotes.has(p)) teamVotes.set(p, new Map());
      const v = teamVotes.get(p)!.get(tid) ?? { name: tname, n: 0 };
      v.n++;
      teamVotes.get(p)!.set(tid, v);
    }
  }
  const teamOf = new Map<string, { id: string; name: string }>();
  if (useTwg) {
    // a person in several teams counts toward the team where their issue work lands most; ties → team size
    const size = new Map<string, number>();
    for (const p of people) for (const t of raw.twgTeams?.[p] ?? []) size.set(t.id, (size.get(t.id) ?? 0) + 1);
    for (const p of people) {
      const opts = (raw.twgTeams?.[p] ?? []).slice().sort((a, b) => (size.get(b.id) ?? 0) - (size.get(a.id) ?? 0) || (a.id < b.id ? -1 : 1));
      if (opts.length) teamOf.set(p, { id: `twg:${opts[0].id}`, name: opts[0].name });
    }
  }
  for (const p of people) {
    if (teamOf.has(p)) continue;
    const votes = [...(teamVotes.get(p)?.entries() ?? [])].sort((a, b) => b[1].n - a[1].n || (a[0] < b[0] ? -1 : 1));
    if (votes.length) teamOf.set(p, { id: votes[0][0], name: votes[0][1].name });
  }
  // keep teams with ≥ 2 people; everyone else joins "Unaffiliated"
  const counts = new Map<string, number>();
  for (const t of teamOf.values()) counts.set(t.id, (counts.get(t.id) ?? 0) + 1);
  for (const p of people) {
    const t = teamOf.get(p);
    if (!t || (counts.get(t.id) ?? 0) < 2) teamOf.set(p, { id: 'unaffiliated', name: 'Unaffiliated' });
  }
  const teamIds = [...new Set([...teamOf.values()].map((t) => t.id))].sort();
  const teams: Team[] = teamIds.map((id, i) => ({
    id,
    name: [...teamOf.values()].find((t) => t.id === id)!.name,
    color: HUES[i % HUES.length],
    source: id === 'unaffiliated' ? 'manual' : teamSource,
  }));

  const rng = mulberry32(202612);
  const aliasOrder = shuffle(rng, people.slice());
  const alias = new Map(aliasOrder.map((id, i) => [id, `ENG-${String(i + 1).padStart(3, '0')}`]));
  const persons: Person[] = people.map((id) => ({ id, name: raw.users[id], title: 'Contributor', managerId: null, teamId: teamOf.get(id)!.id, alias: alias.get(id)! }));

  // ---- issues & epics
  const epicKeys = new Set(raw.issues.filter((i) => i.isEpic).map((i) => i.key));
  const childCount = new Map<string, number>();
  for (const i of raw.issues) if (i.parentKey && epicKeys.has(i.parentKey)) childCount.set(i.parentKey, (childCount.get(i.parentKey) ?? 0) + 1);
  const epics: Epic[] = raw.issues
    .filter((i) => i.isEpic && (childCount.get(i.key) ?? 0) >= 3)
    .map((i) => ({ key: i.key, title: i.summary, domain: i.project }));
  const epicSet = new Set(epics.map((e) => e.key));
  const issues: Issue[] = [];
  const issueByKey = new Map(raw.issues.map((i) => [i.key, i]));
  for (const i of raw.issues) {
    if (i.isEpic) continue;
    const seq = issueSeq.get(i.key)!.filter((p) => inSet.has(p));
    if (!seq.length) continue;
    issues.push({
      key: i.key,
      title: i.summary,
      epicKey: i.parentKey && epicSet.has(i.parentKey) ? i.parentKey : null,
      domain: i.project,
      assignees: seq,
      blockedBy: i.blockedBy.filter((k) => issueByKey.has(k)),
      active: i.statusCategory !== 'done',
    });
    const age = daysBetween(i.updated, now);
    for (let k = 1; k < seq.length; k++) inters.push({ a: seq[k - 1], b: seq[k], type: 'handoff', ageDays: age, ref: i.key });
    const fin = seq[seq.length - 1];
    for (const c of i.commenters) if (inSet.has(c.author) && c.author !== fin) inters.push({ a: c.author, b: fin, type: 'comment', ageDays: daysBetween(c.at, now), ref: i.key });
    for (const b of i.blockedBy) {
      const other = issueByKey.get(b);
      const os = other ? issueSeq.get(other.key)!.filter((p) => inSet.has(p)) : [];
      const ofin = os[os.length - 1];
      if (ofin && ofin !== fin) inters.push({ a: fin, b: ofin, type: 'link', ageDays: age, ref: i.key });
    }
  }

  // ---- wait after cross-team handoff (P90-trimmed mean, hours)
  const waits: number[] = [];
  for (const i of raw.issues) {
    const cl = raw.changelogs[i.key];
    if (!cl) continue;
    for (let k = 1; k < cl.assignees.length; k++) {
      const a = cl.assignees[k - 1].to;
      const b = cl.assignees[k].to;
      if (!a || !b || !teamOf.has(a) || !teamOf.has(b) || teamOf.get(a)!.id === teamOf.get(b)!.id) continue;
      const at = Date.parse(cl.assignees[k].at);
      const next = cl.statuses.map((s) => Date.parse(s.at)).filter((t) => t > at).sort((x, y) => x - y)[0];
      if (next) waits.push((next - at) / 3600000);
    }
  }
  waits.sort((a, b) => a - b);
  const trimmed = waits.slice(0, Math.max(1, Math.floor(waits.length * 0.9)));
  const waitHours = waits.length ? trimmed.reduce((s, x) => s + x, 0) / trimmed.length : 24;

  // ---- Confluence: spaces become "services", pages become artifacts
  const pagesBySpace = new Map<string, RawPage[]>();
  for (const pg of raw.pages) pagesBySpace.set(pg.spaceId, [...(pagesBySpace.get(pg.spaceId) ?? []), pg]);
  const services: Service[] = [];
  const artifacts: Artifact[] = [];
  for (const [spaceId, pages] of [...pagesBySpace.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    if (pages.length < 2) continue;
    const authorship = new Map<string, number>();
    const arts: Artifact[] = [];
    for (const pg of pages) {
      const w = new Map<string, number>();
      for (const v of pg.versions) if (inSet.has(v.authorId)) w.set(v.authorId, (w.get(v.authorId) ?? 0) + Math.exp(-daysBetween(v.at, now) / 45) + 0.25);
      if (!w.size && inSet.has(pg.authorId)) w.set(pg.authorId, 1);
      if (!w.size) continue;
      for (const [p, x] of w) authorship.set(teamOf.get(p)!.id, (authorship.get(teamOf.get(p)!.id) ?? 0) + x);
      const authors = [...w.entries()].sort((a, b) => b[1] - a[1]).map(([p, x]) => [p, Math.round(x * 100) / 100] as [string, number]);
      arts.push({ id: `pg-${pg.id}`, title: pg.title, kind: RUNBOOK.test(pg.title) ? 'runbook' : ADR.test(pg.title) ? 'adr' : 'spec', serviceId: `space-${spaceId}`, authors });
      for (let a = 0; a < authors.length; a++)
        for (let b = a + 1; b < authors.length; b++) inters.push({ a: authors[a][0], b: authors[b][0], type: 'coedit', ageDays: daysBetween(pg.createdAt, now), ref: `pg-${pg.id}`, scale: Math.min(authors[a][1], authors[b][1]) });
      const lead = authors[0][0];
      for (const c of pg.commenters) if (inSet.has(c.authorId) && c.authorId !== lead) inters.push({ a: c.authorId, b: lead, type: 'pagecomment', ageDays: daysBetween(c.at, now), ref: `pg-${pg.id}` });
    }
    if (arts.length < 2) continue;
    const owner = [...authorship.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? teams[0]?.id;
    services.push({ id: `space-${spaceId}`, name: pages[0].spaceName ?? `Space ${spaceId}`, teamId: owner, domain: `space-${spaceId}` });
    artifacts.push(...arts);
  }

  const edges = buildEdges(inters.filter((x) => inSet.has(x.a) && inSet.has(x.b)));
  // Keep the stored snapshot compact: titles are only shown for issues cited as evidence.
  const cited = new Set(edges.flatMap((e) => e.evidence));
  for (const iss of issues) if (!cited.has(iss.key)) iss.title = '';
  const snapshot: Snapshot = {
    version: 1,
    source: 'site',
    org: { name: raw.siteName, tagline: `Live · ${raw.windowDays}-day window`, site: raw.siteName },
    ingestedAt: now,
    expiresAt: new Date(Date.parse(now) + 24 * 3600000).toISOString(),
    teams,
    people: persons,
    services,
    artifacts,
    epics,
    issues,
    edges,
    stats: { waitHours: Math.round(waitHours * 100) / 100, windowDays: raw.windowDays, issueCount: raw.issues.length, pageCount: raw.pages.length, epicCount: epics.length },
  };
  const realTeams = teams.filter((t) => t.id !== 'unaffiliated').length;
  let reason: string | undefined;
  if (persons.length < 6) reason = `Your site has ${persons.length} active people in the last ${raw.windowDays} days.`;
  else if (realTeams < 2) reason = `Conway found ${realTeams} team${realTeams === 1 ? '' : 's'} (by ${useTwg ? 'Teamwork Graph' : hasTeamField ? 'Team field' : 'project'}).`;
  else if (edges.length < 10) reason = `Only ${edges.length} collaboration links in ${raw.issues.length} issues.`;
  return { snapshot, sparse: !!reason, reason: reason ? `${reason} That isn't enough cross-team signal for a reliable simulation yet.` : undefined, teamSource };
}
