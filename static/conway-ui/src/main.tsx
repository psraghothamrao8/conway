import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/inter/latin-700.css';
import '@fontsource/jetbrains-mono/latin-500.css';
import '@fontsource/jetbrains-mono/latin-600.css';
import '@fontsource/jetbrains-mono/latin-700.css';
import './styles.css';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import * as actions from './lib/actions';
import { clock } from './lib/clock';
import { getState, setState } from './lib/store';
import { playStory, stopStory } from './story/runner';

// Fonts are bundled (no CDN): load the faces the canvas uses before the first frame.
const faces = ['400 12px Inter', '500 12px Inter', '600 12px Inter', '700 12px Inter', '600 12px "JetBrains Mono"', '700 12px "JetBrains Mono"', '500 12px "JetBrains Mono"'];

const qs = new URLSearchParams(location.search);
if (qs.get('theme') === 'dark') setState({ theme: 'dark' });
if (qs.has('nocoach') || qs.has('capture')) setState({ coach: -1 });
if (qs.has('capture')) clock.enterManual();

createRoot(document.getElementById('root')!).render(<App />);

Promise.race([Promise.all(faces.map((f) => document.fonts.load(f).catch(() => null))), new Promise((r) => setTimeout(r, 1200))]).finally(() => actions.boot());

// Hooks for the deterministic video capture script (scripts/capture.mjs).
declare global {
  interface Window {
    __conway: unknown;
  }
}
window.__conway = {
  clock,
  getState,
  setState,
  actions,
  playStory,
  stopStory,
  ready: () => getState().phase === 'ready',
  step: (ms: number) => clock.step(ms),
};
