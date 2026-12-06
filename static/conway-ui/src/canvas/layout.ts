import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationNodeDatum } from 'd3-force';
import type { Assignment, Model, Snapshot } from '@engine';
import { mulberry32 } from '@engine';

export interface Pt {
  x: number;
  y: number;
}

export const PERSON_R = 11;
export const MANAGER_R = 12.5;
export const SERVICE_R = 13;

/** Preferred left-to-right / top-to-bottom placement for the reference org. */
const PREFERRED = ['checkout', 'payouts', 'ledger', 'merchant', 'platform', 'risk'];

/** World-space anchor for each base team (a 3×2 grid with an organic lift in the middle column). */
export function teamSlots(snap: Snapshot): Map<string, Pt> {
  const ids = snap.teams.map((t) => t.id);
  const ordered = [...PREFERRED.filter((id) => ids.includes(id)), ...ids.filter((id) => !PREFERRED.includes(id)).sort()];
  const n = ordered.length;
  const cols = n <= 3 ? n : n <= 6 ? 3 : 4;
  const rows = Math.ceil(n / cols);
  const sx = 310;
  const sy = 285;
  const out = new Map<string, Pt>();
  ordered.forEach((id, i) => {
    const r = Math.floor(i / cols);
    const c = i % cols;
    const midCol = c === Math.floor(cols / 2) && cols % 2 === 1;
    const lift = midCol ? (r === 0 ? -34 : r === rows - 1 ? 34 : 0) : 0;
    out.set(id, { x: (c - (cols - 1) / 2) * sx, y: (r - (rows - 1) / 2) * sy + lift });
  });
  return out;
}

/** Org-chart order: column-major over the grid so each tree branch sits above its team slot. */
export function orgOrder(snap: Snapshot): string[] {
  const slots = teamSlots(snap);
  return [...slots.entries()].sort((a, b) => a[1].x - b[1].x || a[1].y - b[1].y).map(([id]) => id);
}

/**
 * Reporting-tree layout (Reingold-Tilford style, compacted): leader → managers → reports
 * stacked in two columns. Computed once; the same nodes then fly into the force layout.
 */
export function orgLayout(snap: Snapshot): Map<string, Pt> {
  const pos = new Map<string, Pt>();
  const order = orgOrder(snap);
  const gap = 176;
  const top = -300;
  if (snap.leader) pos.set(snap.leader.id, { x: 0, y: top });
  order.forEach((teamId, i) => {
    const x = (i - (order.length - 1) / 2) * gap;
    const team = snap.teams.find((t) => t.id === teamId)!;
    const mgr = snap.people.find((p) => p.id === team.managerId) ?? snap.people.find((p) => p.teamId === teamId && p.isManager);
    if (mgr) pos.set(mgr.id, { x, y: top + 118 });
    const reports = snap.people.filter((p) => p.teamId === teamId && p.id !== mgr?.id);
    reports.forEach((p, k) => {
      const col = k % 2;
      const row = Math.floor(k / 2);
      pos.set(p.id, { x: x + (col === 0 ? -30 : 30), y: top + 214 + row * 60 });
    });
    const svcs = snap.services.filter((s) => s.teamId === teamId);
    svcs.forEach((s, k) => pos.set(`svc:${s.id}`, { x: x + (k - (svcs.length - 1) / 2) * 30, y: top + 214 + Math.ceil(reports.length / 2) * 60 + 24 }));
  });
  return pos;
}

interface LNode extends SimulationNodeDatum {
  id: string;
  team: number;
  r: number;
  kind: 'person' | 'service';
}

/**
 * Team-clustered force layout for an assignment. Headless d3-force, seeded,
 * warm-started from previous positions, cooled to rest (alphaMin 0.01).
 */
