/**
 * Kestrel Pay: the synthetic Reference Org (always badged SYNTHETIC in the UI).
 *
 * The generator emits exactly the same snapshot format that site ingestion produces,
 * so every number on screen comes from the real engine. Nothing is hard-coded:
 * the data is shaped so that the engine *behaves* as the story needs
 * (Ines drag orphans runbooks; a rebalance halves handoffs with zero orphans).
 */
import type { Artifact, Domain, Epic, Issue, Person, Service, Snapshot, Team } from './types';
import { buildEdges, type Interaction } from './edges';
import { chance, mulberry32, pick, randInt, shuffle, type Rng } from './rng';

const SEED = 202612;

const TEAMS: Team[] = [
  { id: 'checkout', name: 'Checkout & API', color: '#2563EB', domain: 'checkout', source: 'synthetic' },
  { id: 'ledger', name: 'Ledger Core', color: '#4F46E5', domain: 'ledger', source: 'synthetic' },
  { id: 'risk', name: 'Risk & Fraud', color: '#BE123C', domain: 'risk', source: 'synthetic' },
  { id: 'merchant', name: 'Merchant Portal', color: '#B45309', domain: 'merchant', source: 'synthetic' },
  { id: 'platform', name: 'Platform & Data', color: '#475569', domain: 'platform', source: 'synthetic' },
  { id: 'payouts', name: 'Instant Payouts', color: '#0D9488', domain: 'payouts', source: 'synthetic' },
];

type Tag = 'core' | 'edge' | 'glue';
interface PSpec {
  id: string;
  name: string;
  title: string;
  team: string;
  mgr?: boolean;
  tag?: Tag;
}

const E = 'Engineer';
const SE = 'Senior Engineer';
const EM = 'Engineering Manager';

const PEOPLE: PSpec[] = [
  // Checkout & API (8)
  { id: 'leo', name: 'Leo Martins', title: EM, team: 'checkout', mgr: true },
  { id: 'amara', name: 'Amara Nwosu', title: SE, team: 'checkout', tag: 'core' },
  { id: 'daniel', name: 'Daniel Kim', title: E, team: 'checkout', tag: 'edge' },
  { id: 'sofia', name: 'Sofia Rossi', title: SE, team: 'checkout' },
  { id: 'arjun', name: 'Arjun Mehta', title: E, team: 'checkout' },
  { id: 'hannah', name: 'Hannah Weber', title: E, team: 'checkout' },
  { id: 'mateo', name: 'Mateo García', title: E, team: 'checkout' },
  { id: 'yuki', name: 'Yuki Tanaka', title: E, team: 'checkout' },
  // Ledger Core (8)
  { id: 'grace', name: 'Grace Liu', title: EM, team: 'ledger', mgr: true },
  { id: 'priya', name: 'Priya Raman', title: SE, team: 'ledger', tag: 'core' },
  { id: 'ben', name: 'Ben Carter', title: E, team: 'ledger', tag: 'edge' },
  { id: 'piotr', name: 'Piotr Nowak', title: SE, team: 'ledger' },
  { id: 'fatima', name: 'Fatima Zahra', title: E, team: 'ledger' },
  { id: 'elena', name: 'Elena Petrova', title: E, team: 'ledger' },
  { id: 'kwame', name: 'Kwame Mensah', title: E, team: 'ledger' },
  { id: 'lucas', name: 'Lucas Ferreira', title: E, team: 'ledger' },
  // Risk & Fraud (7)
  { id: 'noah', name: 'Noah Fischer', title: EM, team: 'risk', mgr: true },
  { id: 'kenji', name: 'Kenji Watanabe', title: SE, team: 'risk', tag: 'core' },
  { id: 'aisha', name: 'Aisha Bello', title: E, team: 'risk', tag: 'edge' },
  { id: 'ravi', name: 'Ravi Shankar', title: SE, team: 'risk' },
  { id: 'clara', name: 'Clara Jensen', title: E, team: 'risk' },
  { id: 'omar', name: 'Omar Haddad', title: E, team: 'risk' },
  { id: 'mei', name: 'Mei Chen', title: E, team: 'risk' },
  // Merchant Portal (8)
  { id: 'olivia', name: 'Olivia Brooks', title: EM, team: 'merchant', mgr: true },
  { id: 'diego', name: 'Diego Alvarez', title: SE, team: 'merchant' },
  { id: 'nadia', name: 'Nadia Rahman', title: E, team: 'merchant' },
  { id: 'sam', name: 'Sam Okoye', title: E, team: 'merchant' },
  { id: 'isabel', name: 'Isabel Moreau', title: SE, team: 'merchant' },
  { id: 'victor', name: 'Victor Lindqvist', title: E, team: 'merchant' },
  { id: 'zara', name: 'Zara Ahmed', title: E, team: 'merchant' },
  { id: 'jonas', name: 'Jonas Becker', title: E, team: 'merchant' },
  // Platform & Data (8)
  { id: 'marcus', name: 'Marcus Reid', title: EM, team: 'platform', mgr: true },
  { id: 'ines', name: 'Ines Duarte', title: 'Staff Engineer', team: 'platform', tag: 'glue' },
  { id: 'tomas', name: 'Tomás Silva', title: SE, team: 'platform', tag: 'edge' },
  { id: 'anika', name: 'Anika Sharma', title: SE, team: 'platform' },
  { id: 'pavel', name: 'Pavel Novak', title: E, team: 'platform' },
  { id: 'chloe', name: 'Chloe Martin', title: E, team: 'platform' },
  { id: 'ibrahim', name: 'Ibrahim Yusuf', title: E, team: 'platform' },
  { id: 'lena', name: 'Lena Hoffmann', title: E, team: 'platform' },
  // Instant Payouts (3): formed last quarter, a team in name only
  { id: 'rosa', name: 'Rosa Delgado', title: EM, team: 'payouts', mgr: true },
  { id: 'ethan', name: 'Ethan Park', title: SE, team: 'payouts' },
  { id: 'wei', name: 'Wei Zhang', title: E, team: 'payouts' },
];

