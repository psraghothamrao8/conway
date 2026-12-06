import type { Edge, SignalType } from './types';
import { SIGNALS } from './types';

/** Signal strengths. A handoff is the strongest evidence that two people must coordinate. */
export const ALPHA: Record<SignalType, number> = {
  handoff: 3,
  link: 2,
  coedit: 1.5,
  comment: 1,
  pagecomment: 0.5,
};

export const DECAY_DAYS = 45;
export const MIN_EDGE_W = 0.25;

/** One observed collaboration signal between two people. Produced by ingestion or the generator. */
export interface Interaction {
  a: string;
  b: string;
  type: SignalType;
  ageDays: number;
  /** Evidence reference: an issue key (KP-142) or an artifact id. */
  ref: string;
  scale?: number;
}

export function decay(ageDays: number): number {
  return Math.exp(-Math.max(0, ageDays) / DECAY_DAYS);
}

function emptyRecord(): Record<SignalType, number> {
  return { handoff: 0, link: 0, coedit: 0, comment: 0, pagecomment: 0 };
}

/**
 * Aggregate raw interactions into weighted, undirected person-person edges.
 * w(u,v) = Σ α_type · exp(−age/45). Edges below 0.25 are dropped.
 * Output is sorted by (a, b) so downstream maths is deterministic.
 */
export function buildEdges(inters: Interaction[]): Edge[] {
  const map = new Map<string, Edge & { ev: Map<string, number> }>();
  for (const it of inters) {
    if (!it.a || !it.b || it.a === it.b) continue;
    const [a, b] = it.a < it.b ? [it.a, it.b] : [it.b, it.a];
    const key = a + '|' + b;
    let e = map.get(key);
    if (!e) {
      e = { a, b, w: 0, by: emptyRecord(), n: emptyRecord(), evidence: [], ev: new Map() };
      map.set(key, e);
    }
    const contrib = ALPHA[it.type] * decay(it.ageDays) * (it.scale ?? 1);
    e.w += contrib;
    e.by[it.type] += contrib;
    e.n[it.type] += 1;
    e.ev.set(it.ref, (e.ev.get(it.ref) ?? 0) + contrib);
  }
  const out: Edge[] = [];
  for (const e of map.values()) {
    if (e.w < MIN_EDGE_W) continue;
    const evidence = [...e.ev.entries()]
      .sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1))
      .slice(0, 3)
      .map(([ref]) => ref);
    const by = emptyRecord();
    for (const s of SIGNALS) by[s] = round3(e.by[s]);
    out.push({ a: e.a, b: e.b, w: round3(e.w), by, n: e.n, evidence });
  }
  out.sort((x, y) => (x.a < y.a ? -1 : x.a > y.a ? 1 : x.b < y.b ? -1 : x.b > y.b ? 1 : 0));
  return out;
}

export function round3(x: number): number {
  return Math.round(x * 1000) / 1000;
}

/**
 * Storage form for Forge KVS: Rovo and MCP only need (a, b, w), so the per-signal
 * breakdown and evidence (used by the Inspect drawer) are dropped before saving.
 */
export type CompactEdge = [string, string, number];
export function compactEdges(edges: Edge[]): CompactEdge[] {
  return edges.map((e) => [e.a, e.b, Math.round(e.w * 100) / 100]);
}
export function expandEdges(c: CompactEdge[]): Edge[] {
  const zero = () => ({ handoff: 0, link: 0, coedit: 0, comment: 0, pagecomment: 0 });
  return c.map(([a, b, w]) => ({ a, b, w, by: zero(), n: zero(), evidence: [] }));
}