export function clusterLayout(
  m: Model,
  a: Assignment,
  anchorOf: (teamIdx: number) => Pt,
  prev?: Map<string, Pt>,
  ticks = 320,
): Map<string, Pt> {
  const nodes: LNode[] = [];
  const rng = mulberry32(7);
  m.people.forEach((p, i) => {
    const t = a.person[i];
    const anc = anchorOf(t);
    const pp = prev?.get(p.id);
    const ang = i * 2.399963;
    const rad = 18 + 9 * Math.sqrt(i % 12);
    nodes.push({
      id: p.id,
      team: t,
      r: p.isManager ? MANAGER_R : PERSON_R,
      kind: 'person',
      x: pp ? pp.x : anc.x + Math.cos(ang) * rad,
      y: pp ? pp.y : anc.y + Math.sin(ang) * rad,
    });
  });
  m.services.forEach((s, i) => {
    const t = a.service[i];
    const anc = anchorOf(t);
    const key = `svc:${s.id}`;
    const pp = prev?.get(key);
    const ang = i * 2.399963 + 1.1;
    nodes.push({ id: key, team: t, r: SERVICE_R, kind: 'service', x: pp ? pp.x : anc.x + Math.cos(ang) * 46, y: pp ? pp.y : anc.y + Math.sin(ang) * 46 });
  });
  const idIndex = new Map(nodes.map((n, i) => [n.id, i]));

  // Links: intra-team collaboration + service ↔ its top in-team authors
  let maxW = 0;
  for (let e = 0; e < m.E; e++) maxW = Math.max(maxW, m.ew[e]);
  const links: { source: number; target: number; strength: number; distance: number }[] = [];
  for (let e = 0; e < m.E; e++) {
    const pa = m.ea[e];
    const pb = m.eb[e];
    if (a.person[pa] !== a.person[pb]) continue;
    links.push({ source: pa, target: pb, strength: 0.08 + 0.5 * (m.ew[e] / maxW), distance: 44 });
  }
  m.services.forEach((s, si) => {
    const w = new Map<number, number>();
    for (const x of m.serviceArtifacts[si]) {
      const au = m.artAuthors[x];
      const ww = m.artWeights[x];
      for (let i = 0; i < au.length; i++) if (a.person[au[i]] === a.service[si]) w.set(au[i], (w.get(au[i]) ?? 0) + ww[i]);
    }
    const top = [...w.entries()].sort((x, y) => y[1] - x[1] || x[0] - y[0]).slice(0, 2);
    for (const [p] of top) links.push({ source: idIndex.get(`svc:${s.id}`)!, target: p, strength: 0.35, distance: 40 });
  });

  const sim = forceSimulation<LNode>(nodes)
    .randomSource(rng)
    .alphaMin(0.01)
    .force(
      'link',
      forceLink<LNode, { source: number; target: number; strength: number; distance: number }>(links)
        .id((_, i) => i)
        .strength((l) => l.strength)
        .distance((l) => l.distance),
    )
    .force('charge', forceManyBody<LNode>().strength(-46).distanceMax(150))
    .force('collide', forceCollide<LNode>((d) => d.r + 9).iterations(2))
    .force('x', forceX<LNode>((d) => anchorOf(d.team).x).strength(0.13))
    .force('y', forceY<LNode>((d) => anchorOf(d.team).y).strength(0.13))
    .stop();
  if (prev) sim.alpha(0.55);
  for (let i = 0; i < ticks && sim.alpha() > sim.alphaMin(); i++) sim.tick();

  const out = new Map<string, Pt>();
  for (const n of nodes) out.set(n.id, { x: n.x!, y: n.y! });
  return out;
}

export function boundsOf(points: Iterable<Pt>, pad = 0): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const p of points) {
    if (p.x < x0) x0 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.x > x1) x1 = p.x;
    if (p.y > y1) y1 = p.y;
  }
  if (!isFinite(x0)) return { x0: -100, y0: -100, x1: 100, y1: 100 };
  return { x0: x0 - pad, y0: y0 - pad, x1: x1 + pad, y1: y1 + pad };
}
