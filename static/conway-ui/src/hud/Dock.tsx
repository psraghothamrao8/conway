import { useRef } from 'react';
import { ShieldAlert, ShieldCheck, Sparkles } from 'lucide-react';
import { STORY_PROMPT } from '@engine';
import { getState, setState, useStore, type DialId } from '../lib/store';
import * as actions from '../lib/actions';
import { clamp01, clock, ease } from '../lib/clock';
import { useClockFrame, useSpring } from '../lib/useClock';

interface DialSpec {
  id: DialId;
  label: string;
  min: number;
  max: number;
  /** thresholds in value units: good ≤ g, warn ≤ w, else bad */
  g: number;
  w: number;
  fmt: (v: number) => string;
  delta: (now: number, base: number) => string;
  pick: (m: NonNullable<ReturnType<typeof getState>['metrics']>) => number;
  hint: string;
}

const DIALS: DialSpec[] = [
  {
    id: 'handoffs',
    label: 'Handoffs / epic',
    min: 0,
    max: 8,
    g: 2,
    w: 3.5,
    fmt: (v) => v.toFixed(2),
    delta: (a, b) => signed(a - b, 2),
    pick: (m) => m.handoffs,
    hint: 'Assignee team changes + cross-team blocking links + extra active teams, per epic',
  },
  {
    id: 'coupling',
    label: 'Coupling',
    min: 0,
    max: 0.8,
    g: 0.3,
    w: 0.38,
    fmt: (v) => v.toFixed(2),
    delta: (a, b) => signed(a - b, 2),
    pick: (m) => m.coupling,
    hint: 'Share of collaboration weight that crosses team boundaries',
  },
  {
    id: 'orphaned',
    label: 'Orphaned',
    min: 0,
    max: 10,
    g: 0,
    w: 2,
    fmt: (v) => String(Math.round(v)),
    delta: (a, b) => signed(Math.round(a) - Math.round(b), 0),
    pick: (m) => m.orphaned,
    hint: 'Runbooks whose owning team holds <25% of authorship or none of the bus-factor set',
  },
  {
    id: 'load',
    label: 'Peak load',
    min: 0,
    max: 1,
    g: 0.7,
    w: 0.8,
    fmt: (v) => `${Math.round(v * 100)}%`,
    delta: (a, b) => {
      const d = Math.round((a - b) * 100);
      return d === 0 ? '0 pts' : `${d < 0 ? '−' : '+'}${Math.abs(d)} pts`;
    },
    pick: (m) => m.peakLoad,
    hint: 'Highest team cognitive load: domain spread, active items per engineer, external coupling',
  },
];

function signed(x: number, d: number): string {
  if (Math.abs(x) < Math.pow(10, -d) / 2) return d ? (0).toFixed(d) : '0';
  return `${x < 0 ? '−' : '+'}${Math.abs(x).toFixed(d)}`;
}

export function Dock() {
  const metrics = useStore((s) => s.metrics);
  const baseline = useStore((s) => s.baseline);
  const ghost = useStore((s) => s.ghost);
  const lens = useStore((s) => s.lens);
  const drawerOpen = useStore((s) => s.drawer != null);
  const rovoBusy = useStore((s) => s.rovo.status === 'thinking' || s.rovo.status === 'replaying');
  const story = useStore((s) => s.story != null);
  const shift = useSpring(0, 300, 34);
  void drawerOpen;
  const phase = useStore((s) => s.phase);
  if (!metrics || !baseline || phase !== 'ready') return null;
  return (
    <div className="dock glass" style={{ transform: `translateX(calc(-50% + ${shift}px))` }} role="group" aria-label="Cockpit dials">
      {DIALS.map((d) => (
        <Dial key={d.id} spec={d} value={d.pick(metrics)} base={d.pick(baseline)} ghost={ghost ? d.pick(ghost) : null} naturalLens={lens === 'natural'} />
      ))}
      <div className="dock-side">
        <GuardPill />
        <button
          className="btn violet"
          disabled={rovoBusy}
          onClick={() => {
            const s = getState();
            setState({ rovo: { ...s.rovo, prompt: s.rovo.prompt || STORY_PROMPT } });
            actions.openDrawer('scenario');
          }}
          style={{ height: 34, justifyContent: 'center' }}
        >
          <Sparkles size={15} />
          Simulate with Rovo
        </button>
      </div>
    </div>
  );
}

