import type { Domain, Move, Snapshot, Team, Person, Service, MetricsSummary } from './types';
import { DOMAINS } from './types';

/**
 * A snapshot compiled into flat typed arrays so a full metric recomputation
 * takes well under a millisecond (the optimizer evaluates thousands of states).
 */
export interface Model {
  snap: Snapshot;
  people: Person[];
  services: Service[];
  baseTeams: Team[];
  pIdx: Map<string, number>;
  sIdx: Map<string, number>;
  tIdx: Map<string, number>;
  P: number;
  S: number;
  // edges
  E: number;
  ea: Int32Array;
  eb: Int32Array;
  ew: Float64Array;
  totalW: number;
  adj: number[][]; // person -> edge indices
  // issues
  I: number;
  seqStart: Int32Array;
  seqLen: Int32Array;
  seq: Int32Array;
  final: Int32Array;
  issueDomain: Uint8Array;
  issueActive: Uint8Array;
  // epics
  K: number;
  epicKeys: string[];
  epicDomain: Uint8Array;
  epicIssues: Int32Array[];
  epicBlocks: Int32Array[]; // flattened pairs (i, j) of issue indices
  // artifacts
  A: number;
  artIds: string[];
  artService: Int32Array;
  artAuthors: Int32Array[]; // sorted by weight desc
  artWeights: Float64Array[];
  serviceArtifacts: number[][];
  serviceDomain: Uint8Array;
  isManager: Uint8Array;
  domainIdx: Map<Domain, number>;
  domains: Domain[];
}

export interface Assignment {
  teamIds: string[];
  teamNames: string[];
  person: Int32Array;
  service: Int32Array;
  handovers: { s: number; from: number; to: number }[];
}

export function compile(snap: Snapshot): Model {
  const people = snap.people.slice();
  const services = snap.services.slice();
  const baseTeams = snap.teams.slice();
  const pIdx = new Map(people.map((p, i) => [p.id, i]));
  const sIdx = new Map(services.map((s, i) => [s.id, i]));
  const tIdx = new Map(baseTeams.map((t, i) => [t.id, i]));
  const domains: Domain[] = [...DOMAINS];
  const seenDomain = new Set(domains);
  for (const d of [...snap.issues.map((x) => x.domain), ...snap.epics.map((x) => x.domain), ...snap.services.map((x) => x.domain)].sort())
    if (!seenDomain.has(d)) {
      seenDomain.add(d);
      domains.push(d);
    }
  const domainIdx = new Map(domains.map((d, i) => [d, i]));

  const edges = snap.edges.filter((e) => pIdx.has(e.a) && pIdx.has(e.b));
  const E = edges.length;
  const ea = new Int32Array(E);
  const eb = new Int32Array(E);
  const ew = new Float64Array(E);
  const adj: number[][] = people.map(() => []);
  let totalW = 0;
  edges.forEach((e, i) => {
    ea[i] = pIdx.get(e.a)!;
    eb[i] = pIdx.get(e.b)!;
    ew[i] = e.w;
    totalW += e.w;
    adj[ea[i]].push(i);
    adj[eb[i]].push(i);
  });

  const issues = snap.issues.filter((x) => x.assignees.length > 0 && x.assignees.every((a) => pIdx.has(a)));
  const I = issues.length;
  const issueKeyIdx = new Map(issues.map((x, i) => [x.key, i]));
  const seqStart = new Int32Array(I);
  const seqLen = new Int32Array(I);
  const seqArr: number[] = [];
  const final = new Int32Array(I);
  const issueDomain = new Uint8Array(I);
  const issueActive = new Uint8Array(I);
  issues.forEach((x, i) => {
    seqStart[i] = seqArr.length;
    seqLen[i] = x.assignees.length;
    for (const a of x.assignees) seqArr.push(pIdx.get(a)!);
    final[i] = pIdx.get(x.assignees[x.assignees.length - 1])!;
    issueDomain[i] = domainIdx.get(x.domain) ?? 0;
    issueActive[i] = x.active ? 1 : 0;
  });

  const epics = snap.epics.slice();
  const K = epics.length;
  const eKeyIdx = new Map(epics.map((e, i) => [e.key, i]));
  const epicIssuesTmp: number[][] = epics.map(() => []);
  const epicBlocksTmp: number[][] = epics.map(() => []);
  issues.forEach((x, i) => {
    if (x.epicKey == null) return;
    const k = eKeyIdx.get(x.epicKey);
    if (k == null) return;
    epicIssuesTmp[k].push(i);
    for (const b of x.blockedBy) {
      const j = issueKeyIdx.get(b);
      if (j != null) epicBlocksTmp[k].push(i, j);
    }
  });

  const artifacts = snap.artifacts.filter((a) => sIdx.has(a.serviceId));
  const A = artifacts.length;
  const artService = new Int32Array(A);
  const artAuthors: Int32Array[] = [];
  const artWeights: Float64Array[] = [];
  const serviceArtifacts: number[][] = services.map(() => []);
  artifacts.forEach((a, i) => {
    artService[i] = sIdx.get(a.serviceId)!;
    serviceArtifacts[artService[i]].push(i);
    const au = a.authors
      .filter(([p, w]) => pIdx.has(p) && w > 0)
      .map(([p, w]) => [pIdx.get(p)!, w] as [number, number])
      .sort((x, y) => y[1] - x[1] || x[0] - y[0]);
    artAuthors.push(Int32Array.from(au.map((x) => x[0])));
    artWeights.push(Float64Array.from(au.map((x) => x[1])));
  });

  return {
    snap,
    people,
    services,
    baseTeams,
    pIdx,
    sIdx,
    tIdx,
    P: people.length,
    S: services.length,
    E,
    ea,
    eb,
    ew,
    totalW,
    adj,
    I,
    seqStart,
    seqLen,
    seq: Int32Array.from(seqArr),
    final,
    issueDomain,
    issueActive,
    K,
    epicKeys: epics.map((e) => e.key),
    epicDomain: Uint8Array.from(epics.map((e) => domainIdx.get(e.domain) ?? 0)),
    epicIssues: epicIssuesTmp.map((a) => Int32Array.from(a)),
    epicBlocks: epicBlocksTmp.map((a) => Int32Array.from(a)),
    A,
    artIds: artifacts.map((a) => a.id),
    artService,
    artAuthors,
    artWeights,
    serviceArtifacts,
    serviceDomain: Uint8Array.from(services.map((s) => domainIdx.get(s.domain) ?? 0)),
    isManager: Uint8Array.from(people.map((p) => (p.isManager ? 1 : 0))),
    domainIdx,
    domains,
  };
}

