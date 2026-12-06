import { useSyncExternalStore } from 'react';
import type { MetricsSummary, Move, PlanResult, Snapshot, NaturalTeams } from '@engine';
import type { ThemeName } from './theme';

export type Lens = 'org' | 'current' | 'natural' | 'diff';
export type DialId = 'handoffs' | 'coupling' | 'orphaned' | 'load';
export type DrawerTab = 'inspect' | 'guardrails' | 'scenario';
export type Selection = { type: 'edge'; a: string; b: string } | { type: 'node'; id: string } | { type: 'team'; id: string } | null;

export interface FeedItem {
  id: number;
  role: 'user' | 'rovo' | 'engine' | 'mcp';
  text: string;
  detail?: string[];
  at: number;
}

export interface LoadStage {
  key: string;
  label: string;
  count?: number;
  state: 'pending' | 'active' | 'done' | 'skipped';
}

export interface Toast {
  id: number;
  kind: 'info' | 'success' | 'warning';
  text: string;
  at: number;
}

export interface AppState {
  phase: 'boot' | 'loading' | 'ready' | 'sparse' | 'error';
  errorText?: string;
  stages: LoadStage[];
  inForge: boolean;
  siteName: string | null;
  dataset: 'reference' | 'site';
  snap: Snapshot | null;
  natural: (NaturalTeams & { metrics: MetricsSummary }) | null;
  lens: Lens;
  lensChangedAt: number;
  moves: Move[];
  redoStack: Move[];
  baseline: MetricsSummary | null;
  metrics: MetricsSummary | null;
  /** Predicted metrics (drag hover or Natural Teams lens) shown as ghost needles. */
  ghost: MetricsSummary | null;
  anonymise: boolean;
  anonymiseAt: number;
  theme: ThemeName;
  reducedMotion: boolean;
  drawer: DrawerTab | null;
  drawerAt: number;
  selection: Selection;
  hoverDial: DialId | null;
  story: { step: number; total: number; caption: string; sub?: string; at: number } | null;
  rovo: {
    prompt: string;
    status: 'idle' | 'thinking' | 'replaying' | 'done' | 'infeasible';
    feed: FeedItem[];
    plan: PlanResult | null;
    replayIndex: number;
  };
  publish: { open: boolean; stage: 'form' | 'publishing' | 'done' | 'error'; url?: string; message?: string; at: number };
  coach: number;
  toasts: Toast[];
  layers: { showServices: boolean; showLabels: boolean; flow: boolean };
  layersOpen: boolean;
  datasetMenu: boolean;
  pulse: { dials: DialId[]; at: number } | null;
  guardrailFlashAt: number;
  moveMenu: { id: string; x: number; y: number } | null;
  /** Last move that broke a guardrail (for the guardrail card). */
  breach: { move: Move; orphans: { id: string; title: string; service: string }[]; at: number } | null;
  focusId: string | null;
  zoom: number;
}

const prefersReduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

let state: AppState = {
  phase: 'boot',
  stages: [],
  inForge: false,
  siteName: null,
  dataset: 'reference',
  snap: null,
  natural: null,
  lens: 'current',
  lensChangedAt: 0,
  moves: [],
  redoStack: [],
  baseline: null,
  metrics: null,
  ghost: null,
  anonymise: false,
  anonymiseAt: -1e9,
  theme: 'light',
  reducedMotion: !!prefersReduced,
  drawer: null,
  drawerAt: 0,
  selection: null,
  hoverDial: null,
  story: null,
  rovo: { prompt: '', status: 'idle', feed: [], plan: null, replayIndex: -1 },
  publish: { open: false, stage: 'form', at: 0 },
  coach: 0,
  toasts: [],
  layers: { showServices: true, showLabels: false, flow: true },
  layersOpen: false,
  datasetMenu: false,
  pulse: null,
  guardrailFlashAt: -1e9,
  moveMenu: null,
  breach: null,
  focusId: null,
  zoom: 1,
};

const listeners = new Set<() => void>();

export function getState(): AppState {
  return state;
}

export function setState(patch: Partial<AppState> | ((s: AppState) => Partial<AppState>)): void {
  const p = typeof patch === 'function' ? patch(state) : patch;
  state = { ...state, ...p };
  listeners.forEach((l) => l());
}

export function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useStore<T>(sel: (s: AppState) => T): T {
  return useSyncExternalStore(subscribe, () => sel(state), () => sel(state));
}

// ---- transient scene events -------------------------------------------------

export type SceneEvent =
  | { type: 'shockwave'; personId: string; artifactIds: string[] }
  | { type: 'spotlight'; a: string; b: string }
  | { type: 'trail'; kind: 'person' | 'service' | 'handover'; fromId: string; toId?: string; teamId?: string }
  | { type: 'fit'; animate?: boolean }
  | { type: 'zoom'; factor: number }
  | { type: 'ghostDrag'; personId: string; teamId: string; durationMs: number; resolve: () => void }
  | { type: 'snapshot'; resolve: (dataUrl: string) => void; width: number; height: number }
  | { type: 'focusTeam'; teamId: string };

const sceneListeners = new Set<(e: SceneEvent) => void>();
export const bus = {
  emit(e: SceneEvent) {
    sceneListeners.forEach((l) => l(e));
  },
  on(fn: (e: SceneEvent) => void) {
    sceneListeners.add(fn);
    return () => sceneListeners.delete(fn);
  },
};
