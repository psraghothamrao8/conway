import { beforeEach, describe, expect, it, vi } from 'vitest';

const mem = new Map<string, unknown>();
const ttls = new Map<string, { value: number; unit: string } | undefined>();
vi.mock('@forge/kvs', () => ({
  kvs: {
    get: async (k: string) => mem.get(k),
    set: async (k: string, v: unknown, o?: { ttl?: { value: number; unit: string } }) => {
      mem.set(k, v);
      ttls.set(k, o?.ttl);
    },
    delete: async (k: string) => void mem.delete(k),
  },
}));

const { saveSnapshot, loadSnapshot, ttlUntil } = await import('./store');
const { generateKestrelPay } = await import('../engine');

const ACC = 'acc-1';
const keys = () => [...mem.keys()].filter((k) => k.includes(ACC)).sort();

describe('snapshot store (24-hour privacy promise)', () => {
  beforeEach(() => {
    mem.clear();
    ttls.clear();
  });

  it('writes every key with a native KVS TTL that ends at the expiry, never past 24 h', async () => {
    const snap = { ...generateKestrelPay(), expiresAt: new Date(Date.now() + 2 * 3600e3).toISOString() };
    await saveSnapshot(ACC, snap as never);
    for (const k of keys()) {
      const t = ttls.get(k)!;
      expect(t.unit).toBe('SECONDS');
      expect(t.value).toBeGreaterThan(7100);
      expect(t.value).toBeLessThanOrEqual(7200);
    }
    const now = Date.parse('2026-12-06T00:00:00Z');
    expect(ttlUntil('2026-12-09T00:00:00Z', now).value).toBe(86400);
    expect(ttlUntil('2026-12-05T00:00:00Z', now).value).toBe(60);
    expect(ttlUntil('not a date', now).value).toBe(86400);
  });

  it('round-trips a fresh site snapshot', async () => {
    const snap = { ...generateKestrelPay(), source: 'site', expiresAt: new Date(Date.now() + 3600e3).toISOString() };
    await saveSnapshot(ACC, snap as never);
    const got = await loadSnapshot(ACC);
    expect(got.isDemoData).toBe(false);
    expect(got.expired).toBe(false);
    expect(got.snap.people.length).toBe(snap.people.length);
  });

  it('deletes an expired snapshot on read and falls back to the reference org', async () => {
    const snap = { ...generateKestrelPay(), expiresAt: new Date(Date.now() - 1000).toISOString() };
    await saveSnapshot(ACC, snap as never);
    expect(keys().length).toBeGreaterThan(1);
    const got = await loadSnapshot(ACC);
    expect(got).toMatchObject({ isDemoData: true, expired: true });
    expect(keys()).toEqual([]);
  });

  it('removes tail chunks when a smaller snapshot replaces a larger one', async () => {
    const big = generateKestrelPay();
    const later = new Date(Date.now() + 3600e3).toISOString();
    // Padding forces a multi-chunk save (chunks are 180 KB).
    await saveSnapshot(ACC, { ...big, expiresAt: later, pad: 'x'.repeat(400_000) } as never);
    expect(keys().filter((k) => k.includes(':c:')).length).toBeGreaterThan(2);
    const small = { ...big, edges: [], issues: [], artifacts: [], expiresAt: later };
    await saveSnapshot(ACC, small as never);
    expect(keys().filter((k) => k.includes(':c:'))).toEqual([`snap:v1:${ACC}:c:0`]);
    expect((await loadSnapshot(ACC)).snap.edges).toEqual([]);
  });

  it('uses the reference org when there is no user context', async () => {
    expect(await loadSnapshot(undefined)).toMatchObject({ isDemoData: true, expired: false });
  });
});