const SERVICES: [string, string, string, Domain][] = [
  ['checkout-api', 'Checkout API', 'checkout', 'checkout'],
  ['gateway', 'Payments Gateway', 'checkout', 'checkout'],
  ['ledger-svc', 'Ledger Service', 'ledger', 'ledger'],
  ['recon', 'Reconciliation', 'ledger', 'ledger'],
  ['fraud-scoring', 'Fraud Scoring', 'risk', 'risk'],
  ['rules-engine', 'Risk Rules Engine', 'risk', 'risk'],
  ['merchant-dash', 'Merchant Dashboard', 'merchant', 'merchant'],
  ['kyb', 'KYB Onboarding', 'merchant', 'merchant'],
  ['auth-gw', 'Auth Gateway', 'platform', 'platform'],
  ['event-bus', 'Event Bus', 'platform', 'platform'],
  ['payout-rails', 'Payout Rails', 'platform', 'payouts'],
  ['warehouse', 'Data Warehouse', 'platform', 'data'],
  ['payout-orch', 'Payouts Orchestrator', 'payouts', 'payouts'],
];

const DOMAIN_TEAM: Record<Domain, string> = {
  payouts: 'payouts',
  checkout: 'checkout',
  ledger: 'ledger',
  risk: 'risk',
  merchant: 'merchant',
  platform: 'platform',
  data: 'platform',
};

const NEIGHBOUR: Record<string, string[]> = {
  checkout: ['merchant', 'risk'],
  ledger: ['risk', 'checkout'],
  risk: ['ledger', 'checkout'],
  merchant: ['checkout'],
  platform: ['checkout', 'ledger', 'risk', 'merchant'],
  payouts: ['checkout', 'ledger'],
};

const PAYOUT_EPICS = [
  'Instant payouts to debit cards',
  'Payout fee transparency',
  'Same-day payout limits',
  'Payout retries & reversals',
  'Multi-currency payouts',
  'Payout webhooks v2',
  'Payout risk holds',
];

