// Deterministic stills of the Conway UI for design review.
// Usage: node scripts/shoot.mjs <scenario> [outDir]
// Runs the app with ?capture (manual virtual clock) in headless Chrome and steps frames exactly.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const URL = process.env.CONWAY_URL ?? 'http://localhost:5173/';
const scenario = process.argv[2] ?? 'review';
const outDir = process.argv[3] ?? path.resolve('shots');
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.5 });
page.on('console', (m) => m.type() === 'error' && console.log('[page error]', m.text()));
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
const extra = process.env.QS ?? '';
await page.goto(`${URL}?capture&nocoach${extra}`);
await page.waitForFunction(() => !!window.__conway);

async function advance(ms) {
  await page.evaluate(async (ms) => {
    const c = window.__conway;
    const frames = Math.round(ms / (1000 / 60));
    for (let i = 0; i < frames; i++) {
      c.step(1000 / 60);
      await new Promise((r) => setTimeout(r, 0));
    }
  }, ms);
}
async function run(js) {
  await page.evaluate(js);
}
async function shot(name) {
  await page.waitForTimeout(30);
  await page.screenshot({ path: path.join(outDir, `${name}.png`) });
  console.log('shot', name);
}
// boot
for (let i = 0; i < 40; i++) {
  await advance(250);
  if (await page.evaluate(() => window.__conway.ready())) break;
}
await advance(1200);

const scenarios = {
  async review() {
    await shot('01-current');
    await run(() => window.__conway.actions.setLens('org'));
    await advance(1400);
    await shot('02-org');
    await run(() => window.__conway.actions.setLens('current'));
    await advance(500);
    await shot('03-reveal-mid');
    await advance(1400);
    await run(() => window.__conway.actions.setLens('natural'));
    await advance(1600);
    await shot('04-natural');
    await run(() => window.__conway.actions.setLens('current'));
    await advance(1200);
    await run(() => window.__conway.actions.applyMove({ type: 'person', personId: 'kp-ines', to: 'payouts' }));
    await advance(350);
    await shot('05-shockwave');
    await advance(1200);
    await shot('06-guardrail');
  },
  async story() {
    await run(() => { window.__conway.playStory(); });
    const marks = [3000, 9000, 15000, 22000, 31000, 40000, 45000, 52000, 60000, 66000, 72000, 80000, 88000, 95000];
    let t = 0;
    for (const m of marks) {
      await advance(m - t);
      t = m;
      await shot(`story-${String(m / 1000).padStart(3, '0')}s`);
    }
  },
};
await scenarios[scenario]();
await browser.close();
