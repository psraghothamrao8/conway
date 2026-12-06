// Conway engine: shared, pure TypeScript types. No I/O anywhere in src/engine.
// The same engine runs in the browser (instant drag) and in Forge functions
// (Rovo actions, MCP, report) so numbers are identical everywhere.

/** A work domain: a product area for the reference org, a project key (or component) for real sites. */
export type Domain = string;

/** Domains of the reference org, in a stable order. Real sites append their own. */
export const DOMAINS: Domain[] = ['payouts', 'checkout', 'ledger', 'risk', 'merchant', 'platform', 'data'];

export type SignalType = 'handoff' | 'link' | 'coedit' | 'comment' | 'pagecomment';
export const SIGNALS: SignalType[] = ['handoff', 'link', 'coedit', 'comment', 'pagecomment'];

export interface Team {
  id: string;
  name: string;
  color: string;
  managerId?: string;
  domain?: Domain;
  /** Where the roster came from (Teamwork Graph, Teams REST, manual, project). */
  source?: 'teamwork-graph' | 'teams-api' | 'manual' | 'project' | 'synthetic';
}

export interface Person {
  id: string;
  name: string;
  title: string;
  managerId: string | null;
  teamId: string;
  isManager?: boolean;
  /** Stable pseudonym used when Anonymise is on. */
  alias: string;
}

export interface Service {
  id: string;
  name: string;
  teamId: string;
  domain: Domain;
}

export interface Artifact {
  id: string;
  title: string;
  kind: 'runbook' | 'adr' | 'spec';
  serviceId: string;
  /** [personId, time-decayed authorship weight] */
  authors: [string, number][];
  critical?: boolean;
}

export interface Issue {
  key: string;
  title: string;
  epicKey: string | null;
  domain: Domain;
  /** Chronological assignee sequence (from changelog). */
  assignees: string[];
  /** Keys of issues that block this one. */
  blockedBy: string[];
  active: boolean;
}

export interface Epic {
  key: string;
  title: string;
  domain: Domain;
}

export interface Edge {
  a: string;
  b: string;
  w: number;
  by: Record<SignalType, number>;
  n: Record<SignalType, number>;
  /** Top evidence references (issue keys or artifact ids), strongest first. */
  evidence: string[];
}

export interface SnapshotStats {
  /** P90-trimmed mean hours from a cross-team assignee change to the next status change. */
  waitHours: number;
  windowDays: number;
  issueCount: number;
  pageCount: number;
  epicCount: number;
}

export interface Snapshot {
  version: 1;
  source: 'synthetic' | 'site';
  org: { name: string; tagline?: string; site?: string };
  ingestedAt: string;
  expiresAt?: string;
  leader?: { id: string; name: string; title: string };
  teams: Team[];
  people: Person[];
  services: Service[];
  artifacts: Artifact[];
  epics: Epic[];
  issues: Issue[];
  edges: Edge[];
  stats: SnapshotStats;
}

// ---- Scenario & moves --------------------------------------------------------

export type Move =
  | { type: 'person'; personId: string; to: string }
  | { type: 'service'; serviceId: string; to: string }
  | { type: 'handover'; serviceId: string; from: string; to: string }
  | { type: 'swap'; a: string; b: string };

export interface Constraints {
  maxHandoffs?: number;
  /** If set, the handoff constraint applies to epics in this domain only. */
  handoffScope?: Domain | null;
  maxLoad?: number; // 0..1
  maxOrphans?: number;
  maxMoves?: number;
  minTeamSize?: number;
  /** Managers stay with their teams (default true). */
  lockManagers?: boolean;
}

export interface MetricsSummary {
  handoffs: number;
  handoffsScoped: number | null;
  coupling: number;
  orphaned: number;
  peakLoad: number;
  peakTeamId: string | null;
  loads: Record<string, number>;
  sizes: Record<string, number>;
  orphanIds: string[];
}

export interface PlanStep {
  index: number;
  move: Move;
  label: string;
  kind: 'person' | 'service' | 'handover' | 'swap';
  after: MetricsSummary;
}

export interface PlanResult {
  feasible: boolean;
  constraints: Constraints;
  before: MetricsSummary;
  after: MetricsSummary;
  steps: PlanStep[];
  runbookTransfers: { serviceId: string; serviceName: string; from: string; to: string; artifacts: string[] }[];
  blockingConstraint?: string;
  waitingRemovedHours: number;
  explored: number;
  millis: number;
}