export function baselineAssignment(m: Model): Assignment {
  return {
    teamIds: m.baseTeams.map((t) => t.id),
    teamNames: m.baseTeams.map((t) => t.name),
    person: Int32Array.from(m.people.map((p) => m.tIdx.get(p.teamId) ?? 0)),
    service: Int32Array.from(m.services.map((s) => m.tIdx.get(s.teamId) ?? 0)),
    handovers: [],
  };
}

export function cloneAssignment(a: Assignment): Assignment {
  return {
    teamIds: a.teamIds,
    teamNames: a.teamNames,
    person: a.person.slice(),
    service: a.service.slice(),
    handovers: a.handovers.slice(),
  };
}

export function teamIndex(a: Assignment, teamId: string): number {
  return a.teamIds.indexOf(teamId);
}

/** Apply one move (by ids) to an assignment in place. Unknown ids are ignored. */
export function applyMove(m: Model, a: Assignment, mv: Move): Assignment {
  switch (mv.type) {
    case 'person': {
      const p = m.pIdx.get(mv.personId);
      const t = teamIndex(a, mv.to);
      if (p != null && t >= 0) a.person[p] = t;
      break;
    }
    case 'service': {
      const s = m.sIdx.get(mv.serviceId);
      const t = teamIndex(a, mv.to);
      if (s != null && t >= 0) a.service[s] = t;
      break;
    }
    case 'handover': {
      const s = m.sIdx.get(mv.serviceId);
      const from = m.pIdx.get(mv.from);
      const to = m.pIdx.get(mv.to);
      if (s != null && from != null && to != null) a.handovers = [...a.handovers, { s, from, to }];
      break;
    }
    case 'swap': {
      const p = m.pIdx.get(mv.a);
      const q = m.pIdx.get(mv.b);
      if (p != null && q != null) {
        const tp = a.person[p];
        a.person[p] = a.person[q];
        a.person[q] = tp;
      }
      break;
    }
  }
  return a;
}

