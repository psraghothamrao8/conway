/**
 * Conway canvas scene. Canvas 2D, one render loop on the shared clock, camera in a field
 * (never React state). React only renders the HUD around it.
 */
import { applyMoves, baselineAssignment, modelOf, type Assignment, type Model, type Move, type Snapshot } from '@engine';
import { clock, clamp01, ease, springAt, springSettle } from '../lib/clock';
import { PALETTES, NATURAL_HUES_DARK, NATURAL_HUES_LIGHT, mix, rgba, teamColor, type Palette } from '../lib/theme';
import { bus, getState, subscribe, type AppState, type SceneEvent } from '../lib/store';
import * as actions from '../lib/actions';
import { boundsOf, clusterLayout, orgLayout, PERSON_R, MANAGER_R, SERVICE_R, teamSlots, type Pt } from './layout';
import { blobContains, buildBlob, type Blob } from './hull';

type NodeKind = 'person' | 'service' | 'leader';

interface SNode {
  id: string;
  kind: NodeKind;
  idx: number;
  r: number;
  x: number;
  y: number;
  sx: number;
  sy: number;
  tx: number;
  ty: number;
  cx: number;
  cy: number;
  delay: number;
  alpha: number;
  alphaFrom: number;
  alphaTo: number;
  name: string;
  alias: string;
  initials: string;
  baseColor: string;
  isManager: boolean;
  keyHolder: boolean;
  orphan: boolean;
  group: number;
  baseTeamId: string;
}

interface SEdge {
  a: SNode;
  b: SNode;
  w: number;
  rank: number;
  width: number;
  sign: number;
  crossFrom: boolean;
  crossTo: boolean;
  handoff: boolean;
  revealAt: number;
}

interface Group {
  id: string;
  name: string;
  color: string;
  natural: boolean;
  members: SNode[];
  blob: Blob | null;
  size: number;
  load: number;
  breach: boolean;
  anchor: Pt;
}

interface Display {
  kind: 'org' | 'teams' | 'natural';
  key: string;
  assign: Assignment | null;
  groups: Group[];
  pos: Map<string, Pt>;
}

type MorphKind = 'bloom' | 'org-reveal' | 'to-org' | 'louvain' | 'relayout' | 'crossfade';

interface Transition {
  kind: MorphKind;
  t0: number;
  dur: number;
  from: Display | null;
  ghostBlobs: { blob: Blob; color: string }[];
}

interface Effect {
  kind: 'ring' | 'arc' | 'trail' | 'handover' | 'flash';
  t0: number;
  dur: number;
  x: number;
  y: number;
  x2?: number;
  y2?: number;
  nodeId?: string;
  color: string;
  r0?: number;
  r1?: number;
  pending?: boolean;
}

interface DragState {
  node: SNode;
  startX: number;
  startY: number;
  homeX: number;
  homeY: number;
  homeGroup: number;
  active: boolean;
  target: number;
  targetAt: number;
  detachAt: number;
  stretch: number;
  auto?: { t0: number; dur: number; to: Pt; resolve: () => void; from: Pt };
  lastPreview: number;
  previewTarget: number;
}

const INSET = { top: 140, bottom: 150, left: 40, right: 40, drawer: 392 + 24 };
const CIPHER = 'ABCDEFGHJKLMNPQRSTUVWXYZ0123456789#$%&';

export class Scene {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  dpr = 1;
  W = 800;
  H = 600;
  cam = { x: 0, y: 0, k: 1 };
  camAnim: { from: { x: number; y: number; k: number }; to: { x: number; y: number; k: number }; t0: number; dur: number } | null = null;
  view = { vx: 400, vy: 300 };
  viewAnim: { from: number; to: number; t0: number } | null = null;

