/**
 * Final mix + mux for the voiced cut.
 *   npx tsx scripts/video/mix.ts   (after render.ts, audio.ts and video/vo/tts.py)
 * Places each Kokoro voice clip on its beat (events.json "vo"), polishes the voice,
 * ducks the music under it, normalises to -14 LUFS (YouTube), muxes with the silent
 * render, and writes YouTube captions (conway.srt) from the same timings.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(__dirname, '../..');
const OUT = path.join(ROOT, 'video/out');
const VO = path.join(ROOT, 'video/vo/out');
const ev = JSON.parse(fs.readFileSync(path.join(OUT, process.env.EVENTS ?? 'events.json'), 'utf8')) as { durationMs: number; events: { t: number; type: string; data?: any }[] };
const script = JSON.parse(fs.readFileSync(path.join(ROOT, 'video/vo/script.json'), 'utf8')) as { lines: { key: string; text: string }[] };
const voEv = ev.events.filter((e) => e.type === 'vo' && fs.existsSync(path.join(VO, `${e.data.key}.wav`)));

// ---------------------------------------------------------------- captions (SRT)
const ts = (ms: number) => {
  const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000), s = Math.floor((ms % 60000) / 1000), x = Math.round(ms % 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(x).padStart(3, '0')}`;
};
function chunks(text: string, max = 84): string[] {
  const parts = text.match(/[^.!?:]+[.!?:]?/g)?.map((x) => x.trim()).filter(Boolean) ?? [text];
  const out: string[] = [];
  for (const p of parts) {
    if (p.length <= max) { out.push(p); continue; }
    let cur = '';
    for (const w of p.split(/(?<=,)\s+|\s+/)) {
      if ((cur + ' ' + w).trim().length > max && cur) { out.push(cur.trim()); cur = w; } else cur = `${cur} ${w}`;
    }
    if (cur.trim()) out.push(cur.trim());
  }
  return out;
}
let srt = '';
let n = 1;
for (const e of voEv) {
  const line = script.lines.find((l) => l.key === e.data.key);
  if (!line) continue;
  const cs = chunks(line.text);
  const total = cs.reduce((a, c) => a + c.length, 0);
  let t = e.t;
  for (const c of cs) {
    const d = (e.data.ms * c.length) / total;
    srt += `${n++}\n${ts(t)} --> ${ts(t + d - 40)}\n${c}\n\n`;
    t += d;
  }
}
fs.writeFileSync(path.join(OUT, 'conway.srt'), srt);

// ---------------------------------------------------------------- ffmpeg graph
const args = ['-y', '-loglevel', 'error', '-i', path.join(OUT, process.env.SILENT ?? 'conway-silent.mp4'), '-i', path.join(OUT, 'music.wav'), '-i', path.join(OUT, 'sfx.wav')];
voEv.forEach((e) => args.push('-i', path.join(VO, `${e.data.key}.wav`)));
const f: string[] = [];
voEv.forEach((e, i) => f.push(`[${i + 3}:a]aresample=48000,adelay=${Math.round(e.t)}:all=1[v${i}]`));
f.push(`${voEv.map((_, i) => `[v${i}]`).join('')}amix=inputs=${voEv.length}:normalize=0:dropout_transition=0,` +
  // voice polish: rumble cut, gentle compression, presence lift, a touch of air
  `highpass=f=80,acompressor=threshold=0.08:ratio=3:attack=8:release=180:makeup=2,equalizer=f=3200:t=q:w=1.2:g=2.5,equalizer=f=9000:t=q:w=1.5:g=1.5,` +
  `apad=whole_dur=${Math.ceil(ev.durationMs / 1000) + 1},pan=stereo|c0=c0|c1=c0,asplit=2[voice][key]`);
f.push(`[1:a]volume=0.42[mus]`);
f.push(`[mus][key]sidechaincompress=threshold=0.015:ratio=8:attack=25:release=450:makeup=1[duck]`);
f.push(`[2:a]volume=0.55[sfx]`);
f.push(`[voice][duck][sfx]amix=inputs=3:normalize=0:duration=first,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000[mix]`);
args.push('-filter_complex', f.join(';'), '-map', '0:v', '-map', '[mix]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '256k', '-shortest', '-movflags', '+faststart', path.join(OUT, process.env.FINAL ?? 'conway-final.mp4'));
const r = spawnSync('ffmpeg', args, { stdio: 'inherit' });
if (r.status !== 0) process.exit(r.status ?? 1);
console.log(`mixed ${voEv.length} voice clips → video/out/conway-final.mp4 · captions → video/out/conway.srt`);
