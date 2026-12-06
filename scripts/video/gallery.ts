/**
 * Devpost gallery stills (full 16:9 frames, 1600×900) pulled from the final render at story beats.
 *   npx tsx scripts/video/gallery.ts   → docs/gallery/*.png
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(__dirname, '../..');
const OUT = path.join(ROOT, 'docs/gallery');
fs.mkdirSync(OUT, { recursive: true });
const ev = JSON.parse(fs.readFileSync(path.join(ROOT, 'video/out/events.json'), 'utf8')) as { events: { t: number; type: string; data?: any }[] };
const beat = (k: string) => ev.events.find((e) => e.type === 'beat' && e.data?.key === k)?.t;
const card = (k: string) => ev.events.find((e) => e.type === `card:${k}`)?.t;
const vo = (k: string) => ev.events.find((e) => e.type === 'vo' && e.data?.key === k);

const shots: [string, number | undefined][] = [
  ['1-work-graph', (beat('s3') ?? 0) - 600],
  ['2-natural-teams', (beat('s6a') ?? 0) - 1500],
  ['3-bus-factor-shockwave', (beat('s6b') ?? 0) + 4200],
  ['4-rovo-plan', (beat('s8') ?? 0) - 900],
  ['5-anonymise', (beat('s10') ?? 0) - 800],
  ['6-live-in-jira', (card('proof') ?? 0) + 2600],
  ['7-confluence-brief', (card('proof') ?? 0) + (vo('proof')?.data.ms ?? 7000) * 0.55 + 1500],
  ['8-cold-open', (vo('cold2')?.t ?? 0) + (vo('cold2')?.data.ms ?? 10000) * 0.85],
];
for (const [name, t] of shots) {
  if (!t || t < 0) continue;
  const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', (t / 1000).toFixed(3), '-i', path.join(ROOT, 'video/out/conway-final.mp4'), '-frames:v', '1', '-vf', 'scale=1600:900:flags=lanczos', path.join(OUT, `${name}.png`)]);
  console.log(r.status === 0 ? `✓ ${name} @ ${(t / 1000).toFixed(1)}s` : `✗ ${name}`);
}