function GuardPill() {
  const metrics = useStore((s) => s.metrics)!;
  const flashAt = useStore((s) => s.guardrailFlashAt);
  const overloaded = Object.values(metrics.loads).filter((v) => v > 0.8).length;
  const risks = (metrics.orphaned > 0 ? 1 : 0) + (overloaded > 0 ? 1 : 0);
  const now = useClockFrame(clock.now() - flashAt < 700);
  const p = clamp01((now - flashAt) / 600);
  const scale = p < 1 ? 1 + 0.1 * Math.sin(p * Math.PI) : 1;
  const bad = risks > 0;
  const text = !bad
    ? 'Guardrails OK'
    : metrics.orphaned > 0
      ? `${metrics.orphaned} orphaned runbook${metrics.orphaned === 1 ? '' : 's'}${overloaded ? ' · overload' : ''}`
      : `${overloaded} team${overloaded === 1 ? '' : 's'} over 80% load`;
  return (
    <button className={`guard ${bad ? 'bad' : ''}`} style={{ transform: `scale(${scale})` }} onClick={() => actions.openDrawer('guardrails')} aria-live="polite">
      {bad ? <ShieldAlert size={15} /> : <ShieldCheck size={15} />}
      {text}
    </button>
  );
}

const START = 160;
const SWEEP = 220;
const CX = 36;
const CY = 37;
const R = 27;

function polar(angleDeg: number, r: number) {
  const a = (angleDeg * Math.PI) / 180;
  return { x: CX + Math.cos(a) * r, y: CY + Math.sin(a) * r };
}
function arcPath(a0: number, a1: number, r: number) {
  const p0 = polar(a0, r);
  const p1 = polar(a1, r);
  const large = a1 - a0 > 180 ? 1 : 0;
  return `M ${p0.x} ${p0.y} A ${r} ${r} 0 ${large} 1 ${p1.x} ${p1.y}`;
}

