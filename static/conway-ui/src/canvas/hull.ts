import { polygonCentroid, polygonContains, polygonHull } from 'd3-polygon';
import type { Pt } from './layout';

export interface Blob {
  points: [number, number][]; // convex hull (unsmoothed), for hit-testing
  path: Path2D; // smoothed closed curve
  top: Pt; // anchor for the header pill
  center: Pt;
  radius: number;
}

const DIRS = 24;
const COS = Array.from({ length: DIRS }, (_, i) => Math.cos((i / DIRS) * Math.PI * 2));
const SIN = Array.from({ length: DIRS }, (_, i) => Math.sin((i / DIRS) * Math.PI * 2));

/**
 * Organic team membrane: convex hull of padded node circles,
 * smoothed with a closed centripetal-ish Catmull-Rom spline.
 */
export function buildBlob(circles: { x: number; y: number; r: number }[], pad: number): Blob | null {
  if (!circles.length) return null;
  const pts: [number, number][] = [];
  for (const c of circles) {
    const rr = c.r + pad;
    for (let i = 0; i < DIRS; i++) pts.push([c.x + COS[i] * rr, c.y + SIN[i] * rr]);
  }
  const hull = polygonHull(pts);
  if (!hull || hull.length < 3) return null;
  const path = catmullRomClosed(chaikin(chaikin(hull)), 0.5);
  let topY = Infinity;
  let sumX = 0;
  for (const [, y] of hull) if (y < topY) topY = y;
  const c = polygonCentroid(hull);
  for (const [x] of hull) sumX += x;
  let radius = 0;
  for (const [x, y] of hull) radius = Math.max(radius, Math.hypot(x - c[0], y - c[1]));
  return { points: hull, path, top: { x: c[0], y: topY }, center: { x: c[0], y: c[1] }, radius };
}

export function blobContains(b: Blob, x: number, y: number): boolean {
  return polygonContains(b.points, [x, y]);
}

function catmullRomClosed(pts: [number, number][], tension: number): Path2D {
  const p = new Path2D();
  const n = pts.length;
  const k = tension / 3;
  p.moveTo(pts[0][0], pts[0][1]);
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const p3 = pts[(i + 2) % n];
    const c1x = p1[0] + (p2[0] - p0[0]) * k;
    const c1y = p1[1] + (p2[1] - p0[1]) * k;
    const c2x = p2[0] - (p3[0] - p1[0]) * k;
    const c2y = p2[1] - (p3[1] - p1[1]) * k;
    p.bezierCurveTo(c1x, c1y, c2x, c2y, p2[0], p2[1]);
  }
  p.closePath();
  return p;
}

/** Chaikin corner cutting: rounds the hull into an organic membrane. */
function chaikin(pts: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    out.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]]);
    out.push([0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]]);
  }
  return out;
}
