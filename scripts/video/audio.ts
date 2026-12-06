/**
 * Original, license-free soundtrack for the Conway demo, synthesized locally.
 *   npx tsx scripts/video/audio.ts   (reads video/out/events.json)
 * Writes stems (music.wav, sfx.wav) and a mix (mix.wav), 48 kHz stereo.
 * Music: 100 BPM glassy synth bed; bass enters at 0:10; tension under the
 * bus-factor shockwave; resolves when Rovo's plan lands. SFX are placed from the
 * UI events captured during the deterministic render, so they hit frame-exact.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '../..');
const OUT = path.join(ROOT, 'video/out');
const SR = 48000;
const ev = JSON.parse(fs.readFileSync(path.join(OUT, process.env.EVENTS ?? 'events.json'), 'utf8')) as { durationMs: number; events: { t: number; type: string; data?: any }[] };
const N = Math.ceil(((ev.durationMs + 600) / 1000) * SR);
const musicL = new Float32Array(N);
const musicR = new Float32Array(N);
const sfxL = new Float32Array(N);
const sfxR = new Float32Array(N);

// deterministic noise
let seed = 202612;
const rnd = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};
const TAU = Math.PI * 2;
const SIN = new Float32Array(4096).map((_, i) => Math.sin((i / 4096) * TAU));
const sin = (ph: number) => SIN[((ph * 4096) | 0) & 4095];
const midi = (n: number) => 440 * Math.pow(2, (n - 69) / 12);
const at = (ms: number) => Math.round((ms / 1000) * SR);
const find = (type: string) => ev.events.find((e) => e.type === type)?.t;
const all = (type: string) => ev.events.filter((e) => e.type === type);

// ---------------------------------------------------------------- music sections
const storyStart = find('story:start') ?? 4600;
const shock = find('shockwave') ?? storyStart + 42000;
const rovoThink = find('rovo:thinking') ?? shock + 9000;
const rovoDone = find('rovo:done') ?? rovoThink + 8000;
const closeAt = find('card:close') ?? ev.durationMs - 7200;
const bassIn = 10000;
const BEAT = 600; // 100 BPM
const BAR = BEAT * 4;
// Am9 – Fmaj7 – C(add9) – G6, two bars each
const CHORDS = [
  [57, 60, 64, 67, 71],
  [53, 57, 60, 64, 69],
  [48, 55, 60, 62, 64],
  [55, 59, 62, 64, 67],
];
const TENSE = [45, 52, 55, 60, 63];
const FINAL = [48, 55, 60, 64, 67, 71];

function section(ms: number): 'calm' | 'tense' | 'lift' | 'final' {
  if (ms >= closeAt) return 'final';
  if (ms >= shock - 200 && ms < rovoThink + 400) return 'tense';
  if (ms >= rovoDone) return 'lift';
  return 'calm';
}

function addPad(notes: number[], startMs: number, durMs: number, amp: number, bright: number) {
  const s0 = at(startMs);
  const len = at(durMs);
  const atk = at(900);
  const rel = at(1400);
  for (const n of notes) {
    const f = midi(n);
    const det = [0.9985, 1.0015];
    for (let d = 0; d < 2; d++) {
      const ff = f * det[d];
      let ph = rnd();
      const inc = ff / SR;
      const harm = Math.max(1, Math.round(2 + bright * 4));
      for (let i = 0; i < len + rel && s0 + i < N; i++) {
        const env = i < atk ? i / atk : i < len ? 1 : Math.max(0, 1 - (i - len) / rel);
        let v = 0;
        for (let h = 1; h <= harm; h++) v += sin(ph * h) / (h * h * 0.6 + 0.4);
        ph += inc;
        const s = v * env * amp * 0.11;
        if (d === 0) musicL[s0 + i] += s;
        else musicR[s0 + i] += s;
      }
    }
  }
}

function addPluck(note: number, startMs: number, amp: number, pan: number) {
  const f = midi(note);
  const s0 = at(startMs);
  const len = at(420);
  let ph = 0;
  for (let i = 0; i < len && s0 + i < N; i++) {
    const env = Math.exp(-i / (SR * 0.11));
    const v = (sin(ph) + 0.35 * sin(ph * 2) + 0.12 * sin(ph * 3)) * env * amp;
    ph += f / SR;
    musicL[s0 + i] += v * (1 - pan * 0.5);
    musicR[s0 + i] += v * (1 + pan * 0.5);
  }
}

function addBass(note: number, startMs: number, durMs: number, amp: number) {
  const f = midi(note);
  const s0 = at(startMs);
  const len = at(durMs);
  let ph = 0;
  for (let i = 0; i < len && s0 + i < N; i++) {
    const env = Math.min(1, i / at(60)) * Math.exp(-i / (SR * 0.9));
    const v = (sin(ph) + 0.25 * sin(ph * 2)) * env * amp;
    ph += f / SR;
    musicL[s0 + i] += v;
    musicR[s0 + i] += v;
  }
}

// lay down the bed bar by bar
for (let t = 0; t < closeAt; t += BAR * 2) {
  const sec = section(t + BAR);
  const ci = Math.floor(t / (BAR * 2)) % CHORDS.length;
  const chord = sec === 'tense' ? TENSE : CHORDS[ci];
  addPad(chord, t, BAR * 2, sec === 'tense' ? 0.8 : 1, sec === 'lift' ? 1 : sec === 'tense' ? 0.1 : 0.5);
  for (let b = 0; b < 16; b++) {
    const tt = t + b * (BEAT / 2);
    const s2 = section(tt);
    if (tt > closeAt) break;
    if (s2 === 'tense') {
      if (b % 2 === 0) addPluck(45 + 12, tt, 0.05, 0);
    } else {
      const arp = chord.slice(1).concat(chord[2] + 12);
      addPluck(arp[(b * 3) % arp.length] + 12, tt, s2 === 'lift' ? 0.07 : 0.05, ((b % 4) - 1.5) / 1.5);
    }
    if (tt >= bassIn && s2 !== 'tense' && b % 4 === 0) addBass(chord[0] - 12, tt, BEAT * 2, 0.16);
  }
}
addPad(FINAL, closeAt, Math.max(2000, ev.durationMs - closeAt - 500), 1.1, 0.9);
addBass(36, closeAt + 200, 3000, 0.2);

// master envelope: fade in / out
for (let i = 0; i < N; i++) {
  const t = (i / SR) * 1000;
  const g = Math.min(1, t / 1500) * Math.min(1, Math.max(0, (ev.durationMs - t) / 2500));
  musicL[i] *= g;
  musicR[i] *= g;
}

// ---------------------------------------------------------------- SFX
function put(buf: Float32Array, startMs: number, amp: number, pan = 0) {
  const s0 = at(startMs);
  for (let i = 0; i < buf.length && s0 + i < N; i++) {
    if (s0 + i < 0) continue;
    sfxL[s0 + i] += buf[i] * amp * (1 - pan * 0.6);
    sfxR[s0 + i] += buf[i] * amp * (1 + pan * 0.6);
  }
}
const make = (ms: number, fn: (t: number, i: number) => number) => Float32Array.from({ length: at(ms) }, (_, i) => fn(i / SR, i));
const glass = make(90, (t) => (Math.sin(TAU * 2400 * t) + 0.6 * Math.sin(TAU * 3610 * t) + 0.3 * Math.sin(TAU * 5200 * t)) * Math.exp(-t / 0.014));
const thud = make(420, (t) => Math.sin(TAU * (68 - 30 * Math.min(1, t / 0.3)) * t) * Math.exp(-t / 0.12));
const ping = make(1100, (t) => (Math.sin(TAU * 1150 * t) + 0.2 * Math.sin(TAU * 2300 * t)) * Math.exp(-t / 0.28));
const caution = make(300, (t) => (t < 0.13 ? tri(660 * t) : t > 0.16 ? tri(523 * t) : 0) * 0.8 * Math.exp(-((t % 0.15) / 0.12)));
const chime = make(1600, (t) => (Math.sin(TAU * 880 * t) + 0.5 * Math.sin(TAU * 1320 * 1.003 * t) + 0.25 * Math.sin(TAU * 2210 * t)) * Math.exp(-t / 0.45));
const keyclick = make(14, (t) => (rnd() * 2 - 1) * Math.exp(-t / 0.002));
const shutter = make(120, (t) => (rnd() * 2 - 1) * (Math.exp(-t / 0.006) + (t > 0.05 ? Math.exp(-(t - 0.05) / 0.01) : 0)));
function tri(x: number) {
  const f = x - Math.floor(x);
  return 4 * Math.abs(f - 0.5) - 1;
}
function whoosh(ms: number, up: boolean) {
  let lp = 0;
  return make(ms, (t) => {
    const p = t / (ms / 1000);
    const cutoff = up ? 0.02 + 0.25 * p : 0.27 - 0.25 * p;
    lp += cutoff * ((rnd() * 2 - 1) - lp);
    return lp * Math.pow(Math.sin(Math.PI * p), 2) * 3;
  });
}
function crackle(ms: number) {
  return make(ms, (t, i) => (rnd() < 0.004 ? (rnd() * 2 - 1) : 0) * Math.exp(-t / 0.3) + (i % 97 === 0 ? 0 : 0));
}
function marimba(note: number) {
  const f = midi(note);
  return make(500, (t) => (Math.sin(TAU * f * t) + 0.25 * Math.sin(TAU * f * 4 * t) * Math.exp(-t / 0.03)) * Math.exp(-t / 0.18));
}
function stretch() {
  let ph = 0;
  return make(520, (t) => {
    const f = 160 + 380 * (t / 0.52) + 12 * Math.sin(TAU * 18 * t);
    ph += f / SR;
    return Math.sin(TAU * ph) * Math.sin((Math.PI * t) / 0.52) * 0.6;
  });
}
function cipher() {
  const out = new Float32Array(at(700));
  for (let k = 0; k < 26; k++) {
    const f = 1500 + rnd() * 1800;
    const s0 = at(k * 24);
    for (let i = 0; i < at(14) && s0 + i < out.length; i++) out[s0 + i] += Math.sign(Math.sin(TAU * f * (i / SR))) * 0.5 * Math.exp(-i / (SR * 0.006));
  }
  return out;
}
const warmChord = (() => {
  const b = new Float32Array(at(2600));
  for (const n of [60, 64, 67, 71, 74]) {
    const f = midi(n);
    for (let i = 0; i < b.length; i++) {
      const t = i / SR;
      b[i] += (Math.sin(TAU * f * t) + 0.3 * Math.sin(TAU * f * 2 * t)) * Math.min(1, t / 0.25) * Math.exp(-t / 1.1) * 0.25;
    }
  }
  return b;
})();
const success = (() => {
  const b = new Float32Array(at(900));
  [[1318.5, 0], [1975.5, 0.11]].forEach(([f, d]) => {
    for (let i = at(d * 1000); i < b.length; i++) {
      const t = i / SR - d;
      b[i] += Math.sin(TAU * f * t) * Math.exp(-t / 0.22) * 0.6;
    }
  });
  return b;
})();

let lastCaptionStep = -2;
let typeCount = 0;
for (const e of ev.events) {
  const t = e.t;
  switch (e.type) {
    case 'cold:drag':
      put(whoosh(900, false), t, 0.12);
      put(thud, t + 950, 0.18);
      break;
    case 'cold:cal':
      put(ping, t, 0.12);
      break;
    case 'cold:alert':
      put(thud, t, 0.6);
      put(caution, t + 120, 0.3);
      put(caution, t + 900, 0.18);
      break;
    case 'card:proof':
      put(whoosh(800, true), t, 0.16);
      put(glass, t + 500, 0.18);
      break;
    case 'card:intro':
      put(glass, t + 700, 0.35);
      put(whoosh(900, true), t + 150, 0.18);
      break;
    case 'lens': {
      const { from, to } = e.data;
      if (from === 'org' && to === 'current') {
        put(glass, t, 0.4);
        put(whoosh(1000, true), t + 40, 0.3);
        put(crackle(700), t + 420, 0.5);
      } else if (to === 'natural') {
        put(whoosh(800, true), t, 0.22);
        put(chime, t + 480, 0.28);
      } else if (to === 'diff') {
        put(whoosh(600, false), t, 0.16);
        put(marimba(79), t + 300, 0.12);
        put(marimba(84), t + 420, 0.12);
      } else put(whoosh(600, false), t, 0.14);
      break;
    }
    case 'caption':
      if (e.data.step === 5 && lastCaptionStep !== 5) put(stretch(), t + 1500, 0.2);
      if (e.data.step !== lastCaptionStep && !ev.events.some((x) => x.type === 'vo')) put(glass, t, 0.06, 0.3);
      lastCaptionStep = e.data.step;
      break;
    case 'spotlight':
      put(ping, t, 0.16);
      break;
    case 'drop':
      put(thud, t, 0.35);
      break;
    case 'shockwave':
      put(thud, t, 0.7);
      put(ping, t + 40, 0.3);
      put(caution, t + 260, 0.22);
      break;
    case 'undo':
      put(whoosh(500, false), t, 0.2);
      break;
    case 'type':
      if (typeCount++ % 2 === 0) put(keyclick, t, 0.25, rnd() - 0.5);
      break;
    case 'rovo:thinking':
      put(marimba(76), t, 0.14);
      put(marimba(83), t + 120, 0.14);
      break;
    case 'replay':
      put(marimba([72, 74, 76, 79, 81, 84, 86][Math.min(6, (e.data?.n ?? 1) - 1)]), t, 0.32, ((e.data?.n ?? 1) - 3.5) / 4);
      break;
    case 'rovo:done':
      put(warmChord, t, 0.55);
      break;
    case 'anonymise':
      put(cipher(), t, 0.16);
      break;
    case 'publish:publishing':
      put(shutter, t, 0.5);
      break;
    case 'publish:done':
      put(success, t, 0.3);
      break;
    case 'card:mcp':
      put(whoosh(700, true), t, 0.16);
      break;
    case 'card:arch':
      for (const d of [300, 420, 540, 1100, 1700, 2600, 2750, 2900, 3050]) put(glass, t + d, 0.07, (d % 3) / 3 - 0.33);
      break;
    case 'card:close':
      put(warmChord, t + 200, 0.45);
      break;
  }
}

// ---------------------------------------------------------------- mix & write
function peak(...bufs: Float32Array[]) {
  let p = 0;
  for (const b of bufs) for (let i = 0; i < b.length; i++) p = Math.max(p, Math.abs(b[i]));
  return p;
}
function writeWav(file: string, L: Float32Array, R: Float32Array, gain: number) {
  const data = Buffer.alloc(L.length * 4);
  for (let i = 0; i < L.length; i++) {
    const l = Math.tanh(L[i] * gain);
    const r = Math.tanh(R[i] * gain);
    data.writeInt16LE(Math.round(l * 32000), i * 4);
    data.writeInt16LE(Math.round(r * 32000), i * 4 + 2);
  }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(2, 22);
  h.writeUInt32LE(SR, 24);
  h.writeUInt32LE(SR * 4, 28);
  h.writeUInt16LE(4, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([h, data]));
}
const mp = peak(musicL, musicR);
const sp = peak(sfxL, sfxR);
// music sits well under the effects (and leaves room for a voice-over later)
const mg = 0.32 / mp;
const sg = 0.7 / sp;
writeWav(path.join(OUT, 'music.wav'), musicL, musicR, 0.8 / mp);
writeWav(path.join(OUT, 'sfx.wav'), sfxL, sfxR, 0.8 / sp);
const mixL = new Float32Array(N);
const mixR = new Float32Array(N);
for (let i = 0; i < N; i++) {
  mixL[i] = musicL[i] * mg + sfxL[i] * sg;
  mixR[i] = musicR[i] * mg + sfxR[i] * sg;
}
writeWav(path.join(OUT, 'mix.wav'), mixL, mixR, 1);
console.log(`audio: ${(N / SR).toFixed(1)} s · events ${ev.events.length} · shock@${(shock / 1000).toFixed(1)}s rovoDone@${(rovoDone / 1000).toFixed(1)}s`);