  snap: Snapshot | null = null;
  model: Model | null = null;
  nodes: SNode[] = [];
  byId = new Map<string, SNode>();
  edges: SEdge[] = [];
  slots = new Map<string, Pt>();
  orgPos = new Map<string, Pt>();
  baselinePos = new Map<string, Pt>();
  scenarioPos = new Map<string, Pt>();
  display: Display | null = null;
  trans: Transition | null = null;
  effects: Effect[] = [];
  drag: DragState | null = null;
  hover: { kind: 'node'; node: SNode } | { kind: 'edge'; edge: SEdge } | { kind: 'group'; group: Group } | null = null;
  pan: { x: number; y: number; cx: number; cy: number; moved: boolean } | null = null;
  highlight: Set<SNode> | null = null;
  highlightEdges: Set<SEdge> | null = null;
  highlightGroup: string | null = null;
  pinned = new Set<string>();
  dirty = true;
  lastDraw = 0;
  prev: AppState;
  unsub: (() => void)[] = [];
  pal: Palette = PALETTES.light;
  resizeObs: ResizeObserver;
  storyActive = false;
  dropAnim = { group: -1, t0: 0 };

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.prev = getState();
    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(canvas.parentElement!);
    this.resize();
    this.unsub.push(subscribe(() => this.onState()));
    this.unsub.push(bus.on((e) => this.onEvent(e)));
    this.unsub.push(clock.subscribe((t) => this.frame(t)));
    this.bindPointer();
    this.onState(true);
  }

  destroy() {
    this.unsub.forEach((u) => u());
    this.resizeObs.disconnect();
  }

  // ---------------------------------------------------------------- sizing & camera

  resize() {
    const el = this.canvas.parentElement!;
    // Layout size (clientWidth/Height), not getBoundingClientRect: an ancestor CSS transform
    // (the video camera rig) must never resize the canvas.
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.W = Math.max(320, el.clientWidth);
    this.H = Math.max(240, el.clientHeight);
    this.canvas.width = Math.round(this.W * this.dpr);
    this.canvas.height = Math.round(this.H * this.dpr);
    this.canvas.style.width = `${this.W}px`;
    this.canvas.style.height = `${this.H}px`;
    this.view = this.viewCenter(getState().drawer != null);
    this.dirty = true;
    clock.wake();
  }

  get insets() {
    const short = this.H < 680;
    return { top: short ? 104 : INSET.top, bottom: short ? 128 : INSET.bottom };
  }

  viewCenter(drawer: boolean) {
    const right = drawer ? INSET.drawer : INSET.right;
    const ins = this.insets;
    return { vx: INSET.left + (this.W - INSET.left - right) / 2, vy: ins.top + (this.H - ins.top - ins.bottom) / 2 };
  }

  toScreen(x: number, y: number): Pt {
    return { x: (x - this.cam.x) * this.cam.k + this.view.vx, y: (y - this.cam.y) * this.cam.k + this.view.vy };
  }
  toWorld(sx: number, sy: number): Pt {
    return { x: (sx - this.view.vx) / this.cam.k + this.cam.x, y: (sy - this.view.vy) / this.cam.k + this.cam.y };
  }

  fitTarget(pos: Iterable<Pt>, drawer = getState().drawer != null) {
    const b = boundsOf(pos, 70);
    const right = drawer ? INSET.drawer : INSET.right;
    const ins = this.insets;
    const bottom = getState().story ? ins.bottom + 96 : ins.bottom;
    const aw = this.W - INSET.left - right;
    const ah = this.H - ins.top - bottom;
    const k = Math.max(0.35, Math.min(1.35, Math.min(aw / (b.x1 - b.x0), ah / (b.y1 - b.y0))));
    return { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 + (bottom - ins.bottom) / 2 / k, k };
  }

  animateCamera(to: { x: number; y: number; k: number }, dur = 700) {
    if (getState().reducedMotion) dur = Math.min(dur, 120);
    this.camAnim = { from: { ...this.cam }, to, t0: clock.now(), dur };
    clock.wake();
  }

  fit(animate = true) {
    const pts = this.nodes.filter((n) => n.alphaTo > 0.05).map((n) => ({ x: n.tx, y: n.ty }));
    const to = this.fitTarget(pts);
    if (animate) this.animateCamera(to, 650);
    else {
      this.cam = to;
      this.dirty = true;
    }
  }

  // ---------------------------------------------------------------- state sync

  onState(initial = false) {
    const s = getState();
    const p = this.prev;
    this.prev = s;
    if (s.theme !== p.theme || initial) this.pal = PALETTES[s.theme];
    if (s.snap !== this.snap) {
      if (s.snap) this.load(s.snap);
      return;
    }
    if (!this.snap) return;
    if (s.lens !== p.lens || s.natural !== p.natural) {
      this.toLens(s.lens, p.lens);
    } else if (s.moves !== p.moves && (s.lens === 'current' || s.lens === 'diff')) {
      this.relayout();
    } else if (s.moves !== p.moves) {
      // keep scenario positions fresh even when not visible
      this.scenarioPos = this.layoutScenario(s.moves, this.scenarioPos);
    }
    if (s.drawer != null !== (p.drawer != null)) {
      const to = this.viewCenter(s.drawer != null).vx;
      this.viewAnim = { from: this.view.vx, to, t0: clock.now() };
    }
    if (!!s.story !== !!p.story && !this.trans) this.fit(true);
    if (s.hoverDial !== p.hoverDial || s.metrics !== p.metrics || s.selection !== p.selection) this.computeHighlight();
    if (s.selection !== p.selection && s.selection?.type === 'edge') this.spotlightCamera(s.selection.a, s.selection.b);
    if (s.metrics !== p.metrics) this.refreshOrphans();
    if (s.focusId !== p.focusId && s.focusId) this.ensureVisible(s.focusId);
    this.dirty = true;
    clock.wake();
  }

  load(snap: Snapshot) {
    this.snap = snap;
    this.model = modelOf(snap);
    const m = this.model;
    const s = getState();
    this.slots = teamSlots(snap);
    this.orgPos = orgLayout(snap);
    const teamColorOf = new Map(snap.teams.map((t) => [t.id, t.color]));

    // runbook key holders: sole bus-factor holder of ≥ 4 runbooks
    const sole = new Map<string, number>();
    for (const a of snap.artifacts) {
      if (a.kind !== 'runbook') continue;
      const tot = a.authors.reduce((x, y) => x + y[1], 0);
      const top = a.authors.slice().sort((x, y) => y[1] - x[1])[0];
      if (top && top[1] >= 0.5 * tot) sole.set(top[0], (sole.get(top[0]) ?? 0) + 1);
    }

    const nodes: SNode[] = [];
    const mk = (n: Partial<SNode> & Pick<SNode, 'id' | 'kind' | 'idx' | 'r'>): SNode => ({
      x: 0,
      y: 0,
      sx: 0,
      sy: 0,
      tx: 0,
      ty: 0,
      cx: 0,
      cy: 0,
      delay: 0,
      alpha: 0,
      alphaFrom: 0,
      alphaTo: 1,
      name: '',
      alias: '',
      initials: '',
      baseColor: '#475569',
      isManager: false,
      keyHolder: false,
      orphan: false,
      group: -1,
      baseTeamId: '',
      ...n,
    });
    m.people.forEach((p, i) =>
      nodes.push(
        mk({
          id: p.id,
          kind: 'person',
          idx: i,
          r: p.isManager ? MANAGER_R : PERSON_R,
          name: p.name,
          alias: p.alias,
          initials: initials(p.name),
          baseColor: teamColorOf.get(p.teamId) ?? '#475569',
          isManager: !!p.isManager,
          keyHolder: (sole.get(p.id) ?? 0) >= 4,
          baseTeamId: p.teamId,
        }),
      ),
    );
    m.services.forEach((sv, i) =>
      nodes.push(
        mk({
          id: `svc:${sv.id}`,
          kind: 'service',
          idx: i,
          r: SERVICE_R,
          name: sv.name,
          alias: sv.name,
          initials: abbr(sv.name),
          baseColor: teamColorOf.get(sv.teamId) ?? '#475569',
          baseTeamId: sv.teamId,
        }),
      ),
    );
    if (snap.leader)
      nodes.push(mk({ id: snap.leader.id, kind: 'leader', idx: -1, r: 14, name: snap.leader.name, alias: 'VP-001', initials: initials(snap.leader.name), baseColor: '#172B4D', isManager: true }));
    this.nodes = nodes;
    this.byId = new Map(nodes.map((n) => [n.id, n]));

    // edges
    let maxW = 0;
    for (const e of snap.edges) maxW = Math.max(maxW, e.w);
    const sorted = snap.edges.slice().sort((a, b) => a.w - b.w);
    const rankOf = new Map(sorted.map((e, i) => [e, i / Math.max(1, sorted.length - 1)]));
    this.edges = snap.edges
      .filter((e) => this.byId.has(e.a) && this.byId.has(e.b))
      .map((e) => ({
        a: this.byId.get(e.a)!,
        b: this.byId.get(e.b)!,
        w: e.w,
        rank: rankOf.get(e)!,
        width: 1.4 + 3.6 * (Math.log1p(e.w) / Math.log1p(maxW)),
        sign: e.a < e.b ? 1 : -1,
        crossFrom: false,
        crossTo: false,
        handoff: e.by.handoff > 0,
        revealAt: 0,
      }));
    // heaviest edges draw first during bloom
    const byW = this.edges.slice().sort((a, b) => b.w - a.w);
    byW.forEach((e, i) => (e.revealAt = 120 + (i / byW.length) * 420));

    this.baselinePos = clusterLayout(m, baselineAssignment(m), (t) => this.slotOfTeamIdx(baselineAssignment(m), t));
    this.scenarioPos = s.moves.length ? this.layoutScenario(s.moves, this.baselinePos) : this.baselinePos;
    this.display = null;
    this.trans = null;
    this.effects = [];
    this.toLens(s.lens, null, true);
    this.refreshOrphans();
    this.computeHighlight();
  }

  slotOfTeamIdx(a: Assignment, t: number): Pt {
    const id = a.teamIds[t];
    return this.slots.get(id) ?? { x: 0, y: 0 };
  }

  layoutScenario(moves: Move[], prev?: Map<string, Pt>): Map<string, Pt> {
    const m = this.model!;
    if (!moves.length) return this.baselinePos;
    const a = applyMoves(m, baselineAssignment(m), moves);
    return clusterLayout(m, a, (t) => this.slotOfTeamIdx(a, t), prev ?? this.baselinePos, 260);
  }

  buildDisplay(lens: AppState['lens']): Display {
    const s = getState();
    const m = this.model!;
    const snap = this.snap!;
    const theme = s.theme;
    if (lens === 'org') return { kind: 'org', key: 'org', assign: null, groups: [], pos: this.orgPos };
    if (lens === 'natural' && s.natural) {
      const a = s.natural.assignment;
      const hues = theme === 'dark' ? NATURAL_HUES_DARK : NATURAL_HUES_LIGHT;
      const anchorOf = (t: number) => this.slots.get(s.natural!.clusters[t]?.nearestTeamId) ?? { x: 0, y: 0 };
      const pos = clusterLayout(m, a, anchorOf, this.scenarioPos, 300);
      const groups = s.natural.clusters.map((c, i) => ({
        id: c.id,
        name: c.name,
        color: hues[i % hues.length],
        natural: true,
        members: [],
        blob: null,
        size: c.members.length,
        load: s.natural!.metrics.loads[c.id] ?? 0,
        breach: (s.natural!.metrics.loads[c.id] ?? 0) > 0.8,
        anchor: anchorOf(i),
      }));
      return { kind: 'natural', key: 'natural', assign: a, groups, pos };
    }
    const a = applyMoves(m, baselineAssignment(m), s.moves);
    const met = s.metrics!;
    const groups = a.teamIds.map((id, i) => {
      const team = snap.teams.find((t) => t.id === id)!;
      return {
        id,
        name: team.name,
        color: teamColor(team.color, theme),
        natural: false,
        members: [],
        blob: null,
        size: met.sizes[id] ?? 0,
        load: met.loads[id] ?? 0,
        breach: (met.loads[id] ?? 0) > 0.8,
        anchor: this.slotOfTeamIdx(a, i),
      };
    });
    return { kind: 'teams', key: 'teams', assign: a, groups, pos: this.scenarioPos };
  }

  assignGroups(d: Display) {
    for (const n of this.nodes) n.group = -1;
    if (!d.assign) return;
    for (const g of d.groups) g.members = [];
    for (const n of this.nodes) {
      if (n.kind === 'person') n.group = d.assign.person[n.idx];
      else if (n.kind === 'service') n.group = d.assign.service[n.idx];
      if (n.group >= 0 && d.groups[n.group]) d.groups[n.group].members.push(n);
    }
  }

  crossIn(d: Display | null, e: SEdge): boolean {
    if (!d || !d.assign) return false;
    return d.assign.person[e.a.idx] !== d.assign.person[e.b.idx];
  }

  toLens(lens: AppState['lens'], prevLens: AppState['lens'] | null, initial = false) {
    const s = getState();
    if (lens === 'current' || lens === 'diff') this.scenarioPos = this.layoutScenario(s.moves, this.scenarioPos);
    const next = this.buildDisplay(lens);
    const prev = this.display;
    let kind: MorphKind = 'relayout';
    if (initial || !prev) kind = 'bloom';
    else if (prev.kind === 'org' && next.kind !== 'org') kind = 'org-reveal';
    else if (next.kind === 'org') kind = 'to-org';
    else if (prev.kind !== next.kind) kind = 'louvain';
    if (s.reducedMotion && kind !== 'bloom') kind = 'crossfade';
    this.startTransition(prev, next, kind);
    if (prevLens === 'natural' || lens === 'natural' || kind === 'org-reveal' || kind === 'to-org' || kind === 'bloom') {
      const pts = this.nodes.filter((n) => n.alphaTo > 0.05).map((n) => ({ x: n.tx, y: n.ty }));
      const to = this.fitTarget(pts);
      if (kind === 'bloom') this.cam = to;
      else this.animateCamera(to, kind === 'org-reveal' ? 1100 : 820);
    }
  }

  relayout() {
    const s = getState();
    this.scenarioPos = this.layoutScenario(s.moves, this.scenarioPos);
    const next = this.buildDisplay(s.lens);
    this.startTransition(this.display, next, s.reducedMotion ? 'crossfade' : 'relayout');
  }

  startTransition(from: Display | null, to: Display, kind: MorphKind) {
    const now = clock.now();
    const s = getState();
    const ghostBlobs: { blob: Blob; color: string }[] = [];
    if (from && (kind === 'louvain' || kind === 'to-org' || kind === 'crossfade') && from.kind !== 'org' && from.kind !== to.kind) {
      for (const g of from.groups) if (g.blob) ghostBlobs.push({ blob: g.blob, color: g.color });
    }
    // edge crossness before/after
    for (const e of this.edges) {
      e.crossFrom = from ? this.crossIn(from, e) : this.crossIn(to, e);
      e.crossTo = this.crossIn(to, e);
    }
    this.assignGroups(to);
    const dur =
      kind === 'bloom' ? 650 : kind === 'org-reveal' ? 1100 : kind === 'to-org' ? 760 : kind === 'louvain' ? 820 : kind === 'crossfade' ? 120 : springSettle(220, 24);
    let order = 0;
    const sortedForStagger = this.nodes.slice().sort((a, b) => (to.pos.get(a.id)?.x ?? 0) - (to.pos.get(b.id)?.x ?? 0));
    const rank = new Map(sortedForStagger.map((n, i) => [n, i]));
    for (const n of this.nodes) {
      const target = to.pos.get(n.id);
      const visible =
        n.kind === 'leader' ? to.kind === 'org' : n.kind === 'service' ? to.kind !== 'org' && s.layers.showServices : true;
      n.alphaFrom = n.alpha;
      n.alphaTo = visible ? 1 : 0;
      if (!target) {
        n.sx = n.x;
        n.sy = n.y;
        n.tx = n.x;
        n.ty = n.y;
        n.cx = n.x;
        n.cy = n.y;
        continue;
      }
      if (kind === 'bloom') {
        const g = n.group >= 0 ? to.groups[n.group]?.anchor : null;
        const c = g ?? target;
        n.sx = c.x + (target.x - c.x) * 0.15;
        n.sy = c.y + (target.y - c.y) * 0.15;
        n.alphaFrom = 0;
        n.delay = (order++ % 60) * 12;
      } else {
        n.sx = n.x;
        n.sy = n.y;
        n.delay = kind === 'org-reveal' ? (rank.get(n)! / this.nodes.length) * 260 : kind === 'louvain' ? (rank.get(n)! / this.nodes.length) * 140 : 0;
        if (n === this.drag?.node && kind === 'relayout') {
          n.sx = n.x;
          n.sy = n.y;
        }
      }
      n.tx = target.x;
      n.ty = target.y;
      // curved path: perpendicular offset proportional to travel
      const dx = n.tx - n.sx;
      const dy = n.ty - n.sy;
      const len = Math.hypot(dx, dy);
      const bend = kind === 'louvain' || kind === 'org-reveal' ? 0.22 : kind === 'relayout' ? 0.12 : 0.08;
      const sgn = hashSign(n.id);
      n.cx = (n.sx + n.tx) / 2 - (dy / (len || 1)) * len * bend * sgn;
      n.cy = (n.sy + n.ty) / 2 + (dx / (len || 1)) * len * bend * sgn;
    }
    this.trans = { kind, t0: now, dur, from, ghostBlobs };
    this.display = to;
    // pending trails pick up their destinations now
    for (const fx of this.effects) {
      if (fx.pending && fx.nodeId) {
        const n = this.byId.get(fx.nodeId);
        if (n) {
          fx.x2 = n.tx;
          fx.y2 = n.ty;
          fx.pending = false;
        }
      }
    }
    this.dirty = true;
    clock.wake();
  }

  refreshOrphans() {
    const s = getState();
    if (!s.metrics) return;
    const orph = new Set(s.metrics.orphanIds);
    const svcOrph = new Set<string>();
    for (const a of this.snap?.artifacts ?? []) if (orph.has(a.id)) svcOrph.add(`svc:${a.serviceId}`);
    for (const n of this.nodes) if (n.kind === 'service') n.orphan = svcOrph.has(n.id);
    if (this.display?.kind === 'teams') {
      for (const g of this.display.groups) {
        g.size = s.metrics.sizes[g.id] ?? 0;
        g.load = s.metrics.loads[g.id] ?? 0;
        g.breach = g.load > 0.8;
      }
    }
  }

  computeHighlight() {
    const s = getState();
    this.highlight = null;
    this.highlightEdges = null;
    this.highlightGroup = null;
    const d = this.display;
    if (!d || !this.snap) return;
    if (s.selection?.type === 'edge') {
      const sel = s.selection;
      const e = this.edges.find((x) => (x.a.id === sel.a && x.b.id === sel.b) || (x.a.id === sel.b && x.b.id === sel.a));
      if (e) {
        this.highlight = new Set([e.a, e.b]);
        this.highlightEdges = new Set([e]);
      }
      return;
    }
    if (!s.hoverDial || d.kind === 'org') return;
    const hl = new Set<SNode>();
    const he = new Set<SEdge>();
    if (s.hoverDial === 'handoffs' || s.hoverDial === 'coupling') {
      for (const e of this.edges)
        if (e.crossTo && (s.hoverDial === 'coupling' || e.handoff)) {
          he.add(e);
          hl.add(e.a);
          hl.add(e.b);
        }
    } else if (s.hoverDial === 'orphaned') {
      const orph = new Set(s.metrics?.orphanIds ?? []);
      for (const a of this.snap.artifacts) {
        if (!orph.has(a.id)) continue;
        const svc = this.byId.get(`svc:${a.serviceId}`);
        if (svc) hl.add(svc);
        const top = a.authors.slice().sort((x, y) => y[1] - x[1])[0];
        const p = top && this.byId.get(top[0]);
        if (p) hl.add(p);
      }
    } else if (s.hoverDial === 'load') {
      const peak = s.lens === 'natural' ? s.natural?.metrics.peakTeamId : s.metrics?.peakTeamId;
      if (peak) {
        this.highlightGroup = peak;
        const gi = d.groups.findIndex((g) => g.id === peak);
        for (const n of this.nodes) if (n.group === gi) hl.add(n);
      }
    }
    this.highlight = hl;
    this.highlightEdges = he;
  }

  spotlightCamera(a: string, b: string) {
    const na = this.byId.get(a);
    const nb = this.byId.get(b);
    if (!na || !nb) return;
    this.animateCamera({ x: (na.tx + nb.tx) / 2, y: (na.ty + nb.ty) / 2, k: this.cam.k }, 380);
  }

  ensureVisible(id: string) {
    const n = this.byId.get(id);
    if (!n) return;
    const p = this.toScreen(n.x, n.y);
    if (p.x < 60 || p.y < 80 || p.x > this.W - 60 || p.y > this.H - 160) this.animateCamera({ x: n.x, y: n.y, k: this.cam.k }, 380);
  }

  // ---------------------------------------------------------------- events

  onEvent(e: SceneEvent) {
    const now = clock.now();
    const reduced = getState().reducedMotion;
    switch (e.type) {
      case 'shockwave': {
        const person = this.byId.get(e.personId);
        const svcIds = new Set(e.artifactIds.map((id) => `svc:${this.snap!.artifacts.find((a) => a.id === id)?.serviceId}`));
        for (const sid of svcIds) {
          const sn = this.byId.get(sid);
          if (!sn) continue;
          if (!reduced) {
            this.effects.push({ kind: 'ring', t0: now, dur: 600, x: sn.tx, y: sn.ty, color: this.pal.coral, r0: 18, r1: 64, nodeId: sn.id });
            this.effects.push({ kind: 'ring', t0: now + 160, dur: 600, x: sn.tx, y: sn.ty, color: this.pal.coral, r0: 18, r1: 64, nodeId: sn.id });
          }
          if (person) this.effects.push({ kind: 'arc', t0: now + 120, dur: 3200, x: sn.tx, y: sn.ty, x2: person.tx, y2: person.ty, nodeId: person.id, color: this.pal.coral });
        }
        break;
      }
      case 'trail': {
        const n = this.byId.get(e.fromId);
        if (!n) break;
        if (e.kind === 'handover' && e.toId) {
          const to = this.byId.get(e.toId);
          if (to) this.effects.push({ kind: 'handover', t0: now, dur: 1300, x: n.x, y: n.y, x2: to.x, y2: to.y, color: this.pal.violet });
        } else this.effects.push({ kind: 'trail', t0: now, dur: 1300, x: n.x, y: n.y, nodeId: n.id, color: this.pal.violet, pending: true });
        break;
      }
      case 'fit':
        this.fit(e.animate !== false);
        break;
      case 'zoom': {
        const k = Math.max(0.35, Math.min(2.6, this.cam.k * e.factor));
        this.animateCamera({ x: this.cam.x, y: this.cam.y, k }, 260);
        break;
      }
      case 'focusTeam': {
        const g = this.display?.groups.find((x) => x.id === e.teamId);
        if (g?.blob) this.animateCamera({ x: g.blob.center.x, y: g.blob.center.y, k: Math.max(this.cam.k, 1.1) }, 500);
        break;
      }
      case 'ghostDrag': {
        const n = this.byId.get(e.personId);
        const g = this.display?.groups.findIndex((x) => x.id === e.teamId) ?? -1;
        if (!n || g < 0 || !this.display) {
          e.resolve();
          break;
        }
        const grp = this.display.groups[g];
        const c = grp.blob ? grp.blob.center : grp.anchor;
        const target = { x: c.x + 14, y: c.y + 26 };
        this.drag = {
          node: n,
          startX: n.x,
          startY: n.y,
          homeX: n.x,
          homeY: n.y,
          homeGroup: n.group,
          active: true,
          target: -1,
          targetAt: 0,
          detachAt: 0,
          stretch: 0,
          lastPreview: 0,
          previewTarget: -1,
          auto: { t0: now, dur: e.durationMs, from: { x: n.x, y: n.y }, to: target, resolve: e.resolve },
        };
        this.pinned.add(n.id);
        break;
      }
      case 'snapshot': {
        e.resolve(this.renderSnapshot(e.width, e.height));
        break;
      }
    }
    this.dirty = true;
    clock.wake();
  }

  // ---------------------------------------------------------------- pointer

  bindPointer() {
    const c = this.canvas;
    c.addEventListener('pointerdown', (ev) => this.onDown(ev));
    c.addEventListener('pointermove', (ev) => this.onMove(ev));
    c.addEventListener('pointerup', (ev) => this.onUp(ev));
    c.addEventListener('pointerleave', () => {
      if (!this.drag && !this.pan) this.setHover(null);
    });
    c.addEventListener(
      'wheel',
      (ev) => {
        ev.preventDefault();
        const rect = c.getBoundingClientRect();
        const sx = ev.clientX - rect.left;
        const sy = ev.clientY - rect.top;
        const before = this.toWorld(sx, sy);
        const k = Math.max(0.35, Math.min(2.6, this.cam.k * Math.exp(-ev.deltaY * 0.0015)));
        this.camAnim = null;
        this.cam.k = k;
        const after = this.toWorld(sx, sy);
        this.cam.x += before.x - after.x;
        this.cam.y += before.y - after.y;
        this.dirty = true;
        clock.wake();
      },
      { passive: false },
    );
  }

  local(ev: PointerEvent): Pt {
    const r = this.canvas.getBoundingClientRect();
    return { x: ev.clientX - r.left, y: ev.clientY - r.top };
  }

  hitNode(w: Pt): SNode | null {
    let best: SNode | null = null;
    let bd = Infinity;
    for (const n of this.nodes) {
      if (n.alpha < 0.3) continue;
      const d = Math.hypot(n.x - w.x, n.y - w.y);
      if (d < n.r + 5 / this.cam.k && d < bd) {
        bd = d;
        best = n;
      }
    }
    return best;
  }

  hitEdge(w: Pt): SEdge | null {
    const tol = 5 / this.cam.k + 1.5;
    let best: SEdge | null = null;
    let bd = Infinity;
    for (const e of this.edges) {
      if (!e.crossTo || this.display?.kind === 'org') continue;
      const ctl = this.ctrl(e);
      const x0 = Math.min(e.a.x, e.b.x, ctl.x) - tol;
      const x1 = Math.max(e.a.x, e.b.x, ctl.x) + tol;
      const y0 = Math.min(e.a.y, e.b.y, ctl.y) - tol;
      const y1 = Math.max(e.a.y, e.b.y, ctl.y) + tol;
      if (w.x < x0 || w.x > x1 || w.y < y0 || w.y > y1) continue;
      for (let i = 0; i <= 16; i++) {
        const t = i / 16;
        const u = 1 - t;
        const px = u * u * e.a.x + 2 * u * t * ctl.x + t * t * e.b.x;
        const py = u * u * e.a.y + 2 * u * t * ctl.y + t * t * e.b.y;
        const d = Math.hypot(px - w.x, py - w.y) - e.width / 2;
        if (d < tol && d < bd) {
          bd = d;
          best = e;
        }
      }
    }
    return best;
  }

  hitGroupHeader(sp: Pt): Group | null {
    if (!this.display) return null;
    for (const g of this.display.groups) {
      const r = (g as Group & { headerRect?: { x: number; y: number; w: number; h: number } }).headerRect;
      if (r && sp.x >= r.x && sp.x <= r.x + r.w && sp.y >= r.y && sp.y <= r.y + r.h) return g;
    }
    return null;
  }

  setHover(h: Scene['hover']) {
    const same =
      (h == null && this.hover == null) ||
      (h && this.hover && h.kind === this.hover.kind && (h as { node?: SNode }).node === (this.hover as { node?: SNode }).node && (h as { edge?: SEdge }).edge === (this.hover as { edge?: SEdge }).edge && (h as { group?: Group }).group === (this.hover as { group?: Group }).group);
    if (same) return;
    this.hover = h;
    this.canvas.style.cursor = h ? (h.kind === 'node' && this.canDrag(h.node) ? 'grab' : 'pointer') : 'default';
    this.dirty = true;
    clock.wake();
  }

  canDrag(n: SNode): boolean {
    const s = getState();
    return !s.story && (s.lens === 'current' || s.lens === 'diff') && (n.kind === 'person' || n.kind === 'service');
  }

  onDown(ev: PointerEvent) {
    const s = getState();
    if (s.story) {
      import('../story/runner').then((m) => m.stopStory());
      return;
    }
    const sp = this.local(ev);
    const w = this.toWorld(sp.x, sp.y);
    this.canvas.setPointerCapture(ev.pointerId);
    const n = this.hitNode(w);
    if (n) {
      this.drag = {
        node: n,
        startX: w.x,
        startY: w.y,
        homeX: n.x,
        homeY: n.y,
        homeGroup: n.group,
        active: false,
        target: -1,
        targetAt: 0,
        detachAt: 0,
        stretch: 0,
        lastPreview: 0,
        previewTarget: -1,
      };
      return;
    }
    this.pan = { x: sp.x, y: sp.y, cx: this.cam.x, cy: this.cam.y, moved: false };
  }

  onMove(ev: PointerEvent) {
    const sp = this.local(ev);
    const w = this.toWorld(sp.x, sp.y);
    if (this.drag && !this.drag.auto) {
      const d = this.drag;
      if (!d.active && Math.hypot(w.x - d.startX, w.y - d.startY) * this.cam.k > 4 && this.canDrag(d.node)) {
        d.active = true;
        this.canvas.style.cursor = 'grabbing';
      }
      if (d.active) this.dragTo(w);
      return;
    }
    if (this.pan) {
      const dx = sp.x - this.pan.x;
      const dy = sp.y - this.pan.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) this.pan.moved = true;
      this.camAnim = null;
      this.cam.x = this.pan.cx - dx / this.cam.k;
      this.cam.y = this.pan.cy - dy / this.cam.k;
      this.dirty = true;
      clock.wake();
      return;
    }
    const n = this.hitNode(w);
    if (n) return this.setHover({ kind: 'node', node: n });
    const g = this.hitGroupHeader(sp);
    if (g) return this.setHover({ kind: 'group', group: g });
    const e = this.hitEdge(w);
    if (e) return this.setHover({ kind: 'edge', edge: e });
    this.setHover(null);
  }

  onUp(ev: PointerEvent) {
    const sp = this.local(ev);
    const w = this.toWorld(sp.x, sp.y);
    try {
      this.canvas.releasePointerCapture(ev.pointerId);
    } catch {
      /* ignore */
    }
    if (this.drag && !this.drag.auto) {
      const d = this.drag;
      if (d.active) this.drop();
      else {
        actions.select({ type: 'node', id: d.node.id });
        this.drag = null;
      }
      this.canvas.style.cursor = 'grab';
      return;
    }
    if (this.pan) {
      const moved = this.pan.moved;
      this.pan = null;
      if (moved) return;
      const g = this.hitGroupHeader(sp);
      if (g) {
        actions.select({ type: 'team', id: g.id });
        return;
      }
      const e = this.hitEdge(w);
      if (e) {
        actions.select({ type: 'edge', a: e.a.id, b: e.b.id });
        return;
      }
      if (getState().selection) actions.select(null);
      if (getState().moveMenu) actions.select(null);
    }
  }

  dragTo(w: Pt) {
    const d = this.drag!;
    const n = d.node;
    n.x = w.x;
    n.y = w.y;
    n.tx = w.x;
    n.ty = w.y;
    const now = clock.now();
    // find target membrane
    let target = -1;
    const groups = this.display?.groups ?? [];
    for (let i = 0; i < groups.length; i++) {
      if (i === d.homeGroup) continue;
      const g = groups[i];
      if (g.blob && (blobContains(g.blob, w.x, w.y) || Math.hypot(g.blob.center.x - w.x, g.blob.center.y - w.y) < g.blob.radius * 0.8)) {
        target = i;
        break;
      }
      if (!g.blob && Math.hypot(g.anchor.x - w.x, g.anchor.y - w.y) < 70) {
        target = i;
        break;
      }
    }
    if (target !== d.target) {
      d.target = target;
      d.targetAt = now;
      this.dropAnim = { group: target, t0: now };
    }
    const dist = Math.hypot(w.x - d.homeX, w.y - d.homeY);
    if (!d.detachAt && (dist > 150 || target >= 0)) d.detachAt = now;
    if (!d.detachAt) d.stretch = Math.min(48, dist);
    // ghost needles (throttled to 15 Hz)
    if (d.previewTarget !== target && now - d.lastPreview > 66) {
      d.previewTarget = target;
      d.lastPreview = now;
      actions.previewMove(target >= 0 ? this.moveFor(n, groups[target].id) : null);
    }
    this.dirty = true;
    clock.wake();
  }

  moveFor(n: SNode, teamId: string): Move {
    return n.kind === 'service' ? { type: 'service', serviceId: n.id.slice(4), to: teamId } : { type: 'person', personId: n.id, to: teamId };
  }

  drop() {
    const d = this.drag!;
    const groups = this.display?.groups ?? [];
    const n = d.node;
    this.drag = null;
    actions.previewMove(null);
    this.dropAnim = { group: -1, t0: clock.now() };
    if (d.target >= 0) {
      const mv = this.moveFor(n, groups[d.target].id);
      actions.applyMove(mv);
      if (getState().coach === 1) actions.advanceCoach(2);
    } else {
      // spring home
      this.relayout();
    }
    d.auto?.resolve();
    this.dirty = true;
    clock.wake();
  }

  // ---------------------------------------------------------------- frame

  frame(now: number): boolean {
    let busy = false;
    // camera
    if (this.camAnim) {
      const p = clamp01((now - this.camAnim.t0) / this.camAnim.dur);
      const e = ease.inOutCubic(p);
      const f = this.camAnim.from;
      const t = this.camAnim.to;
      this.cam = { x: f.x + (t.x - f.x) * e, y: f.y + (t.y - f.y) * e, k: f.k * Math.pow(t.k / f.k, e) };
      if (p >= 1) this.camAnim = null;
      busy = true;
      this.dirty = true;
    }
    if (this.viewAnim) {
      const p = clamp01((now - this.viewAnim.t0) / 320);
      const e = ease.standard(p);
      this.view.vx = this.viewAnim.from + (this.viewAnim.to - this.viewAnim.from) * e;
      this.view.vy = this.viewCenter(getState().drawer != null).vy;
      if (p >= 1) this.viewAnim = null;
      busy = true;
      this.dirty = true;
    }
    // node morph
    if (this.trans) {
      const tr = this.trans;
      let done = true;
      for (const n of this.nodes) {
        if (this.drag?.node === n && this.drag.active) continue;
        const el = now - tr.t0 - n.delay;
        let p: number;
        if (tr.kind === 'relayout' || tr.kind === 'bloom') {
          p = el <= 0 ? 0 : springAt(tr.kind === 'bloom' ? 220 : 220, 24, el);
          if (el < springSettle(220, 24)) done = false;
        } else {
          const raw = clamp01(el / tr.dur);
          p = tr.kind === 'louvain' ? ease.morph(raw) : tr.kind === 'crossfade' ? (raw < 0.5 ? 0 : 1) : tr.kind === 'org-reveal' ? (el <= 0 ? 0 : springAt(70, 14, el)) : ease.inOutCubic(raw);
          if (raw < 1) done = false;
        }
        const u = 1 - p;
        n.x = u * u * n.sx + 2 * u * p * n.cx + p * p * n.tx;
        n.y = u * u * n.sy + 2 * u * p * n.cy + p * p * n.ty;
        const ap = tr.kind === 'bloom' ? clamp01(el / 260) : clamp01((now - tr.t0) / Math.max(120, tr.dur * 0.6));
        n.alpha = n.alphaFrom + (n.alphaTo - n.alphaFrom) * ap;
      }
      if (now - tr.t0 > tr.dur + 900) done = done && true;
      if (done && now - tr.t0 > tr.dur) {
        for (const n of this.nodes) {
          if (this.drag?.node === n && this.drag.active) continue;
          n.x = n.tx;
          n.y = n.ty;
          n.alpha = n.alphaTo;
        }
        this.trans = null;
      }
      busy = true;
      this.dirty = true;
    }
    // auto drag (Story Mode ghost-drag)
    if (this.drag?.auto) {
      const d = this.drag;
      const a = d.auto!;
      const p = clamp01((now - a.t0) / a.dur);
      const e = ease.inOutCubic(p);
      const mx = (a.from.x + a.to.x) / 2;
      const my = Math.min(a.from.y, a.to.y) - 60;
      const u = 1 - e;
      this.dragTo({ x: u * u * a.from.x + 2 * u * e * mx + e * e * a.to.x, y: u * u * a.from.y + 2 * u * e * my + e * e * a.to.y });
      if (p >= 1) {
        const resolve = a.resolve;
        d.auto = undefined;
        this.drop();
        this.pinned.delete(d.node.id);
        resolve();
      }
      busy = true;
    }
    if (this.drag?.active) busy = true;
    // effects
    if (this.effects.length) {
      this.effects = this.effects.filter((fx) => now - fx.t0 < fx.dur);
      busy = busy || this.effects.length > 0;
      this.dirty = true;
    }
    const s = getState();
    // cipher wave + transient label reveal
    if (now - s.anonymiseAt < 2600) {
      busy = true;
      this.dirty = true;
    }
    if (s.story || s.pulse || s.publish.stage === 'publishing') busy = true;
    // ambient friction flow pulses at ~30 fps
    const ambient = s.layers.flow && !s.reducedMotion && this.display?.kind === 'teams';
    if (this.dirty || (ambient && now - this.lastDraw > 33)) {
      this.draw(this.ctx, this.W, this.H, this.dpr, now, false);
      this.lastDraw = now;
      this.dirty = false;
    }
    return busy || ambient;
  }

  // ---------------------------------------------------------------- drawing

  ctrl(e: SEdge): Pt {
    const mx = (e.a.x + e.b.x) / 2;
    const my = (e.a.y + e.b.y) / 2;
    const dx = e.b.x - e.a.x;
    const dy = e.b.y - e.a.y;
    const bend = 0.16 * e.sign;
    return { x: mx - dy * bend, y: my + dx * bend };
  }

  renderSnapshot(w: number, h: number): string {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { alpha: false })!;
    const savedCam = this.cam;
    const savedView = this.view;
    const pts = this.nodes.filter((n) => n.alpha > 0.05).map((n) => ({ x: n.x, y: n.y }));
    const b = boundsOf(pts, 90);
    const k = Math.min(w / (b.x1 - b.x0), h / (b.y1 - b.y0));
    this.cam = { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2, k };
    this.view = { vx: w / 2, vy: h / 2 };
    this.draw(ctx, w, h, 1, clock.now(), true);
    this.cam = savedCam;
    this.view = savedView;
    this.dirty = true;
    return c.toDataURL('image/png');
  }

  draw(ctx: CanvasRenderingContext2D, W: number, H: number, dpr: number, now: number, snapshot: boolean) {
    const s = getState();
    const pal = this.pal;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = pal.canvas;
    ctx.fillRect(0, 0, W, H);
    this.drawGrid(ctx, W, H);
    if (!this.display) return;
    const k = this.cam.k;
    ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * (this.view.vx - this.cam.x * k), dpr * (this.view.vy - this.cam.y * k));
    const d = this.display;
    const tr = this.trans;
    const tp = tr ? clamp01((now - tr.t0) / tr.dur) : 1;
    const dimmed = this.highlight != null && (this.highlight.size > 0 || this.highlightGroup != null);

    // ---- membranes
    this.updateBlobs();
    if (tr && tr.ghostBlobs.length) {
      const ga = 1 - clamp01(tp * 1.6);
      for (const gb of tr.ghostBlobs) {
        ctx.save();
        ctx.globalAlpha = ga * 0.8;
        ctx.setLineDash([5, 5]);
        ctx.lineWidth = 1.25;
        ctx.strokeStyle = rgba(gb.color, 0.55);
        ctx.stroke(gb.blob.path);
        ctx.restore();
      }
    }
    let memAlpha = 1;
    if (tr) {
      if (tr.kind === 'org-reveal') memAlpha = clamp01((tp - 0.55) / 0.45);
      else if (tr.kind === 'louvain') memAlpha = clamp01((tp - 0.35) / 0.65);
      else if (tr.kind === 'bloom') memAlpha = ease.outCubic(clamp01((now - tr.t0) / 650));
      else if (tr.kind === 'to-org') memAlpha = 0;
    }
    if (d.kind !== 'org') {
      d.groups.forEach((g, gi) => {
        if (!g.blob) return;
        const a = memAlpha * (dimmed && this.highlightGroup !== g.id && !(this.highlightGroup == null && this.highlight?.size === 0) ? (this.highlightGroup ? 0.3 : 0.55) : 1);
        ctx.save();
        if (tr?.kind === 'bloom') {
          const sc = 0.85 + 0.15 * springAt(220, 24, now - tr.t0);
          ctx.translate(g.blob.center.x, g.blob.center.y);
          ctx.scale(sc, sc);
          ctx.translate(-g.blob.center.x, -g.blob.center.y);
        }
        ctx.globalAlpha = a;
        ctx.fillStyle = rgba(g.color, pal.membraneFill + (this.dropAnim.group === gi ? 0.05 : 0));
        ctx.fill(g.blob.path);
        ctx.lineWidth = g.natural ? 1.75 : 1.5;
        ctx.strokeStyle = rgba(g.color, g.natural ? 0.6 : 0.45);
        if (g.natural) ctx.setLineDash([]);
        ctx.stroke(g.blob.path);
        if (this.highlightGroup === g.id) {
          ctx.lineWidth = 3;
          ctx.strokeStyle = rgba(g.breach ? pal.coral : g.color, 0.8);
          ctx.stroke(g.blob.path);
        }
        ctx.restore();
      });
    }

    // ---- org-chart connectors
    const orgA = d.kind === 'org' ? (tr?.kind === 'to-org' ? clamp01((tp - 0.5) / 0.5) : 1) : tr?.kind === 'org-reveal' ? 1 - clamp01(tp / 0.25) : 0;
    if (orgA > 0.01) this.drawOrgConnectors(ctx, orgA);

    // ---- edges
    if (d.kind !== 'org' || (tr && tr.kind === 'to-org' && tp < 0.5)) this.drawEdges(ctx, now, tr, tp, dimmed, s);

    // ---- diff ghosts
    if (s.lens === 'diff' && d.kind === 'teams') this.drawDiff(ctx, now);

    // ---- effects under nodes
    this.drawEffects(ctx, now, 'under');

    // ---- tether + drop zone
    if (this.drag?.active) this.drawDragAffordances(ctx, now);

    // ---- nodes
    const showSvc = s.layers.showServices;
    for (const n of this.nodes) if (n.kind === 'service' && showSvc) this.drawService(ctx, n, dimmed, now);
    for (const n of this.nodes) if (n.kind !== 'service') this.drawPerson(ctx, n, dimmed, now, s);

    this.drawEffects(ctx, now, 'over');

    // ---- headers & labels (screen-aligned, crisp)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (d.kind !== 'org') this.drawHeaders(ctx, memAlpha, s, snapshot);
    else this.drawOrgTitles(ctx, orgA);
    this.drawLabels(ctx, now, s, snapshot);
  }

  updateBlobs() {
    const d = this.display;
    if (!d || d.kind === 'org') return;
    const drag = this.drag?.active ? this.drag : null;
    d.groups.forEach((g, gi) => {
      const circles: { x: number; y: number; r: number }[] = [];
      for (const n of g.members) {
        if (n.alpha < 0.05 && n.kind === 'service') continue;
        if (drag && drag.node === n) continue;
        circles.push({ x: n.x, y: n.y, r: n.r });
      }
      if (drag && drag.homeGroup === gi) {
        // Membrane tether: stretch up to 48px toward the dragged node, then snap back on detach
        let st = drag.stretch;
        if (drag.detachAt) st = drag.stretch * (1 - clamp01(springAt(340, 18, clock.now() - drag.detachAt)));
        const dx = drag.node.x - drag.homeX;
        const dy = drag.node.y - drag.homeY;
        const len = Math.hypot(dx, dy) || 1;
        if (st > 0.5) circles.push({ x: drag.homeX + (dx / len) * st, y: drag.homeY + (dy / len) * st, r: 6 });
      }
      let pad = g.natural ? 16 : 15;
      if (this.dropAnim.group === gi) pad += 6 * ease.outCubic(clamp01((clock.now() - this.dropAnim.t0) / 160));
      pad += 4;
      g.blob = buildBlob(circles, pad);
    });
  }

  drawGrid(ctx: CanvasRenderingContext2D, W: number, H: number) {
    const k = this.cam.k;
    const step = 24 * (k < 0.6 ? 2 : 1);
    const sp = step * k;
    const o = this.toScreen(0, 0);
    const ox = ((o.x % sp) + sp) % sp;
    const oy = ((o.y % sp) + sp) % sp;
    ctx.fillStyle = this.pal.dot;
    const r = 0.9;
    for (let x = ox; x < W; x += sp) for (let y = oy; y < H; y += sp) ctx.fillRect(x - r / 2, y - r / 2, r, r);
  }

  drawOrgConnectors(ctx: CanvasRenderingContext2D, a: number) {
    const snap = this.snap!;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.strokeStyle = this.pal.connector;
    ctx.lineWidth = 1.1;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    // leader -> managers: trunk, bus, drops
    const leader = snap.leader ? this.byId.get(snap.leader.id) : null;
    const mgrs = snap.people.filter((p) => p.isManager).map((p) => this.byId.get(p.id)!).filter(Boolean);
    if (leader && mgrs.length) {
      const busY = (leader.y + Math.min(...mgrs.map((m) => m.y))) / 2;
      ctx.moveTo(leader.x, leader.y + leader.r);
      ctx.lineTo(leader.x, busY);
      const xs = mgrs.map((m) => m.x);
      ctx.moveTo(Math.min(...xs), busY);
      ctx.lineTo(Math.max(...xs), busY);
      for (const m of mgrs) {
        ctx.moveTo(m.x, busY);
        ctx.lineTo(m.x, m.y - m.r - 16);
      }
    }
    // manager -> reports: vertical trunk with horizontal stubs
    for (const mgr of mgrs) {
      const reps = snap.people.filter((p) => !p.isManager && p.managerId === mgr.id).map((p) => this.byId.get(p.id)!).filter(Boolean);
      if (!reps.length) continue;
      const lastY = Math.max(...reps.map((r) => r.y));
      ctx.moveTo(mgr.x, mgr.y + mgr.r);
      ctx.lineTo(mgr.x, lastY);
      for (const r of reps) {
        ctx.moveTo(mgr.x, r.y);
        ctx.lineTo(r.x + (r.x < mgr.x ? r.r : -r.r), r.y);
      }
    }
    ctx.stroke();
    ctx.restore();
  }

  drawEdges(ctx: CanvasRenderingContext2D, now: number, tr: Transition | null, tp: number, dimmed: boolean, s: AppState) {
    const pal = this.pal;
    const d = this.display!;
    let ignite = 1;
    if (tr?.kind === 'org-reveal') ignite = clamp01((tp - 0.3) / 0.5);
    if (tr?.kind === 'to-org') ignite = 1 - clamp01(tp / 0.5);
    const bloom = tr?.kind === 'bloom' ? now - tr.t0 : Infinity;
    const crossOf = (e: SEdge) => (tr && tr.kind !== 'relayout' && tr.kind !== 'org-reveal' && tr.kind !== 'bloom' ? (tp < 0.5 ? e.crossFrom : e.crossTo) : e.crossTo);
    const drag = this.drag?.active ? this.drag : null;
    const hotCut = 0.85;
    const he = this.highlightEdges;

    // intra-team: straight, 1px, slate 25%
    ctx.save();
    ctx.lineWidth = 1;
    ctx.strokeStyle = rgba(pal.intraEdge, 0.22 * ignite * (dimmed ? 0.4 : 1));
    ctx.beginPath();
    for (const e of this.edges) {
      if (crossOf(e) || e.a.alpha < 0.05 || e.b.alpha < 0.05) continue;
      if (bloom < e.revealAt) continue;
      ctx.moveTo(e.a.x, e.a.y);
      ctx.lineTo(e.b.x, e.b.y);
    }
    ctx.stroke();
    ctx.restore();

    // cross-team: curved, weighted, ochre → coral; only the heaviest at full opacity
    const cross = this.edges.filter((e) => crossOf(e) && e.a.alpha > 0.05 && e.b.alpha > 0.05);
    cross.sort((a, b) => a.w - b.w);
    const n = cross.length;
    void n;
    cross.forEach((e) => {
      if (bloom < e.revealAt) return;
      // global weight rank: when lines become internal, what remains crossing is lighter
      const pr = e.rank;
      const hot = pr >= hotCut;
      let alpha = (hot ? 0.85 : 0.05 + 0.13 * pr * pr) * ignite;
      if (dimmed) alpha *= he?.has(e) ? 1.15 : 0.16;
      if (drag && (e.a === drag.node || e.b === drag.node)) alpha = Math.max(alpha, 0.7);
      if (alpha < 0.01) return;
      const c = this.ctrl(e);
      const color = mix(pal.ochre, pal.coral, Math.pow(pr, 0.7));
      ctx.save();
      ctx.globalAlpha = Math.min(1, alpha);
      ctx.strokeStyle = color;
      ctx.lineWidth = hot ? e.width : Math.max(1, e.width * 0.55);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(e.a.x, e.a.y);
      ctx.quadraticCurveTo(c.x, c.y, e.b.x, e.b.y);
      ctx.stroke();
      // Friction Flow Pulses: dashes glide along the hottest lines, speed follows volume
      if (hot && s.layers.flow && !s.reducedMotion && !dimmed && d.kind === 'teams') {
        ctx.globalAlpha = Math.min(1, alpha) * 0.9;
        ctx.strokeStyle = this.pal.panel;
        ctx.lineWidth = Math.max(1, e.width * 0.42);
        ctx.setLineDash([2.5, 13]);
        ctx.lineDashOffset = -((now / 1000) * (18 + e.w * 1.6));
        ctx.stroke();
      }
      ctx.restore();
    });
  }

  drawDiff(ctx: CanvasRenderingContext2D, now: number) {
    const s = getState();
    const m = this.model!;
    const base = baselineAssignment(m);
    const cur = this.display!.assign!;
    const t = clamp01((now - s.lensChangedAt) / 360);
    const pal = this.pal;
    for (const n of this.nodes) {
      if (n.kind === 'leader') continue;
      const moved = n.kind === 'person' ? base.person[n.idx] !== cur.person[n.idx] : base.service[n.idx] !== cur.service[n.idx];
      if (!moved) continue;
      const g = this.baselinePos.get(n.id);
      if (!g) continue;
      ctx.save();
      ctx.globalAlpha = 0.55 * ease.outCubic(t);
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = pal.ink2;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.arc(g.x, g.y, n.r, 0, Math.PI * 2);
      ctx.stroke();
      // migration arrow drawing in
      const ex = g.x + (n.x - g.x) * ease.outCubic(t);
      const ey = g.y + (n.y - g.y) * ease.outCubic(t);
      const len = Math.hypot(n.x - g.x, n.y - g.y);
      if (len > n.r * 2) {
        const ux = (n.x - g.x) / len;
        const uy = (n.y - g.y) / len;
        ctx.globalAlpha = 0.9;
        ctx.strokeStyle = pal.cobalt;
        ctx.lineWidth = 1.75;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(g.x + ux * (n.r + 2), g.y + uy * (n.r + 2));
        const endX = ex - ux * (t >= 1 ? n.r + 4 : 0);
        const endY = ey - uy * (t >= 1 ? n.r + 4 : 0);
        ctx.lineTo(endX, endY);
        ctx.stroke();
        if (t >= 1) {
          ctx.setLineDash([]);
          ctx.fillStyle = pal.cobalt;
          ctx.beginPath();
          ctx.moveTo(endX + ux * 2, endY + uy * 2);
          ctx.lineTo(endX - ux * 7 - uy * 4.5, endY - uy * 7 + ux * 4.5);
          ctx.lineTo(endX - ux * 7 + uy * 4.5, endY - uy * 7 - ux * 4.5);
          ctx.closePath();
          ctx.fill();
        }
      }
      ctx.restore();
    }
  }

  drawDragAffordances(ctx: CanvasRenderingContext2D, now: number) {
    const d = this.drag!;
    const groups = this.display?.groups ?? [];
    if (d.target >= 0 && groups[d.target]?.blob) {
      const g = groups[d.target];
      const p = ease.outCubic(clamp01((now - d.targetAt) / 160));
      ctx.save();
      ctx.globalAlpha = p;
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 5]);
      ctx.lineDashOffset = -now / 40;
      ctx.strokeStyle = this.pal.cobalt;
      ctx.stroke(g.blob!.path);
      ctx.restore();
    }
  }

  drawEffects(ctx: CanvasRenderingContext2D, now: number, layer: 'under' | 'over') {
    const pal = this.pal;
    for (const fx of this.effects) {
      const el = now - fx.t0;
      if (el < 0) continue;
      const p = clamp01(el / fx.dur);
      if (fx.kind === 'ring' && layer === 'under') {
        const r = fx.r0! + (fx.r1! - fx.r0!) * ease.outCubic(p);
        ctx.save();
        ctx.globalAlpha = (1 - p) * 0.9;
        ctx.strokeStyle = fx.color;
        ctx.lineWidth = 2.5 * (1 - p) + 0.5;
        ctx.beginPath();
        ctx.arc(fx.x, fx.y, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      } else if (fx.kind === 'arc' && layer === 'under') {
        const n = fx.nodeId ? this.byId.get(fx.nodeId) : null;
        const x2 = n ? n.x : fx.x2!;
        const y2 = n ? n.y : fx.y2!;
        const draw = ease.outCubic(clamp01(el / 260));
        const fade = 1 - clamp01((el - fx.dur + 600) / 600);
        const mx = (fx.x + x2) / 2;
        const my = (fx.y + y2) / 2 - Math.hypot(x2 - fx.x, y2 - fx.y) * 0.22;
        ctx.save();
        ctx.globalAlpha = 0.85 * fade;
        ctx.strokeStyle = fx.color;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 5]);
        ctx.lineDashOffset = now / 30;
        ctx.beginPath();
        const steps = 24;
        for (let i = 0; i <= steps * draw; i++) {
          const t = i / steps;
          const u = 1 - t;
          const px = u * u * fx.x + 2 * u * t * mx + t * t * x2;
          const py = u * u * fx.y + 2 * u * t * my + t * t * y2;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
        ctx.restore();
      } else if ((fx.kind === 'trail' || fx.kind === 'handover') && layer === 'over') {
        const n = fx.nodeId ? this.byId.get(fx.nodeId) : null;
        const x2 = fx.kind === 'trail' ? fx.x2 ?? n?.tx ?? fx.x : fx.x2!;
        const y2 = fx.kind === 'trail' ? fx.y2 ?? n?.ty ?? fx.y : fx.y2!;
        const len = Math.hypot(x2 - fx.x, y2 - fx.y);
        if (len < 4) continue;
        const mx = (fx.x + x2) / 2 + ((y2 - fx.y) / len) * len * 0.25;
        const my = (fx.y + y2) / 2 - ((x2 - fx.x) / len) * len * 0.25;
        const draw = ease.outCubic(clamp01(el / 400));
        const fade = 1 - clamp01((el - fx.dur + 500) / 500);
        ctx.save();
        ctx.globalAlpha = 0.9 * fade;
        ctx.strokeStyle = pal.violet;
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 5]);
        ctx.lineDashOffset = -now / 25;
        ctx.beginPath();
        const steps = 28;
        let hx = fx.x,
          hy = fx.y;
        for (let i = 0; i <= steps * draw; i++) {
          const t = i / steps;
          const u = 1 - t;
          hx = u * u * fx.x + 2 * u * t * mx + t * t * x2;
          hy = u * u * fx.y + 2 * u * t * my + t * t * y2;
          if (i === 0) ctx.moveTo(hx, hy);
          else ctx.lineTo(hx, hy);
        }
        ctx.stroke();
        ctx.setLineDash([]);
        // glowing head (a document glyph for runbook handovers)
        ctx.shadowColor = rgba(pal.violet, 0.6);
        ctx.shadowBlur = 12;
        ctx.fillStyle = pal.violet;
        if (fx.kind === 'handover') {
          ctx.beginPath();
          roundRect(ctx, hx - 5, hy - 6.5, 10, 13, 2);
          ctx.fill();
          ctx.shadowBlur = 0;
          ctx.strokeStyle = pal.panel;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(hx - 2.5, hy - 2);
          ctx.lineTo(hx + 2.5, hy - 2);
          ctx.moveTo(hx - 2.5, hy + 1);
          ctx.lineTo(hx + 2.5, hy + 1);
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.arc(hx, hy, 3.5, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    }
  }

  nodeAlpha(n: SNode, dimmed: boolean): number {
    let a = n.alpha;
    if (dimmed && this.highlight && !this.highlight.has(n)) a *= 0.16;
    return a;
  }

  drawPerson(ctx: CanvasRenderingContext2D, n: SNode, dimmed: boolean, now: number, s: AppState) {
    const a = this.nodeAlpha(n, dimmed);
    if (a < 0.01) return;
    const pal = this.pal;
    const d = this.display!;
    const g = n.group >= 0 ? d.groups[n.group] : null;
    const color = n.kind === 'leader' ? pal.ink : d.kind === 'org' || !g ? teamColor(n.baseColor, s.theme) : g.color;
    const isHover = this.hover?.kind === 'node' && this.hover.node === n;
    const isDrag = this.drag?.active && this.drag.node === n;
    const sel = s.selection?.type === 'node' && s.selection.id === n.id;
    const focus = s.focusId === n.id;
    const r = n.r * (isDrag ? 1.18 : isHover ? 1.1 : 1);
    ctx.save();
    ctx.globalAlpha = a;
    if (isDrag || isHover) {
      ctx.shadowColor = pal.shadow;
      ctx.shadowBlur = isDrag ? 14 : 8;
      ctx.shadowOffsetY = isDrag ? 4 : 2;
    }
    ctx.fillStyle = pal.panel;
    ctx.beginPath();
    ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = n.isManager ? 2.25 : 1.75;
    ctx.strokeStyle = color;
    ctx.stroke();
    if (n.kind === 'leader') {
      ctx.fillStyle = pal.ink;
      ctx.beginPath();
      ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    // monogram
    if (this.cam.k > 0.55) {
      ctx.fillStyle = n.kind === 'leader' ? pal.panel : color;
      ctx.font = `600 ${n.isManager ? 9.5 : 8.75}px Inter, system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(s.anonymise ? (n.kind === 'leader' ? 'VP' : n.alias.slice(-2)) : n.initials, n.x, n.y + 0.5);
    }
    // key holder: ochre ring + key badge (never coral on a person)
    if (n.keyHolder && d.kind !== 'org') {
      ctx.strokeStyle = pal.ochre;
      ctx.lineWidth = 1.75;
      ctx.setLineDash([3, 2.2]);
      ctx.beginPath();
      ctx.arc(n.x, n.y, r + 4, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      const bx = n.x + r * 0.78;
      const by = n.y - r * 0.78;
      ctx.fillStyle = pal.ochre;
      ctx.beginPath();
      ctx.arc(bx, by, 4.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = pal.panel;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.arc(bx - 1, by - 0.6, 1.5, 0, Math.PI * 2);
      ctx.moveTo(bx + 0.3, by + 0.5);
      ctx.lineTo(bx + 2.3, by + 2.4);
      ctx.stroke();
    }
    if (sel || focus) {
      ctx.strokeStyle = pal.cobalt;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(n.x, n.y, r + (n.keyHolder ? 7.5 : 4.5), 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  drawService(ctx: CanvasRenderingContext2D, n: SNode, dimmed: boolean, now: number) {
    const a = this.nodeAlpha(n, dimmed);
    if (a < 0.01) return;
    const pal = this.pal;
    const d = this.display!;
    const g = n.group >= 0 ? d.groups[n.group] : null;
    const color = g ? g.color : n.baseColor;
    const isHover = this.hover?.kind === 'node' && this.hover.node === n;
    const isDrag = this.drag?.active && this.drag.node === n;
    const r = n.r * (isDrag ? 1.15 : isHover ? 1.08 : 1);
    ctx.save();
    ctx.globalAlpha = a;
    hexPath(ctx, n.x, n.y, r);
    ctx.fillStyle = pal.panel;
    ctx.fill();
    if (n.orphan) {
      const pulse = 0.12 + 0.06 * Math.sin(now / 260);
      ctx.fillStyle = rgba(pal.ochre, pulse);
      ctx.fill();
      ctx.setLineDash([2.5, 2.5]);
      ctx.strokeStyle = pal.ochre;
      ctx.lineWidth = 1.75;
    } else {
      ctx.fillStyle = rgba(color, 0.12);
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
    }
    ctx.stroke();
    ctx.setLineDash([]);
    if (this.cam.k > 0.55) {
      ctx.fillStyle = n.orphan ? pal.ochre : color;
      ctx.font = `700 7.5px Inter, system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(n.initials, n.x, n.y + 0.5);
    }
    if (n.orphan) {
      ctx.fillStyle = pal.ochre;
      ctx.beginPath();
      ctx.arc(n.x + r * 0.85, n.y - r * 0.7, 4.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = pal.panel;
      ctx.font = `800 6.5px Inter, system-ui, sans-serif`;
      ctx.fillText('!', n.x + r * 0.85, n.y - r * 0.7 + 0.3);
    }
    ctx.restore();
  }

  drawHeaders(ctx: CanvasRenderingContext2D, alpha: number, s: AppState, snapshot: boolean) {
    const d = this.display!;
    const pal = this.pal;
    if (alpha < 0.02) return;
    const dimmed = this.highlight != null && (this.highlight.size > 0 || this.highlightGroup != null);
    const placed: { x: number; y: number; w: number; h: number }[] = [];
    d.groups.forEach((g) => {
      const gg = g as Group & { headerRect?: { x: number; y: number; w: number; h: number } };
      gg.headerRect = undefined;
      if (!g.blob) return;
      const p = this.toScreen(g.blob.top.x, g.blob.top.y);
      const size = g.members.filter((n) => n.kind === 'person').length;
      const name = g.name.toUpperCase();
      const compact = this.cam.k < 0.78 && !snapshot;
      ctx.save();
      ctx.globalAlpha = alpha * (dimmed && this.highlightGroup !== g.id ? 0.45 : 1);
      ctx.font = '600 10.5px Inter, system-ui, sans-serif';
      (ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = '0.84px';
      const nameW = ctx.measureText(name).width;
      (ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = '0px';
      ctx.font = '600 10.5px "JetBrains Mono", ui-monospace, monospace';
      const countTxt = `${size}`;
      const countW = ctx.measureText(countTxt).width;
      const loadTxt = `${Math.round(g.load * 100)}%`;
      const loadW = ctx.measureText(loadTxt).width;
      const icon = g.natural ? 12 : 10;
      const barW = compact ? 18 : 26;
      const w = compact ? 10 + icon + 6 + nameW + 8 + barW + (g.breach ? 16 : 0) + 8 : 10 + icon + 6 + nameW + 8 + countW + 10 + barW + 5 + loadW + (g.breach ? 16 : 0) + 10;
      const h = 22;
      const x = p.x - w / 2;
      let y = p.y - h - 6;
      // keep pills from colliding when zoomed out: lift a pill above any neighbour it would overlap
      for (let guard = 0; guard < 4; guard++) {
        const hit = placed.find((r) => x < r.x + r.w + 6 && x + w + 6 > r.x && y < r.y + r.h + 4 && y + h + 4 > r.y);
        if (!hit) break;
        y = hit.y - h - 6;
      }
      placed.push({ x, y, w, h });
      gg.headerRect = { x, y, w, h };
      const hover = this.hover?.kind === 'group' && this.hover.group === g;
      ctx.shadowColor = pal.shadow;
      ctx.shadowBlur = hover ? 10 : 6;
      ctx.shadowOffsetY = 1;
      ctx.fillStyle = pal.panel;
      ctx.beginPath();
      roundRect(ctx, x, y, w, h, 11);
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.strokeStyle = hover ? rgba(g.color, 0.7) : pal.hairline;
      ctx.lineWidth = 1;
      ctx.stroke();
      let cx = x + 10;
      const cy = y + h / 2;
      if (g.natural) {
        ctx.fillStyle = g.color;
        sparkle(ctx, cx + 5, cy, 5);
      } else {
        ctx.fillStyle = g.color;
        ctx.beginPath();
        ctx.arc(cx + 4, cy, 3.6, 0, Math.PI * 2);
        ctx.fill();
      }
      cx += icon + 6;
      ctx.fillStyle = g.natural ? g.color : pal.ink;
      ctx.font = '600 10.5px Inter, system-ui, sans-serif';
      (ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = '0.84px';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(name, cx, cy + 0.5);
      (ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = '0px';
      cx += nameW + 8;
      ctx.fillStyle = pal.ink2;
      ctx.font = '600 10.5px "JetBrains Mono", ui-monospace, monospace';
      if (!compact) {
        ctx.fillText(countTxt, cx, cy + 0.5);
        cx += countW + 10;
      }
      // load micro-bar
      const lc = g.load > 0.8 ? pal.coral : g.load > 0.7 ? pal.ochre : pal.emerald;
      ctx.fillStyle = rgba(pal.ink3, 0.2);
      ctx.beginPath();
      roundRect(ctx, cx, cy - 2, barW, 4, 2);
      ctx.fill();
      ctx.fillStyle = lc;
      ctx.beginPath();
      roundRect(ctx, cx, cy - 2, Math.max(3, barW * Math.min(1, g.load)), 4, 2);
      ctx.fill();
      cx += barW + 5;
      if (!compact) {
        ctx.fillStyle = g.load > 0.8 ? pal.coral : pal.ink2;
        ctx.fillText(loadTxt, cx, cy + 0.5);
        cx += loadW + 4;
      } else cx -= 1;
      if (g.breach) {
        shield(ctx, cx + 6, cy, pal.coral);
      }
      ctx.restore();
    });
  }

  drawOrgTitles(ctx: CanvasRenderingContext2D, a: number) {
    if (a < 0.02) return;
    const snap = this.snap!;
    ctx.save();
    ctx.globalAlpha = a;
    for (const t of snap.teams) {
      const mgr = t.managerId ? this.byId.get(t.managerId) : null;
      if (!mgr) continue;
      const p = this.toScreen(mgr.x, mgr.y - mgr.r - 4);
      ctx.font = '600 10px Inter, system-ui, sans-serif';
      (ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = '0.8px';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.strokeStyle = this.pal.canvas;
      ctx.lineWidth = 6;
      ctx.lineJoin = 'round';
      ctx.strokeText(t.name.toUpperCase(), p.x, p.y - 4);
      ctx.fillStyle = teamColor(t.color, getState().theme);
      ctx.fillText(t.name.toUpperCase(), p.x, p.y - 4);
      (ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = '0px';
    }
    if (snap.leader) {
      const n = this.byId.get(snap.leader.id);
      if (n) {
        const p = this.toScreen(n.x, n.y);
        ctx.font = '600 12px Inter, system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = this.pal.ink;
        const name = getState().anonymise ? 'VP-001' : snap.leader.name;
        ctx.fillText(name, p.x + n.r * this.cam.k + 10, p.y - 7);
        ctx.font = '500 11px Inter, system-ui, sans-serif';
        ctx.fillStyle = this.pal.ink2;
        ctx.fillText(snap.leader.title, p.x + n.r * this.cam.k + 10, p.y + 8);
      }
    }
    ctx.restore();
  }

  drawLabels(ctx: CanvasRenderingContext2D, now: number, s: AppState, snapshot: boolean) {
    const pal = this.pal;
    const k = this.cam.k;
    const sinceAnon = now - s.anonymiseAt;
    const waveSpan = 420;
    const revealAll = sinceAnon < 340 + waveSpan + 1500;
    let minX = Infinity;
    let maxX = -Infinity;
    if (revealAll) for (const n of this.nodes) if (n.kind === 'person') (minX = Math.min(minX, n.x)), (maxX = Math.max(maxX, n.x));
    const sel = s.selection;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.lineJoin = 'round';
    for (const n of this.nodes) {
      if (n.alpha < 0.3) continue;
      if (n.kind === 'leader') continue;
      const isHover = this.hover?.kind === 'node' && this.hover.node === n;
      const isSel = (sel?.type === 'node' && sel.id === n.id) || (sel?.type === 'edge' && (sel.a === n.id || sel.b === n.id));
      const isDrag = this.drag?.active && this.drag.node === n;
      const pinned = this.pinned.has(n.id) || s.focusId === n.id;
      const zoomShow = k > 1.25 && n.kind === 'person';
      const layerShow = s.layers.showLabels && n.kind === 'person';
      const showRevealing = revealAll && n.kind === 'person';
      const orphanSvc = n.kind === 'service' && n.orphan && this.display?.kind !== 'org' && s.hoverDial === 'orphaned';
      if (!(isHover || isSel || isDrag || pinned || zoomShow || layerShow || showRevealing || orphanSvc || (n.keyHolder && this.display?.kind === 'teams' && n.kind === 'person'))) continue;
      let alpha = n.alpha;
      if (showRevealing && !(isHover || isSel || isDrag || pinned || zoomShow || layerShow)) {
        const fadeOut = 1 - clamp01((sinceAnon - 340 - waveSpan - 1100) / 400);
        alpha *= fadeOut;
      }
      if (this.highlight && this.highlight.size && !this.highlight.has(n) && !isHover) alpha *= 0.2;
      if (alpha < 0.02) continue;
      let text = n.kind === 'person' ? (s.anonymise ? n.alias : n.name) : n.name;
      if (n.kind === 'person' && sinceAnon >= 0 && sinceAnon < 340 + waveSpan + 40) {
        const delay = maxX > minX ? ((n.x - minX) / (maxX - minX)) * waveSpan : 0;
        const p = (sinceAnon - delay) / 340;
        const finalText = s.anonymise ? n.alias : n.name;
        const fromText = s.anonymise ? n.name : n.alias;
        if (p < 0) text = fromText;
        else if (p < 1) text = cipher(finalText, p, Math.floor(now / 45) + n.idx);
        else text = finalText;
      }
      const sp = this.toScreen(n.x, n.y + n.r + 3);
      const emph = isHover || isSel || isDrag || pinned;
      ctx.globalAlpha = alpha;
      ctx.font = `${emph ? 600 : 500} ${n.kind === 'service' ? 10.5 : 11.5}px Inter, system-ui, sans-serif`;
      const isMono = s.anonymise && n.kind === 'person';
      if (isMono) ctx.font = `${emph ? 600 : 500} 10.5px "JetBrains Mono", ui-monospace, monospace`;
      ctx.strokeStyle = pal.halo;
      ctx.lineWidth = 3;
      ctx.strokeText(text, sp.x, sp.y + 2);
      ctx.fillStyle = n.kind === 'service' && n.orphan ? pal.ochre : emph ? pal.ink : pal.ink2;
      ctx.fillText(text, sp.x, sp.y + 2);
      if (emph && n.kind === 'person' && !s.anonymise && this.snap) {
        const p = this.snap.people[n.idx];
        ctx.font = '500 10px Inter, system-ui, sans-serif';
        ctx.fillStyle = pal.ink3;
        ctx.strokeText(p.title, sp.x, sp.y + 17);
        ctx.fillText(p.title, sp.x, sp.y + 17);
      }
    }
    ctx.restore();
  }
}

// ---------------------------------------------------------------- helpers

function initials(name: string): string {
  const parts = name.split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts[parts.length - 1]?.[0] ?? '')).toUpperCase();
}

function abbr(name: string): string {
  const parts = name.replace(/[^A-Za-z ]/g, ' ').split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

function hashSign(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return h & 1 ? 1 : -1;
}

function cipher(text: string, p: number, seed: number): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === ' ' || ch === '-') {
      out += ch;
      continue;
    }
    const lockAt = (i + 1) / (text.length + 1);
    if (p > 0.5 + lockAt * 0.5) out += ch;
    else out += CIPHER[(seed * 7 + i * 13) % CIPHER.length];
  }
  return out;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, h / 2, w / 2);
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function hexPath(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  const pts: Pt[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i + Math.PI / 6;
    pts.push({ x: x + Math.cos(a) * r, y: y + Math.sin(a) * r });
  }
  const rad = r * 0.28;
  ctx.beginPath();
  const mid = (a: Pt, b: Pt) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const start = mid(pts[5], pts[0]);
  ctx.moveTo(start.x, start.y);
  for (let i = 0; i < 6; i++) {
    const p = pts[i];
    const nx = pts[(i + 1) % 6];
    const m = mid(p, nx);
    ctx.arcTo(p.x, p.y, m.x, m.y, rad);
  }
  ctx.closePath();
}

function sparkle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.quadraticCurveTo(x + r * 0.18, y - r * 0.18, x + r, y);
  ctx.quadraticCurveTo(x + r * 0.18, y + r * 0.18, x, y + r);
  ctx.quadraticCurveTo(x - r * 0.18, y + r * 0.18, x - r, y);
  ctx.quadraticCurveTo(x - r * 0.18, y - r * 0.18, x, y - r);
  ctx.fill();
}

function shield(ctx: CanvasRenderingContext2D, x: number, y: number, color: string) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - 6);
  ctx.lineTo(x + 5, y - 4);
  ctx.lineTo(x + 5, y);
  ctx.quadraticCurveTo(x + 5, y + 4.5, x, y + 6.5);
  ctx.quadraticCurveTo(x - 5, y + 4.5, x - 5, y);
  ctx.lineTo(x - 5, y - 4);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.font = '800 7px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('!', x, y + 0.5);
}
