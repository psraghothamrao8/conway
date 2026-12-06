/**
 * Snapshot storage in Forge KVS. Only the compact graph is stored, chunked
 * (≤ 180 KB per key, KVS values max out at 240 KB). Every key is written with a
 * native KVS TTL ending at the snapshot's expiry (≤ 24 h), so Forge deletes it even if
 * nobody reads it again; loadSnapshot also deletes an expired snapshot it finds.
 */
import { kvs } from '@forge/kvs';
import { expandEdges, generateKestrelPay, type CompactEdge, type Snapshot } from '../engine';

const CHUNK = 180_000;
const DAY_MS = 864e5;

/** Seconds until `expiresAt`, clamped to 1 min – 24 h: the privacy promise is never longer than a day. */
export function ttlUntil(expiresAt: string, now = Date.now()): { value: number; unit: 'SECONDS' } {
  const left = Math.floor((Date.parse(expiresAt) - now) / 1000);
  return { value: Math.min(DAY_MS / 1000, Math.max(60, Number.isFinite(left) ? left : DAY_MS / 1000)), unit: 'SECONDS' };
}
const metaKey = (accountId: string) => `snap:v1:${accountId}:meta`;
const chunkKey = (accountId: string, n: number) => `snap:v1:${accountId}:c:${n}`;

interface Meta {
  chunks: number;
  bytes: number;
  ingestedAt: string;
  expiresAt: string;
}

export async function saveSnapshot(accountId: string, snap: Snapshot): Promise<Meta> {
  const old = await kvs.get<Meta>(metaKey(accountId)).catch(() => undefined);
  const json = JSON.stringify(snap);
  const chunks = Math.ceil(json.length / CHUNK);
  const meta: Meta = { chunks, bytes: json.length, ingestedAt: snap.ingestedAt, expiresAt: snap.expiresAt ?? new Date(Date.now() + DAY_MS).toISOString() };
  const opts = { ttl: ttlUntil(meta.expiresAt) };
  for (let i = 0; i < chunks; i++) await kvs.set(chunkKey(accountId, i), json.slice(i * CHUNK, (i + 1) * CHUNK), opts);
  await kvs.set(metaKey(accountId), meta, opts);
  // A smaller snapshot than last time would leave the old tail chunks behind.
  for (let i = chunks; i < (old?.chunks ?? 0); i++) await kvs.delete(chunkKey(accountId, i));
  return meta;
}

/** Deletes a user's snapshot. Meta goes first, so a half-deleted snapshot is never read. */
export async function deleteSnapshot(accountId: string, chunks: number): Promise<void> {
  await kvs.delete(metaKey(accountId));
  for (let i = 0; i < chunks; i++) await kvs.delete(chunkKey(accountId, i));
}

/**
 * The caller's site snapshot, or the reference org. A snapshot past its 24-hour expiry
 * is deleted on read (`expired: true`), so collaboration data never outlives the promise.
 */
export async function loadSnapshot(accountId: string | undefined): Promise<{ snap: Snapshot; isDemoData: boolean; expired: boolean }> {
  if (accountId) {
    try {
      const meta = await kvs.get<Meta>(metaKey(accountId));
      if (meta) {
        if (Date.parse(meta.expiresAt) <= Date.now()) {
          await deleteSnapshot(accountId, meta.chunks);
          return { snap: reference(), isDemoData: true, expired: true };
        }
        let json = '';
        for (let i = 0; i < meta.chunks; i++) json += (await kvs.get<string>(chunkKey(accountId, i))) ?? '';
        const snap = JSON.parse(json) as Snapshot & { compactEdges?: CompactEdge[] };
        if (snap.compactEdges) {
          snap.edges = expandEdges(snap.compactEdges);
          delete snap.compactEdges;
        }
        return { snap, isDemoData: false, expired: false };
      }
    } catch {
      /* fall through to the reference org */
    }
  }
  return { snap: reference(), isDemoData: true, expired: false };
}

let ref: Snapshot | null = null;
export function reference(): Snapshot {
  if (!ref) ref = generateKestrelPay();
  return ref;
}