const OTHER_EPICS: [string, string, Domain][] = [
  ['Checkout SDK v4', 'checkout', 'checkout'],
  ['3-D Secure 2.3 rollout', 'checkout', 'checkout'],
  ['Double-entry audit trail', 'ledger', 'ledger'],
  ['Month-end close automation', 'ledger', 'ledger'],
  ['Velocity rules v2', 'risk', 'risk'],
  ['Chargeback evidence packs', 'risk', 'risk'],
  ['Merchant dashboard redesign', 'merchant', 'merchant'],
  ['KYB document upload', 'merchant', 'merchant'],
  ['Event Bus v3 migration', 'platform', 'platform'],
  ['Auth Gateway mTLS', 'platform', 'platform'],
  ['Warehouse dbt migration', 'platform', 'data'],
];

const RUNBOOK_TOPICS = [
  'on-call triage',
  'failover drill',
  'deploy rollback',
  'capacity alarms',
  'dependency outage',
  'secrets rotation',
  'backfill procedure',
  'degraded-mode playbook',
];
const ADR_TOPICS = ['idempotency keys', 'storage engine choice', 'retry semantics', 'versioning policy', 'multi-region strategy'];
const SPEC_TOPICS = ['API v2', 'SLOs & error budgets', 'data contracts', 'observability plan', 'threat model'];

const WORK_NOUNS: Record<Domain, string[]> = {
  payouts: ['payout batching', 'payout status page', 'payout limits', 'instant payout retry', 'payout FX quotes'],
  checkout: ['card form validation', 'checkout latency', 'SDK error codes', 'wallet tokens', 'checkout A/B flag'],
  ledger: ['journal entry export', 'balance snapshot', 'ledger reindex', 'posting rules', 'settlement report'],
  risk: ['velocity rule tuning', 'model feature drift', 'manual review queue', 'chargeback alerts', 'risk score API'],
  merchant: ['dashboard filters', 'KYB reminders', 'statement download', 'team invites', 'merchant webhooks UI'],
  platform: ['k8s node pool', 'Event Bus lag alert', 'auth token TTL', 'CI cache', 'service mesh certs'],
  data: ['warehouse cost spike', 'dbt model failure', 'CDC connector', 'BI dashboard refresh', 'PII masking job'],
};

