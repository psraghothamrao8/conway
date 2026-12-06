/**
 * Thin wrapper over @forge/bridge. Outside Atlassian (local dev, video capture)
 * the same calls fall back to the in-browser engine, so the UI is identical.
 */
import type { Constraints, Move, PlanResult, Snapshot } from '@engine';
import { compactEdges, rebalanceOrg } from '@engine';

type Bridge = typeof import('@forge/bridge');
let bridge: Bridge | null = null;

export interface ForgeEnv {
  inForge: boolean;
  siteUrl?: string;
  accountId?: string;
  colorMode?: 'light' | 'dark';
}

function timeout<T>(ms: number): Promise<T> {
  return new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms));
}

export async function detectForge(): Promise<ForgeEnv> {
  const qs = new URLSearchParams(location.search);
  if (qs.has('standalone') || qs.has('capture') || window.self === window.top) return { inForge: false };
  try {
    const mod = await import('@forge/bridge');
    const ctx = (await Promise.race([mod.view.getContext(), timeout(3000)])) as { siteUrl?: string; accountId?: string };
    bridge = mod;
    // Theming is optional and must never delay the first frame.
    mod.view.theme.enable().catch(() => undefined);
    const mode = document.documentElement.getAttribute('data-color-mode');
    return { inForge: true, siteUrl: ctx.siteUrl, accountId: ctx.accountId, colorMode: mode === 'dark' ? 'dark' : 'light' };
  } catch {
    return { inForge: false };
  }
}

export function inForge(): boolean {
  return bridge != null;
}

export async function invoke<T>(fn: string, payload?: Record<string, unknown>): Promise<T> {
  if (!bridge) throw new Error('Not running inside Atlassian');
  return (await bridge.invoke(fn, payload as never)) as T;
}

/** The same `rebalance-org` implementation Rovo and MCP call. Server-side inside Forge, in-browser elsewhere. */
export async function rebalance(snap: Snapshot, dataset: 'reference' | 'site', constraints: Constraints, moves: Move[]): Promise<{ plan: PlanResult; where: 'forge' | 'browser' }> {
  if (bridge) {
    try {
      const plan = await invoke<PlanResult>('engine:rebalance', { dataset, constraints, moves });
      if (plan && Array.isArray(plan.steps)) return { plan, where: 'forge' };
    } catch {
      /* fall through to the identical in-browser engine */
    }
  }
  return { plan: rebalanceOrg(snap, constraints, moves), where: 'browser' };
}

export interface SpaceRef {
  id: string;
  key: string;
  name: string;
}

export async function listSpaces(): Promise<SpaceRef[]> {
  if (!bridge) return [];
  try {
    return await invoke<SpaceRef[]>('confluence:spaces');
  } catch {
    return [];
  }
}

export async function publishBrief(args: { spaceId: string; title: string; storage: string; pngBase64: string }): Promise<{ url: string; id: string }> {
  return invoke('confluence:publish', args);
}

export async function saveSnapshot(snap: Snapshot): Promise<void> {
  if (!bridge) return;
  // Compact storage form: Rovo and MCP only need (a, b, w) per edge.
  const compact = { ...snap, edges: [], compactEdges: compactEdges(snap.edges), issues: snap.issues.map((i) => ({ ...i, title: '' })) };
  await invoke('ingest:commit', { snapshot: compact as unknown as Record<string, unknown> });
}

export async function openRovoChat(prompt: string): Promise<boolean> {
  if (!bridge) return false;
  try {
    const rovo = (bridge as unknown as { rovo?: { open: (o: unknown) => Promise<void> } }).rovo;
    if (!rovo) return false;
    await rovo.open({ type: 'forge', agentName: 'Conway', agentKey: 'conway-agent', prompt });
    return true;
  } catch {
    return false;
  }
}
