/**
 * Deterministic 1080p60 render of the Conway demo.
 *   npx tsx scripts/video/render.ts            → video/out/conway-silent.mp4 + video/out/events.json
 * Every frame is produced by stepping the app's virtual clock by 1/60 s, so the
 * output is perfectly smooth regardless of machine speed. Numbers on the cards
 * come from the same engine the app uses.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chromium, type Page } from 'playwright-core';
import { generateKestrelPay, parseConstraints, rebalanceOrg, STORY_PROMPT } from '../../src/engine';

const ROOT = path.resolve(__dirname, '../..');
const OUT = path.join(ROOT, 'video/out');
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const FPS = 60;
const DT = 1000 / FPS;
const PORT = 5199;
const ONLY = process.env.ONLY; // e.g. ONLY=intro for a quick test
const LIMIT_S = Number(process.env.LIMIT_S ?? 0); // stop the story after N seconds (quick look)
fs.mkdirSync(OUT, { recursive: true });

// ---------------------------------------------------------------- voice-over timing (video/vo/tts.py)
const VO_DUR = path.join(ROOT, 'video/vo/out/durations.json');
const vo: Record<string, number> = fs.existsSync(VO_DUR) ? JSON.parse(fs.readFileSync(VO_DUR, 'utf8')) : {};
const voMs = (k: string) => vo[k] ?? 0;
const PROOF_DIR = path.join(ROOT, 'video/proof');

// ---------------------------------------------------------------- camera rig (CSS transform on #root; DSF 2 keeps zooms crisp)
type Cam = { z: number; cx: number; cy: number };
const VW = 1440;
const VH = 810;
const clampCam = (c: Cam): Cam => {
  const w = VW / c.z;
  const h = VH / c.z;
  return { z: c.z, cx: Math.min(VW - w / 2, Math.max(w / 2, c.cx)), cy: Math.min(VH - h / 2, Math.max(h / 2, c.cy)) };
};
const FULL: Cam = { z: 1, cx: 720, cy: 405 };
// Shot list per story beat: [ms after the beat, move duration, target]
const SHOTS: Record<string, [number, number, Cam][]> = {
  // Graph shots keep the top bar whole (or out) and the dials bar out; dial shots show it whole.
  s1: [[0, 1000, { z: 1.08, cx: 680, cy: 375 }], [1000, 5200, { z: 1.2, cx: 600, cy: 337 }]],
  s2: [[0, 700, { z: 1.0, cx: 720, cy: 405 }], [1300, 6500, { z: 1.2, cx: 600, cy: 337 }]],
  s3: [[150, 1300, { z: 1.42, cx: 720, cy: 760 }]],
  s4: [[250, 1400, { z: 1.3, cx: 960, cy: 370 }]],
  s5: [[0, 1300, { z: 1.08, cx: 680, cy: 375 }], [1500, 7500, { z: 1.2, cx: 600, cy: 337 }]],
  s6a: [[0, 1400, { z: 1.32, cx: 500, cy: 363 }]],
  s6b: [[2300, 1500, { z: 1.45, cx: 1000, cy: 330 }]],
  s7a: [[500, 1500, { z: 1.5, cx: 1000, cy: 322 }]],
  s7b: [[0, 1600, FULL]],
  s8: [[0, 1400, { z: 1.2, cx: 600, cy: 337 }]],
  s9: [[0, 1500, { z: 1.38, cx: 500, cy: 365 }]],
  s10: [[400, 1500, { z: 1.12, cx: 720, cy: 405 }]],
  end: [[0, 900, FULL]],
};
const easeIO = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
class Rig {
  cam: Cam = { ...FULL };
  moves: { start: number; dur: number; to: Cam; from?: Cam }[] = [];
  add(at: number, dur: number, to: Cam) {
    this.moves.push({ start: at, dur, to: clampCam(to) });
    this.moves.sort((a, b) => a.start - b.start);
  }
  at(t: number): Cam {
    let active: (typeof this.moves)[number] | undefined;
    for (const m of this.moves) {
      if (m.start > t) break;
      if (!m.from) m.from = { ...this.cam };
      active = m;
    }
    if (active) {
      const p = easeIO(Math.min(1, Math.max(0, (t - active.start) / active.dur)));
      const f = active.from!;
      this.cam = { z: f.z + (active.to.z - f.z) * p, cx: f.cx + (active.to.cx - f.cx) * p, cy: f.cy + (active.to.cy - f.cy) * p };
    }
    return this.cam;
  }
}

// ---------------------------------------------------------------- static server
const FONT_DIRS = [path.join(ROOT, 'static/conway-ui/node_modules/@fontsource/inter/files'), path.join(ROOT, 'static/conway-ui/node_modules/@fontsource/jetbrains-mono/files')];
const MIME: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const url = decodeURIComponent((req.url ?? '/').split('?')[0]);
  let file: string | null = null;
  if (url.startsWith('/app/')) file = path.join(ROOT, 'static/conway-ui/build', url.slice(5) || 'index.html');
  else if (url.startsWith('/cards/')) file = path.join(ROOT, 'video/cards', url.slice(7));
  else if (url.startsWith('/proof/')) file = path.join(PROOF_DIR, url.slice(7));
  else if (url.startsWith('/fonts/')) file = FONT_DIRS.map((d) => path.join(d, url.slice(7))).find((f) => fs.existsSync(f)) ?? null;
  if (!file || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404);
    return res.end();
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

// ---------------------------------------------------------------- engine numbers for the cards
const snap = generateKestrelPay();
const plan = rebalanceOrg(snap, parseConstraints(STORY_PROMPT).constraints);
const pct = (x: number) => `${Math.round(x * 100)}%`;
const handoffCut = Math.round((1 - plan.after.handoffs / plan.before.handoffs) * 100);
const waitDays = Math.round((plan.waitingRemovedHours / 24) * 10) / 10;

const json = (o: unknown) => JSON.stringify(o);
const mcpLines: { text: string; type?: boolean; pause?: number; html?: string }[] = [
  { text: '→ POST https://mcp.atlassian.com/forge/625815a2-22ca-4905-9b58-798478858c7c', type: true, pause: 120 },
  { text: json({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'rebalance-org', arguments: { maxHandoffs: 2, maxCognitiveLoad: 80, maxOrphans: 0, maxMoves: 6 } } }), type: true, pause: 380 },
  { text: '' },
  { text: `← 200 OK · result (deterministic engine output)`, html: `<span class="g">← 200 OK</span> <span class="c">· result (deterministic engine output)</span>`, pause: 160 },
  { text: '{', pause: 0 },
  { text: `  "dataset": "Kestrel Pay", "isDemoData": true,`, html: `  <span class="k">"dataset"</span>: <span class="s">"Kestrel Pay"</span>, <span class="k">"isDemoData"</span>: <span class="n">true</span>,` },
  { text: `  "feasible": ${plan.feasible},`, html: `  <span class="k">"feasible"</span>: <span class="n">${plan.feasible}</span>,` },
  { text: '  "steps": [', html: '  <span class="k">"steps"</span>: [' },
  ...plan.steps.map((s, i) => {
    const t = `    "${i + 1}. ${s.label}"${i < plan.steps.length - 1 ? ',' : ''}`;
    return { text: t, html: `    <span class="s">"${i + 1}. ${s.label.replace(/&/g, '&amp;')}"</span>${i < plan.steps.length - 1 ? ',' : ''}` };
  }),
  { text: '  ],' },
  {
    text: `  "after": { "handoffsPerEpic": ${plan.after.handoffs.toFixed(2)}, "orphanedRunbooks": ${plan.after.orphaned}, "peakCognitiveLoad": "${pct(plan.after.peakLoad)}" },`,
    html: `  <span class="k">"after"</span>: { <span class="k">"handoffsPerEpic"</span>: <span class="n">${plan.after.handoffs.toFixed(2)}</span>, <span class="k">"orphanedRunbooks"</span>: <span class="n">${plan.after.orphaned}</span>, <span class="k">"peakCognitiveLoad"</span>: <span class="s">"${pct(plan.after.peakLoad)}"</span> },`,
  },
  {
    text: `  "search": "Deterministic beam search (K=8): ${plan.explored} states"`,
    html: `  <span class="k">"search"</span>: <span class="s">"Deterministic beam search (K=8): ${plan.explored.toLocaleString()} states"</span>`,
  },
  { text: '}' },
];
const closeData = {
  stats: [
    { v: `−${handoffCut}%`, num: handoffCut, fmt: '−{}%', l: `handoffs per epic (${plan.before.handoffs.toFixed(2)} → ${plan.after.handoffs.toFixed(2)})` },
    { v: `${plan.after.orphaned}`, num: null, fmt: '{}', l: `orphaned runbooks (was ${plan.before.orphaned}; a naive move made 6)` },
    { v: pct(plan.after.peakLoad), num: Math.round(plan.after.peakLoad * 100), fmt: '{}%', l: 'peak cognitive load; every team under 80%' },
    { v: `≈${waitDays}d`, num: waitDays, fmt: '≈{}d', dec: 1, l: 'waiting removed per epic (estimate from 90-day history)' },
  ],
  fine: 'Kestrel Pay is a synthetic reference org. Every number comes from the same deterministic engine that runs on your site.',
};

// ---------------------------------------------------------------- capture
type Ev = { t: number; type: string; data?: unknown };
const events: Ev[] = [];
let frameNo = 0;
const tNow = () => (frameNo * 1000) / FPS;

async function main() {
  await new Promise<void>((r) => server.listen(PORT, r));
  const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-', '-vf', 'scale=1920:1080:flags=lanczos', '-c:v', 'libx264', '-preset', 'medium', '-crf', '15', '-pix_fmt', 'yuv420p', '-r', String(FPS), '-movflags', '+faststart', path.join(OUT, ONLY ? `test-${ONLY}.mp4` : 'conway-silent.mp4')], { stdio: ['pipe', 'inherit', 'inherit'] });
  const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--hide-scrollbars', '--force-color-profile=srgb'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 810 }, deviceScaleFactor: 2 });
  const voAt = (key: string, t: number) => {
    if (voMs(key)) events.push({ t, type: 'vo', data: { key, ms: voMs(key) } });
  };

  async function frame(page: Page) {
    const buf = await page.screenshot({ type: 'jpeg', quality: 92, timeout: 180000 });
    if (!ff.stdin.write(buf)) await once(ff.stdin, 'drain');
    frameNo++;
    if (frameNo % 300 === 0) console.log(`  frame ${frameNo} (${(tNow() / 1000).toFixed(1)}s)`);
  }

  // ---- cards
  const cards = await ctx.newPage();
  await cards.goto(`http://localhost:${PORT}/cards/cards.html?card=intro`);
  await cards.evaluate(async () => {
    await document.fonts.ready;
  });
  async function card(name: string, ms: number, data?: unknown) {
    const start = tNow();
    events.push({ t: start, type: `card:${name}` });
    await cards.evaluate(
      ([n, d]) => {
        (window as any).CARD_DATA = d;
        (window as any).setCard(n);
      },
      [name, { dur: ms, ...((data as object) ?? {}) }] as const,
    );
    if (name === 'proof') await cards.evaluate(() => Promise.all([...document.images].map((i) => (i.complete ? null : new Promise((r) => (i.onload = i.onerror = r))))));
    for (let t = 0; t < ms; t += DT) {
      await cards.evaluate((tt) => (window as any).setT(tt), t);
      await frame(cards);
    }
  }

  if (!ONLY || ONLY === 'cold') {
    const t1 = voMs('cold1') + 700;
    const t2 = voMs('cold2') || 11000;
    voAt('cold1', tNow() + 250);
    voAt('cold2', tNow() + t1);
    events.push({ t: tNow() + t1 + 0.06 * t2, type: 'cold:drag' }, { t: tNow() + t1 + 0.27 * t2, type: 'cold:cal' }, { t: tNow() + t1 + 0.5 * t2, type: 'cold:alert' });
    await card('cold', t1 + t2 + 1100, { t1, t2 });
  }
  if (!ONLY || ONLY === 'intro') {
    voAt('intro', tNow() + 900);
    await card('intro', Math.max(4600, voMs('intro') + 1700));
  }

  // ---- app: Story Mode on the virtual clock
  if (!ONLY || ONLY === 'story') {
    const app = await ctx.newPage();
    app.on('pageerror', (e) => console.log('[pageerror]', e.message));
    await app.goto(`http://localhost:${PORT}/app/index.html?capture&nocoach`);
    await app.waitForFunction(() => !!(window as any).__conway);
    await app.evaluate((v) => {
      (window as any).__vo = v;
      (window as any).__beatLog = [];
      const st = document.createElement('style');
      st.textContent = '.storybar{display:none!important} .story-btn{visibility:hidden!important} .published{visibility:hidden!important} #root{transform-origin:0 0; will-change:transform}';
      document.head.appendChild(st);
    }, vo);
    const rig = new Rig();
    let beatsSeen = 0;
    let storyT0 = 0;
    const step = (n: number) =>
      app.evaluate(async (n) => {
        const c = (window as any).__conway;
        for (let i = 0; i < n; i++) {
          c.step(1000 / 60);
          await new Promise((r) => setTimeout(r, 0));
        }
      }, n);
    for (let i = 0; i < 80 && !(await app.evaluate(() => (window as any).__conway.ready())); i++) await step(15);
    await app.evaluate(() => (window as any).__conway.actions.setLens('org'));
    await step(100);
    await app.evaluate(() => {
      (window as any).__conway.playStory();
    });
    events.push({ t: tNow(), type: 'story:start' });
    storyT0 = tNow();
    let prev: any = null;
    let tail = -1;
    for (let i = 0; i < 60 * 130; i++) {
      await step(1);
      const s = await app.evaluate((seen) => {
        const st = (window as any).__conway.getState();
        const log = ((window as any).__beatLog ?? []) as { key: string }[];
        return {
          beats: log.slice(seen).map((b) => b.key),
          lens: st.lens,
          moves: st.moves.length,
          step: st.story?.step ?? -1,
          caption: st.story?.caption ?? '',
          anon: st.anonymise,
          pub: st.publish.open ? st.publish.stage : 'closed',
          rovo: st.rovo.status,
          replay: st.rovo.replayIndex,
          prompt: st.rovo.prompt.length,
          sel: st.selection?.type ?? null,
          breach: st.breach?.at ?? null,
          drawer: st.drawer,
        };
      }, beatsSeen);
      for (const key of s.beats) {
        const t = tNow();
        beatsSeen++;
        events.push({ t, type: 'beat', data: { key } });
        voAt(key, t + (key === 's6b' ? 500 : 250));
        for (const [at, dur, to] of SHOTS[key] ?? []) rig.add(t + at, dur, to);
      }
      const cam = rig.at(tNow());
      await app.evaluate((c) => {
        const r = document.getElementById('root')!;
        r.style.transform = `translate(${720 - c.cx * c.z}px, ${405 - c.cy * c.z}px) scale(${c.z})`;
      }, cam);
      if (LIMIT_S && tNow() - storyT0 > LIMIT_S * 1000) break;
      if (prev) {
        const t = tNow();
        if (s.lens !== prev.lens) events.push({ t, type: 'lens', data: { from: prev.lens, to: s.lens } });
        if (s.caption !== prev.caption && s.caption) events.push({ t, type: 'caption', data: { step: s.step, text: s.caption } });
        if (s.moves > prev.moves) events.push({ t, type: s.rovo === 'replaying' ? 'replay' : 'drop', data: { n: s.moves } });
        if (s.moves < prev.moves) events.push({ t, type: 'undo' });
        if (s.breach !== prev.breach && s.breach != null) events.push({ t, type: 'shockwave' });
        if (s.anon !== prev.anon) events.push({ t, type: 'anonymise' });
        if (s.pub !== prev.pub) events.push({ t, type: `publish:${s.pub}` });
        if (s.rovo !== prev.rovo) events.push({ t, type: `rovo:${s.rovo}` });
        if (s.prompt > prev.prompt) events.push({ t, type: 'type' });
        if (s.sel !== prev.sel && s.sel === 'edge') events.push({ t, type: 'spotlight' });
        if (s.drawer !== prev.drawer) events.push({ t, type: s.drawer ? 'drawer:open' : 'drawer:close' });
        if (s.step === -1 && prev.step !== -1 && tail < 0) tail = i;
      }
      prev = s;
      await frame(app);
      if (tail >= 0 && i - tail > 75) break;
    }
    events.push({ t: tNow(), type: 'story:end' });
    await app.close();
  }

  if (!ONLY || ONLY === 'proof') {
    const shots = fs.existsSync(PROOF_DIR) ? JSON.parse(fs.readFileSync(path.join(PROOF_DIR, 'shots.json'), 'utf8')) : [];
    if (shots.length) {
      voAt('proof', tNow() + 500);
      await card('proof', Math.max(12000, voMs('proof') + 2200), { imgs: shots.map((x: any) => ({ src: `/proof/${x.file}`, label: x.label, url: x.url })) });
    }
  }
  if (!ONLY || ONLY === 'mcp') {
    voAt('mcp', tNow() + 600);
    await card('mcp', Math.max(9200, voMs('mcp') + 2000), { lines: mcpLines });
  }
  if (!ONLY || ONLY === 'arch') {
    voAt('arch', tNow() + 500);
    await card('arch', Math.max(8000, voMs('arch') + 1800));
  }
  if (!ONLY || ONLY === 'close') {
    voAt('close', tNow() + 900);
    await card('close', Math.max(7200, voMs('close') + 4200), closeData);
  }
  events.push({ t: tNow(), type: 'end' });

  ff.stdin.end();
  await once(ff, 'close');
  await browser.close();
  server.close();
  fs.writeFileSync(path.join(OUT, ONLY ? `events-${ONLY}.json` : 'events.json'), JSON.stringify({ fps: FPS, frames: frameNo, durationMs: tNow(), events, plan: { before: plan.before, after: plan.after, steps: plan.steps.map((s) => s.label), waitDays } }, null, 1));
  console.log(`done: ${frameNo} frames, ${(tNow() / 1000).toFixed(1)} s`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
