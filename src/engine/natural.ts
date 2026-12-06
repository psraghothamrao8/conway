import Graph from 'graphology';
import louvain from 'graphology-communities-louvain';
import type { Domain } from './types';
import type { Assignment, Model } from './model';
import { mulberry32 } from './rng';

export const LOUVAIN_SEED = 202612;
export const DEFAULT_RESOLUTION = 1.05;

const CLUSTER_NAME: Record<string, string> = {
  payouts: 'Instant Payouts',
  checkout: 'Checkout & API',
  ledger: 'Ledger & Settlement',
  risk: 'Risk Signals',
  merchant: 'Merchant Experience',
  platform: 'Core Platform',
  data: 'Data Platform',
};

export interface NaturalCluster {
  id: string;
  name: string;
  domain: Domain;
  members: string[];
  /** The base team this cluster overlaps most (for stable colours and ordering). */
  nearestTeamId: string;
}

export interface NaturalTeams {
  assignment: Assignment;
  clusters: NaturalCluster[];
  modularity: number;
  resolution: number;
}

/**
 * Deterministic Louvain community detection over the collaboration graph.
 * Seeded Mulberry32 (202612), resolution 1.05, sweeping 0.8 / 1.3 if the
 * team count lands outside 3–8. Inputs are sorted so results are reproducible.
 */
export function discoverTeams(m: Model, resolution = DEFAULT_RESOLUTION): NaturalTeams {
  const order = m.people.map((_, i) => i).sort((a, b) => (m.people[a].id < m.people[b].id ? -1 : 1));
  const tries = [resolution, 0.8, 1.3].filter((r, i, arr) => arr.indexOf(r) === i);
  let best: { comm: Record<string, number>; count: number; modularity: number; resolution: number } | null = null;
  for (const res of tries) {
    const g = new Graph({ type: 'undirected', multi: false });
    for (const i of order) g.addNode(String(i));
    const edgeOrder = Array.from({ length: m.E }, (_, e) => e).sort((x, y) => {
      const ax = Math.min(m.ea[x], m.eb[x]);
      const ay = Math.min(m.ea[y], m.eb[y]);
      return ax - ay || Math.max(m.ea[x], m.eb[x]) - Math.max(m.ea[y], m.eb[y]);
    });
    for (const e of edgeOrder) g.addEdge(String(m.ea[e]), String(m.eb[e]), { weight: m.ew[e] });
    const out = louvain.detailed(g, { getEdgeWeight: 'weight', resolution: res, rng: mulberry32(LOUVAIN_SEED) });
    const cand = { comm: out.communities, count: out.count, modularity: out.modularity, resolution: res };
    if (!best) best = cand;
    if (out.count >= 3 && out.count <= 8) {
      best = cand;
      break;
    }
  }
  const comm = best!.comm;

  // Group members; fold singletons into their strongest neighbour cluster.
  const groups = new Map<number, number[]>();
  for (let p = 0; p < m.P; p++) {
    const c = comm[String(p)];
    if (!groups.has(c)) groups.set(c, []);
    groups.get(c)!.push(p);
  }
  for (const [c, mem] of [...groups.entries()]) {
    if (mem.length > 1) continue;
    const p = mem[0];
    const aff = new Map<number, number>();
    for (const e of m.adj[p]) {
      const q = m.ea[e] === p ? m.eb[e] : m.ea[e];
      const cq = comm[String(q)];
      if (cq !== c) aff.set(cq, (aff.get(cq) ?? 0) + m.ew[e]);
    }
    const target = [...aff.entries()].sort((x, y) => y[1] - x[1] || x[0] - y[0])[0];
    if (target) {
      groups.delete(c);
      groups.get(target[0])!.push(p);
      comm[String(p)] = target[0];
    }
  }

  // Match clusters to base teams by overlap for a stable order.
  const clusterList = [...groups.values()].map((mem) => mem.sort((a, b) => a - b));
  const overlap = (mem: number[], t: number) => mem.filter((p) => m.tIdx.get(m.people[p].teamId) === t).length;
  const used = new Set<number>();
  const matched: { mem: number[]; team: number }[] = [];
  const pending = clusterList.slice().sort((a, b) => b.length - a.length || a[0] - b[0]);
  for (const mem of pending) {
    let bestT = -1;
    let bestO = -1;
    for (let t = 0; t < m.baseTeams.length; t++) {
      if (used.has(t)) continue;
      const o = overlap(mem, t);
      if (o > bestO) {
        bestO = o;
        bestT = t;
      }
    }
    if (bestT >= 0) used.add(bestT);
    matched.push({ mem, team: bestT });
  }
  matched.sort((a, b) => (a.team < 0 ? 99 : a.team) - (b.team < 0 ? 99 : b.team));

  // Name each cluster by the dominant domain of its members' work.
  const DOMS = m.domains;
  const D = DOMS.length;
  const usedNames = new Map<string, number>();
  const clusters: NaturalCluster[] = matched.map(({ mem, team }, ci) => {
    const counts = new Float64Array(D);
    const set = new Set(mem);
    for (let i = 0; i < m.I; i++) if (set.has(m.final[i])) counts[m.issueDomain[i]] += m.issueActive[i] ? 1.5 : 1;
    let bd = 0;
    for (let d = 1; d < D; d++) if (counts[d] > counts[bd]) bd = d;
    const domain = DOMS[bd];
    let name = CLUSTER_NAME[domain] ?? `${domain.charAt(0).toUpperCase()}${domain.slice(1)} stream`;
    const seen = usedNames.get(name) ?? 0;
    usedNames.set(name, seen + 1);
    if (seen > 0) name = `${name} ${['II', 'III', 'IV', 'V'][seen - 1] ?? seen + 1}`;
    return {
      id: `nt-${ci}`,
      name,
      domain,
      members: mem.map((p) => m.people[p].id),
      nearestTeamId: team >= 0 ? m.baseTeams[team].id : m.baseTeams[0].id,
    };
  });

  const person = new Int32Array(m.P);
  clusters.forEach((c, ci) => c.members.forEach((id) => (person[m.pIdx.get(id)!] = ci)));
  // Services follow the cluster that holds most of their authorship.
  const service = new Int32Array(m.S);
  for (let s = 0; s < m.S; s++) {
    const w = new Float64Array(clusters.length);
    for (const x of m.serviceArtifacts[s]) {
      const au = m.artAuthors[x];
      const ww = m.artWeights[x];
      for (let i = 0; i < au.length; i++) w[person[au[i]]] += ww[i];
    }
    let bc = 0;
    for (let c = 1; c < clusters.length; c++) if (w[c] > w[bc]) bc = c;
    service[s] = bc;
  }

  return {
    assignment: {
      teamIds: clusters.map((c) => c.id),
      teamNames: clusters.map((c) => c.name),
      person,
      service,
      handovers: [],
    },
    clusters,
    modularity: best!.modularity,
    resolution: best!.resolution,
  };
}