export function applyMoves(m: Model, base: Assignment, moves: Move[]): Assignment {
  const a = cloneAssignment(base);
  for (const mv of moves) applyMove(m, a, mv);
  return a;
}

// ---- Evaluation -------------------------------------------------------------

export interface Eval {
  H: number;
  Hscoped: number;
  perEpic: Float64Array;
  C: number;
  orphaned: number;
  orphanArts: number[];
  /** artifacts whose bus-factor set is a single person */
  keyHolderOf: Int32Array; // per person: number of artifacts where they are the sole bus-factor holder
  loads: Float64Array;
  sizes: Int32Array;
  peakLoad: number;
  peakTeam: number;
}

function popcount(x: number): number {
  x = x - ((x >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

const W_DOMAIN = 0.45;
const W_ACTIVE = 0.3;
const W_EXTERNAL = 0.25;
const D_NORM = 4.5;
const A_NORM = 12;
const SERVICE_DOMAIN_WEIGHT = 3;

/** Artifact authorship after any planned runbook handovers. */
function artifactAuthors(m: Model, a: Assignment, x: number): { au: ArrayLike<number>; w: ArrayLike<number> } {
  const s = m.artService[x];
  let au: ArrayLike<number> = m.artAuthors[x];
  let w: ArrayLike<number> = m.artWeights[x];
  if (a.handovers.length) {
    for (const h of a.handovers) {
      if (h.s !== s) continue;
      const fi = Array.prototype.indexOf.call(au, h.from);
      if (fi < 0) continue;
      const pairs: [number, number][] = [];
      for (let i = 0; i < au.length; i++) pairs.push([au[i], w[i]]);
      const target = 1.2 * pairs[fi][1];
      const ti = pairs.findIndex((p) => p[0] === h.to);
      if (ti >= 0) pairs[ti][1] = Math.max(pairs[ti][1], target);
      else pairs.push([h.to, target]);
      pairs.sort((p, q) => q[1] - p[1] || p[0] - q[0]);
      au = pairs.map((p) => p[0]);
      w = pairs.map((p) => p[1]);
    }
  }
  return { au, w };
}

export function evaluate(m: Model, a: Assignment, scopeDomain: number = -1): Eval {
  const T = a.teamIds.length;
  const team = a.person;

  // Handoffs per epic: assignee team changes + cross-team blocking links + (active teams − 1)
  const perEpic = new Float64Array(m.K);
  let Hsum = 0;
  let Hs = 0;
  let Hn = 0;
  for (let k = 0; k < m.K; k++) {
    let mask = 0;
    let h = 0;
    const iss = m.epicIssues[k];
    for (let q = 0; q < iss.length; q++) {
      const i = iss[q];
      const st = m.seqStart[i];
      const len = m.seqLen[i];
      let prev = -1;
      for (let j = 0; j < len; j++) {
        const t = team[m.seq[st + j]];
        mask |= 1 << t;
        if (j > 0 && t !== prev) h++;
        prev = t;
      }
    }
    const bl = m.epicBlocks[k];
    for (let q = 0; q < bl.length; q += 2) {
      if (team[m.final[bl[q]]] !== team[m.final[bl[q + 1]]]) h++;
    }
    h += Math.max(0, popcount(mask) - 1);
    perEpic[k] = h;
    Hsum += h;
    if (scopeDomain >= 0 && m.epicDomain[k] === scopeDomain) {
      Hs += h;
      Hn++;
    }
  }
  const H = m.K ? Hsum / m.K : 0;
  const Hscoped = Hn ? Hs / Hn : H;

  // Coupling + per-team external fraction
  const cross = new Float64Array(T);
  const touch = new Float64Array(T);
  let crossW = 0;
  for (let e = 0; e < m.E; e++) {
    const ta = team[m.ea[e]];
    const tb = team[m.eb[e]];
    const w = m.ew[e];
    if (ta !== tb) {
      crossW += w;
      cross[ta] += w;
      cross[tb] += w;
      touch[ta] += w;
      touch[tb] += w;
    } else {
      touch[ta] += w;
    }
  }
  const C = m.totalW > 0 ? crossW / m.totalW : 0;

  // Orphans and bus factor
  const keyHolderOf = new Int32Array(m.P);
  const orphanArts: number[] = [];
  for (let x = 0; x < m.A; x++) {
    const owner = a.service[m.artService[x]];
    const { au, w } = artifactAuthors(m, a, x);
    let total = 0;
    let own = 0;
    for (let i = 0; i < au.length; i++) {
      total += w[i];
      if (team[au[i]] === owner) own += w[i];
    }
    if (total <= 0) continue;
    let acc = 0;
    let sInOwner = false;
    let sSize = 0;
    for (let i = 0; i < au.length; i++) {
      acc += w[i];
      sSize++;
      if (team[au[i]] === owner) sInOwner = true;
      if (acc >= 0.5 * total) break;
    }
    if (sSize === 1) keyHolderOf[au[0]]++;
    if (own / total < 0.25 || !sInOwner) orphanArts.push(x);
  }

  // Cognitive load
  const D = m.domainIdx.size;
  const domCount = new Float64Array(T * D);
  const active = new Float64Array(T);
  const sizes = new Int32Array(T);
  for (let p = 0; p < m.P; p++) sizes[team[p]]++;
  for (let i = 0; i < m.I; i++) {
    const t = team[m.final[i]];
    domCount[t * D + m.issueDomain[i]] += 1;
    active[t] += m.issueActive[i];
  }
  for (let s = 0; s < m.S; s++) domCount[a.service[s] * D + m.serviceDomain[s]] += SERVICE_DOMAIN_WEIGHT;
  const loads = new Float64Array(T);
  let peakLoad = 0;
  let peakTeam = -1;
  for (let t = 0; t < T; t++) {
    if (sizes[t] === 0) continue;
    let tot = 0;
    for (let d = 0; d < D; d++) tot += domCount[t * D + d];
    let ent = 0;
    for (let d = 0; d < D; d++) {
      const c = domCount[t * D + d];
      if (c > 0) {
        const p = c / tot;
        ent -= p * Math.log(p);
      }
    }
    const dEff = Math.exp(ent);
    const aT = active[t] / sizes[t];
    const xT = touch[t] > 0 ? cross[t] / touch[t] : 0;
    const L = Math.min(1, W_DOMAIN * Math.min(1, dEff / D_NORM) + W_ACTIVE * Math.min(1, aT / A_NORM) + W_EXTERNAL * xT);
    loads[t] = L;
    if (L > peakLoad) {
      peakLoad = L;
      peakTeam = t;
    }
  }

  return { H, Hscoped, perEpic, C, orphaned: orphanArts.length, orphanArts, keyHolderOf, loads, sizes, peakLoad, peakTeam };
}

export function summarize(m: Model, a: Assignment, r: Eval, scoped: boolean): MetricsSummary {
  const loads: Record<string, number> = {};
  const sizes: Record<string, number> = {};
  a.teamIds.forEach((id, t) => {
    loads[id] = round(r.loads[t], 4);
    sizes[id] = r.sizes[t];
  });
  return {
    handoffs: round(r.H, 3),
    handoffsScoped: scoped ? round(r.Hscoped, 3) : null,
    coupling: round(r.C, 4),
    orphaned: r.orphaned,
    peakLoad: round(r.peakLoad, 4),
    peakTeamId: r.peakTeam >= 0 ? a.teamIds[r.peakTeam] : null,
    loads,
    sizes,
    orphanIds: r.orphanArts.map((x) => m.artIds[x]),
  };
}

export function round(x: number, d = 3): number {
  const f = Math.pow(10, d);
  return Math.round(x * f) / f;
}

/** Sum of cross-team edge weight incident to each person (their "friction"). */
export function personFriction(m: Model, a: Assignment): Float64Array {
  const f = new Float64Array(m.P);
  for (let e = 0; e < m.E; e++) {
    if (a.person[m.ea[e]] !== a.person[m.eb[e]]) {
      f[m.ea[e]] += m.ew[e];
      f[m.eb[e]] += m.ew[e];
    }
  }
  return f;
}

/** Edge weight from person p to each team. */
export function teamAffinity(m: Model, a: Assignment, p: number): Float64Array {
  const aff = new Float64Array(a.teamIds.length);
  for (const e of m.adj[p]) {
    const q = m.ea[e] === p ? m.eb[e] : m.ea[e];
    aff[a.person[q]] += m.ew[e];
  }
  return aff;
}