export function generateKestrelPay(): Snapshot {
  const rng = mulberry32(SEED);
  const pid = (id: string) => `kp-${id}`;
  const teamOf = new Map(PEOPLE.map((p) => [p.id, p.team]));
  const members = (team: string, filter: (p: PSpec) => boolean = () => true) =>
    PEOPLE.filter((p) => p.team === team && filter(p)).map((p) => p.id);
  const isCore = (id: string) => {
    const t = PEOPLE.find((p) => p.id === id)?.tag;
    return t === 'core' || t === 'glue';
  };

  // ---- People, org chart, aliases
  const leader = { id: pid('mara'), name: 'Mara Okafor', title: 'VP Engineering' };
  const aliasOrder = shuffle(rng, PEOPLE.map((p) => p.id));
  const alias = new Map(aliasOrder.map((id, i) => [id, `ENG-${String(i + 1).padStart(3, '0')}`]));
  const managerOf = new Map(TEAMS.map((t) => [t.id, PEOPLE.find((p) => p.team === t.id && p.mgr)!.id]));
  const people: Person[] = PEOPLE.map((p) => ({
    id: pid(p.id),
    name: p.name,
    title: p.title,
    teamId: p.team,
    managerId: p.mgr ? leader.id : pid(managerOf.get(p.team)!),
    isManager: !!p.mgr,
    alias: alias.get(p.id)!,
  }));
  const teams: Team[] = TEAMS.map((t) => ({ ...t, managerId: pid(managerOf.get(t.id)!) }));
  const services: Service[] = SERVICES.map(([id, name, teamId, domain]) => ({ id, name, teamId, domain }));

  const inters: Interaction[] = [];
  const waitSamples: number[] = [];
  const issues: Issue[] = [];
  const epics: Epic[] = [];
  let issueSeq = 100;
  const nextKey = () => `KP-${++issueSeq}`;

  const age = (lo: number, hi: number) => lo + rng() * (hi - lo);
  const addIssue = (
    title: string,
    epicKey: string | null,
    domain: Domain,
    assignees: string[],
    ageDays: number,
    active: boolean,
  ): Issue => {
    const iss: Issue = { key: nextKey(), title, epicKey, domain, assignees: assignees.map(pid), blockedBy: [], active };
    issues.push(iss);
    for (let i = 1; i < assignees.length; i++) {
      const a = assignees[i - 1];
      const b = assignees[i];
      if (a === b) continue;
      inters.push({ a: pid(a), b: pid(b), type: 'handoff', ageDays, ref: iss.key });
      const cross = teamOf.get(a) !== teamOf.get(b);
      waitSamples.push(cross ? 14 + rng() * 34 + (rng() < 0.12 ? 90 + rng() * 80 : 0) : 2 + rng() * 10);
    }
    return iss;
  };
  const comment = (from: string, iss: Issue, ageDays: number) => {
    const to = iss.assignees[iss.assignees.length - 1];
    if (pid(from) !== to) inters.push({ a: pid(from), b: to, type: 'comment', ageDays, ref: iss.key });
  };
  const block = (iss: Issue, by: Issue, ageDays: number) => {
    iss.blockedBy.push(by.key);
    const a = iss.assignees[iss.assignees.length - 1];
    const b = by.assignees[by.assignees.length - 1];
    if (a !== b) inters.push({ a, b, type: 'link', ageDays, ref: iss.key });
  };

  // ---- Instant Payouts epics: work bounces across four layer-based teams
  let epicNo = 0;
  const payoutDev = () => pick(rng, ['ethan', 'wei', 'ethan', 'wei', 'rosa']);
  for (const title of PAYOUT_EPICS) {
    const key = `KP-${++epicNo}`;
    epics.push({ key, title, domain: 'payouts' });
    const ag = () => age(3, 55);
    const act = () => chance(rng, 0.55);
    const i1 = addIssue(`${title}: orchestration design`, key, 'payouts', [payoutDev()], ag(), act());
    const i2 = addIssue(`${title}: orchestrator implementation`, key, 'payouts', [payoutDev()], ag(), act());
    const i3 = addIssue(`${title}: public API endpoint`, key, 'payouts', chance(rng, 0.75) ? [payoutDev(), 'amara'] : ['amara'], ag(), act());
    const i4 = addIssue(`${title}: API contract & SDK`, key, 'payouts', chance(rng, 0.2) ? ['amara', 'daniel'] : ['amara'], ag(), act());
    const i5 = addIssue(`${title}: ledger postings`, key, 'payouts', chance(rng, 0.6) ? [payoutDev(), 'priya'] : ['priya'], ag(), act());
    const i6 = addIssue(`${title}: reconciliation hook`, key, 'payouts', chance(rng, 0.2) ? ['priya', 'ben'] : ['priya'], ag(), act());
    const i7 = addIssue(`${title}: risk checks`, key, 'payouts', chance(rng, 0.2) ? ['kenji', 'aisha'] : ['kenji'], ag(), act());
    const i8 = addIssue(`${title}: payout rails integration`, key, 'payouts', chance(rng, 0.65) ? [payoutDev(), 'ines'] : ['ines'], ag(), act());
    const i9 = addIssue(`${title}: event schema`, key, 'payouts', chance(rng, 0.2) ? ['ines', 'tomas'] : ['ines'], ag(), act());
    block(i2, i5, ag());
    block(i2, i8, ag());
    block(i3, i7, ag());
    block(i2, i9, ag());
    block(i3, i6, ag());
    // Comment traffic across the payout "shadow team"
    const shadow = ['rosa', 'ethan', 'wei', 'amara', 'priya', 'kenji', 'ines'];
    for (const iss of [i1, i2, i3, i4, i5, i6, i7, i8, i9]) {
      const n = randInt(rng, 2, 4);
      for (let c = 0; c < n; c++) comment(pick(rng, shadow), iss, ag());
    }
  }

  // ---- Team-internal epics
  for (const [title, team, domain] of OTHER_EPICS) {
    const key = `KP-${++epicNo}`;
    epics.push({ key, title, domain });
    const pool = members(team, (p) => !p.tag || p.tag === 'edge');
    const made: Issue[] = [];
    for (let n = 0; n < 6; n++) {
      const a = pick(rng, pool);
      let seq = [a];
      const r = rng();
      if (r < 0.25) seq = [a, pick(rng, pool.filter((x) => x !== a))];
      else if (r < 0.28) seq = [a, pick(rng, members(pick(rng, NEIGHBOUR[team])))];
      if (title === 'Event Bus v3 migration' && n === 2) seq = ['ines', 'tomas'];
      const ad = age(0, 88);
      const iss = addIssue(`${title}: ${pick(rng, ['design', 'build', 'migration step', 'hardening', 'rollout', 'docs'])} ${n + 1}`, key, domain, seq, ad, chance(rng, 0.5));
      made.push(iss);
      for (let c = randInt(rng, 1, 3); c > 0; c--) comment(pick(rng, members(team)), iss, ad);
    }
    block(made[3], made[1], age(0, 80));
    block(made[5], made[2], age(0, 80));
  }

  // ---- Operational tickets (no epic): drives cognitive load
  const allTeams = TEAMS.map((t) => t.id);
  for (const p of PEOPLE) {
    let n: number;
    let dist: [Domain, number][];
    const home = TEAMS.find((t) => t.id === p.team)!.domain!;
    if (p.id === 'ines') {
      n = 26;
      dist = [['payouts', 0.66], ['platform', 0.34]];
    } else if (p.id === 'tomas') {
      n = 15;
      dist = [['platform', 0.6], ['data', 0.15], ['payouts', 0.25]];
    } else if (p.team === 'platform') {
      n = randInt(rng, 14, 17);
      dist = [['platform', 0.44], ['data', 0.36], ['ledger', 0.07], ['risk', 0.05], ['checkout', 0.05], ['merchant', 0.03]];
    } else if (isCore(p.id)) {
      n = randInt(rng, 8, 10);
      dist = [['payouts', 0.55], [home, 0.45]];
    } else if (p.team === 'payouts') {
      n = randInt(rng, 6, 8);
      dist = [['payouts', 1]];
    } else {
      n = randInt(rng, 3, 6);
      dist = [[home, 0.95], [(TEAMS.find((t) => t.id === NEIGHBOUR[p.team][0])!.domain!) as Domain, 0.05]];
    }
    for (let k = 0; k < n; k++) {
      let r = rng();
      let d: Domain = dist[0][0];
      for (const [dd, w] of dist) {
        if (r < w) {
          d = dd;
          break;
        }
        r -= w;
      }
      const ad = age(0, 88);
      const activeP = p.id === 'ines' ? 0.82 : p.team === 'platform' ? 0.6 : 0.55;
      const iss = addIssue(`${cap(pick(rng, WORK_NOUNS[d]))}`, null, d, [p.id], ad, chance(rng, activeP));
      // Requests from other teams land on platform as comments (cross-team pull)
      const reqTeam = DOMAIN_TEAM[d] !== p.team ? DOMAIN_TEAM[d] : p.team === 'platform' && chance(rng, 0.55) ? pick(rng, allTeams.filter((t) => t !== 'platform')) : p.team;
      if (reqTeam !== p.team || chance(rng, 0.5)) comment(pick(rng, members(reqTeam).filter((x) => x !== p.id)), iss, ad);
    }
  }

  // ---- Confluence artifacts (runbooks, ADRs, specs) and authorship
  const artifacts: Artifact[] = [];
  let artNo = 0;
  const addArtifact = (title: string, kind: Artifact['kind'], serviceId: string, authors: [string, number][], critical = false) => {
    const a: Artifact = { id: `pg-${String(++artNo).padStart(3, '0')}`, title, kind, serviceId, authors: authors.map(([p, w]) => [pid(p), round2(w)]), critical };
    artifacts.push(a);
    const ad = age(2, 85);
    for (let i = 0; i < authors.length; i++)
      for (let j = i + 1; j < authors.length; j++)
        inters.push({ a: pid(authors[i][0]), b: pid(authors[j][0]), type: 'coedit', ageDays: ad, ref: a.id, scale: Math.min(authors[i][1], authors[j][1]) });
    return a;
  };

  // The story artifacts first: Ines is the only person who can run these.
  addArtifact('Runbook: Payout Rails failover', 'runbook', 'payout-rails', [['ines', 4.2], ['ethan', 0.6]], true);
  addArtifact('Runbook: Card push-to-debit cutover', 'runbook', 'payout-rails', [['ines', 3.8], ['wei', 0.5]], true);
  addArtifact('Runbook: Rails partner outage', 'runbook', 'payout-rails', [['ines', 3.6]], true);
  addArtifact('Runbook: Event Bus replay & DLQ', 'runbook', 'event-bus', [['ines', 4.0]], true);
  addArtifact('Runbook: Event Bus partition rebalance', 'runbook', 'event-bus', [['ines', 3.4], ['tomas', 0.7]], true);
  addArtifact('Runbook: Schema registry recovery', 'runbook', 'event-bus', [['ines', 3.1], ['tomas', 0.6]], true);
  // Already orphaned today: owned by Instant Payouts, written by people outside it.
  addArtifact('Spec: Instant payout limits', 'spec', 'payout-orch', [['ines', 2.4], ['priya', 1.6]]);
  addArtifact('ADR-031: Payout retry policy', 'adr', 'payout-orch', [['ines', 2.0], ['priya', 1.7]]);

  const perService: Record<string, number> = { 'payout-rails': 0, 'event-bus': 8, 'payout-orch': 9 };
  for (const [sid, sname, steam] of SERVICES) {
    const count = perService[sid] ?? 11;
    const primaryPool =
      sid === 'event-bus' ? ['tomas', 'tomas', 'anika', 'pavel'] : members(steam, (p) => (steam === 'payouts' ? true : !p.tag || p.tag === 'edge'));
    const topics = shuffle(rng, [
      ...RUNBOOK_TOPICS.map((t) => [`Runbook: ${sname} ${t}`, 'runbook'] as const),
      ...ADR_TOPICS.map((t, i) => [`ADR-${String(40 + ((sid.length * 7 + i * 13) % 59)).padStart(3, '0')}: ${sname} ${t}`, 'adr'] as const),
      ...SPEC_TOPICS.map((t) => [`Spec: ${sname} ${t}`, 'spec'] as const),
    ]).slice(0, count);
    for (const [title, kind] of topics) {
      const primary = pick(rng, primaryPool);
      const authors: [string, number][] = [[primary, 2.2 + rng() * 1.2]];
      const nSec = randInt(rng, 1, 3);
      for (let k = 0; k < nSec; k++) {
        let who: string;
        if (steam === 'payouts') who = pick(rng, ['amara', 'priya', 'kenji', 'ines', 'ethan', 'wei', 'rosa']);
        else if (chance(rng, 0.86)) who = pick(rng, members(steam));
        else who = pick(rng, members(pick(rng, NEIGHBOUR[steam])));
        if (authors.some((x) => x[0] === who)) continue;
        authors.push([who, 0.8 + rng() * 1.0]);
      }
      addArtifact(title, kind, sid, authors);
    }
  }

  // Page comments from consumers of a service
  for (const a of artifacts) {
    const svc = services.find((s) => s.id === a.serviceId)!;
    const n = randInt(rng, 0, 2);
    for (let k = 0; k < n; k++) {
      const t = chance(rng, 0.7) ? svc.teamId : pick(rng, NEIGHBOUR[svc.teamId] ?? [svc.teamId]);
      const who = pick(rng, members(t));
      if (pid(who) !== a.authors[0][0]) inters.push({ a: pid(who), b: a.authors[0][0], type: 'pagecomment', ageDays: age(1, 80), ref: a.id });
    }
  }

  // ---- Stats
  const crossWaits = waitSamples.filter((w) => w > 13).sort((x, y) => x - y);
  const cut = Math.floor(crossWaits.length * 0.9);
  const trimmed = crossWaits.slice(0, Math.max(1, cut));
  const waitHours = trimmed.reduce((s, x) => s + x, 0) / trimmed.length;

  const now = new Date('2026-12-06T09:00:00Z');
  return {
    version: 1,
    source: 'synthetic',
    org: { name: 'Kestrel Pay', tagline: 'Series B payments SaaS · synthetic reference org' },
    ingestedAt: now.toISOString(),
    leader,
    teams,
    people,
    services,
    artifacts,
    epics,
    issues,
    edges: buildEdges(inters),
    stats: {
      waitHours: round2(waitHours),
      windowDays: 90,
      issueCount: issues.length,
      pageCount: artifacts.length,
      epicCount: epics.length,
    },
  };
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
function round2(x: number): number {
  return Math.round(x * 100) / 100;
}

export type { Rng };