function Dial({ spec, value, base, ghost, naturalLens }: { spec: DialSpec; value: number; base: number; ghost: number | null; naturalLens: boolean }) {
  const pulse = useStore((s) => s.pulse);
  const hover = useStore((s) => s.hoverDial === spec.id);
  // Needle Sweep: spring(260, 26)
  const v = useSpring(value, 260, 26);
  const gv = useSpring(ghost ?? value, 300, 30);
  const norm = (x: number) => clamp01((x - spec.min) / (spec.max - spec.min));
  const ang = (x: number) => START + SWEEP * norm(x);
  const zone = (x: number) => (x <= spec.g + 1e-9 ? 'good' : x <= spec.w + 1e-9 ? 'warn' : 'bad');
  const color = (z: string) => (z === 'good' ? 'var(--emerald)' : z === 'warn' ? 'var(--ochre)' : 'var(--coral)');
  const z = zone(value);
  const needle = polar(ang(v), R - 5);
  const ghostNeedle = polar(ang(gv), R - 5);
  const baseTick0 = polar(ang(base), R + 4);
  const baseTick1 = polar(ang(base), R + 9);
  const pulsing = pulse && pulse.dials.includes(spec.id);
  const now = useClockFrame(!!pulsing && clock.now() - pulse!.at < 1300);
  const pp = pulsing ? clamp01((now - pulse!.at) / 1200) : 1;
  const glow = pp < 1 ? Math.sin(pp * Math.PI * 2) * 0.5 + 0.5 : 0;
  // Delta Wash: the pill flashes when the value changes
  const changedAt = useChangedAt(value);
  const wash = 1 - ease.outCubic(clamp01((now - changedAt) / 600));
  const lowerBetter = true;
  const d = value - base;
  const deltaCls = Math.abs(d) < 1e-6 ? 'flat' : (d < 0) === lowerBetter ? 'good' : 'bad';
  const showGhost = ghost != null && Math.abs(ghost - value) > 1e-6;
  const ticks = Array.from({ length: 11 }, (_, i) => START + (SWEEP * i) / 10);

  return (
    <div
      className="dial"
      onMouseEnter={() => setState({ hoverDial: spec.id })}
      onMouseLeave={() => setState({ hoverDial: null })}
      title={spec.hint}
      data-dial={spec.id}
      style={{ boxShadow: glow > 0 ? `inset 0 0 0 2px color-mix(in srgb, ${color(z)} ${Math.round(glow * 60)}%, transparent)` : undefined, background: hover ? 'var(--subtle)' : undefined }}
    >
      <svg width="74" height="66" viewBox="0 0 74 66" aria-hidden>
        <path d={arcPath(START, START + SWEEP, R)} stroke="var(--hairline)" strokeWidth="5" strokeLinecap="round" fill="none" />
        {/* zone hints */}
        <path d={arcPath(START, ang(spec.g + (spec.id === 'orphaned' ? 0.35 : 0)), R)} stroke="var(--emerald)" strokeOpacity="0.28" strokeWidth="5" fill="none" />
        <path d={arcPath(ang(spec.w), START + SWEEP, R)} stroke="var(--coral)" strokeOpacity="0.2" strokeWidth="5" fill="none" />
        {/* value arc */}
        <path d={arcPath(START, Math.max(START + 0.5, ang(v)), R)} stroke={color(zone(v))} strokeWidth="5" strokeLinecap="round" fill="none" />
        {ticks.map((a, i) => {
          const p0 = polar(a, R - 9);
          const p1 = polar(a, R - (i % 5 === 0 ? 13 : 11));
          return <line key={i} x1={p0.x} y1={p0.y} x2={p1.x} y2={p1.y} stroke="var(--ink-3)" strokeOpacity="0.55" strokeWidth="1" />;
        })}
        {/* baseline tick left behind */}
        <line x1={baseTick0.x} y1={baseTick0.y} x2={baseTick1.x} y2={baseTick1.y} stroke="var(--ink)" strokeWidth="1.75" strokeLinecap="round" />
        {showGhost && (
          <line x1={CX} y1={CY} x2={ghostNeedle.x} y2={ghostNeedle.y} stroke="var(--violet)" strokeWidth="2" strokeDasharray="3 2.5" strokeLinecap="round" />
        )}
        <line x1={CX} y1={CY} x2={needle.x} y2={needle.y} stroke="var(--ink)" strokeWidth="2.25" strokeLinecap="round" />
        <circle cx={CX} cy={CY} r="3.6" fill="var(--panel)" stroke="var(--ink)" strokeWidth="1.75" />
      </svg>
      <div className="meta">
        <div className="label">{spec.label}</div>
        <div className="value" style={{ color: z === 'good' ? 'var(--emerald)' : z === 'bad' ? 'var(--coral)' : 'var(--ink)' }}>
          {spec.fmt(v)}
        </div>
        <div className="sub">
          {showGhost ? (
            <span className="ghostnum" title={naturalLens ? 'If you adopted the natural teams' : 'Predicted if you drop here'}>
              → {spec.fmt(ghost!)} {naturalLens ? 'natural' : 'predicted'}
            </span>
          ) : (
            <span className={`delta ${deltaCls}`} style={{ transform: `translateY(${-3 * wash}px)`, filter: wash > 0 ? `brightness(${1 + wash * 0.25})` : undefined }}>
              {spec.delta(value, base)}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

function useChangedAt(value: number): number {
  const r = useRef<{ value: number; at: number } | null>(null);
  if (!r.current) r.current = { value, at: -1e9 };
  if (r.current.value !== value) {
    r.current.value = value;
    r.current.at = clock.now();
  }
  useClockFrame(clock.now() - r.current.at < 650);
  return r.current.at;
}
