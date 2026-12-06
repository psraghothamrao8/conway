import { useEffect, useRef } from 'react';
import { CheckCircle2, Info, Maximize, Layers as LayersIcon, Minus, Plus, TriangleAlert, X, Check, Database } from 'lucide-react';
import { bus, getState, setState, useStore } from '../lib/store';
import * as actions from '../lib/actions';
import { clamp01, clock, ease } from '../lib/clock';
import { useClockFrame, useSince, useToggleTween } from '../lib/useClock';
import { Logo } from './Logo';
import { teamColor } from '../lib/theme';

// ---------------------------------------------------------------- Story bar

export function StoryBar() {
  const story = useStore((s) => s.story);
  const t = useToggleTween(story != null, 260);
  const last = useRef(story);
  if (story) last.current = story;
  const st = story ?? last.current;
  const capP = useSince(st?.at ?? 0, 320);
  const now = useClockFrame(story != null);
  if (!st || t < 0.001) return null;
  const drawerOpen = getState().drawer != null;
  const e = ease.outCubic(capP);
  return (
    <div className="storybar" style={{ transform: `translate(calc(-50% + ${drawerOpen ? -100 : 0}px), ${(1 - t) * 16}px)`, opacity: t }} role="status" aria-live="polite">
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="row" style={{ gap: 10 }}>
          <span className="stepno">
            {String(st.step + 1).padStart(2, '0')} / {String(st.total).padStart(2, '0')}
          </span>
          <span className="cap" style={{ opacity: e, transform: `translateY(${(1 - e) * 4}px)` }}>
            {st.caption}
          </span>
        </div>
        {st.sub && (
          <div className="capsub" style={{ opacity: e * 0.72, marginLeft: 52 }}>
            {st.sub}
          </div>
        )}
        <div className="pips" style={{ marginLeft: 52 }}>
          {Array.from({ length: st.total }, (_, i) => (
            <i key={i}>
              <b style={{ transform: `scaleX(${i < st.step ? 1 : i === st.step ? clamp01((now - st.at) / 6000) : 0})` }} />
            </i>
          ))}
        </div>
      </div>
      <span className="esc">
        <span className="kbd" style={{ background: 'transparent', color: 'inherit', borderColor: 'currentColor', opacity: 0.7 }}>
          Esc
        </span>{' '}
        to explore
      </span>
    </div>
  );
}

// ---------------------------------------------------------------- Lens caption

const CAPTIONS: Record<string, { k: string; t: (org: string) => string; s: string }> = {
  org: { k: 'Lens 1 · Org Chart', t: (o) => `How ${o} thinks it works`, s: 'The reporting tree: tidy, and silent about how work moves.' },
  current: { k: 'Lens 2 · Current Teams', t: () => 'How work actually flows', s: 'Coral lines: cross-team handoffs, links and co-edits, last 90 days.' },
  natural: { k: 'Lens 3 · Natural Teams', t: () => 'How the work wants to be organised', s: 'Seeded Louvain communities. A blueprint, not a plan.' },
  diff: { k: 'Lens 4 · Diff', t: () => 'What changes', s: 'Dashed ghosts mark where people sit today. Arrows show the plan.' },
};

export function LensCaption() {
  const lens = useStore((s) => s.lens);
  const at = useStore((s) => s.lensChangedAt);
  const org = useStore((s) => s.snap?.org.name ?? 'your org');
  const p = useSince(at, 420);
  const c = CAPTIONS[lens];
  const e = ease.outCubic(p);
  return (
    <div className="lens-caption" style={{ opacity: e, transform: `translateY(${(1 - e) * 6}px)` }}>
      <div className="k">{c.k}</div>
      <div className="t">{c.t(org)}</div>
      <div className="s">{c.s}</div>
    </div>
  );
}

// ---------------------------------------------------------------- Coach marks

export function CoachMarks() {
  const coach = useStore((s) => s.coach);
  const story = useStore((s) => s.story != null);
  const phase = useStore((s) => s.phase);
  const t = useToggleTween(coach >= 0 && !story && phase === 'ready', 260);
  if (t < 0.001) return null;
  const steps = ['Open Natural Teams', 'Drag a person onto another team', 'Watch the dials'];
  return (
    <div className="coach glass" style={{ transform: `translate(-50%, ${(1 - t) * -8}px)`, opacity: t }}>
      <span className="small muted" style={{ marginRight: 4 }}>
        Try it
      </span>
      {steps.map((s, i) => (
        <span key={s} className={`cstep ${coach === i ? 'now' : coach > i ? 'done' : ''}`}>
          <span className="cn">{coach > i ? <Check size={10} /> : i + 1}</span>
          {s}
        </span>
      ))}
      <button className="btn icon sm" style={{ width: 24, height: 24 }} onClick={() => actions.advanceCoach(-1)} aria-label="Dismiss tips">
        <X size={13} />
      </button>
    </div>
  );
}

// ---------------------------------------------------------------- Loading telemetry card

export function LoadingCard() {
  const phase = useStore((s) => s.phase);
  const stages = useStore((s) => s.stages);
  const dataset = useStore((s) => s.dataset);
  const t = useToggleTween(phase === 'loading' || phase === 'boot', 360);
  if (t < 0.001) return null;
  return (
    <div className="loading" style={{ opacity: t }}>
      <div className="loadcard" style={{ transform: `translateY(${(1 - t) * -10}px)` }}>
        <div className="row">
          <Logo size={34} busy />
          <div>
            <div className="wordmark" style={{ fontSize: 14 }}>
              CONWAY
            </div>
            <div className="small muted">Simulate your org before you ship a reorg</div>
          </div>
        </div>
        <h3>{dataset === 'reference' ? 'Loading the Reference Org' : 'Reading your site'}</h3>
        <div className="small muted" style={{ marginBottom: 12 }}>
          {dataset === 'reference' ? 'Kestrel Pay · synthetic data, real engine' : 'Read-only, as you. Each step stays well under Forge limits.'}
        </div>
        {stages.map((s) => (
          <div key={s.key} className={`stage-row ${s.state}`}>
            <span className="ic">
              {s.state === 'done' ? <CheckCircle2 size={16} color="var(--emerald)" /> : s.state === 'active' ? <Spinner /> : s.state === 'skipped' ? <Minus size={14} /> : <span style={{ width: 6, height: 6, borderRadius: 3, background: 'var(--hairline)' }} />}
            </span>
            {s.label}
            <span className="cnt">{s.count != null && s.state !== 'pending' ? s.count.toLocaleString() : ''}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function Spinner() {
  const now = useClockFrame(true);
  return <span className="spinner" style={{ transform: `rotate(${(now / 2.2) % 360}deg)` }} />;
}

// ---------------------------------------------------------------- Sparse / error state

export function SparseState() {
  const phase = useStore((s) => s.phase);
  const text = useStore((s) => s.errorText);
  if (phase !== 'sparse' && phase !== 'error') return null;
  return (
    <div className="sparse">
      <div className="loadcard">
        <div className="row">
          <Database size={20} color="var(--ochre)" />
          <h3 style={{ margin: 0 }}>{phase === 'sparse' ? 'Not enough cross-team signal yet' : 'Could not read your site'}</h3>
        </div>
        <p className="small muted" style={{ lineHeight: 1.6 }}>
          {text}
        </p>
        <div className="row">
          <button className="btn primary" onClick={() => actions.loadReference()}>
            Explore Reference Org
          </button>
          {phase === 'sparse' && getState().snap && (
            <button className="btn outline" onClick={() => actions.installSnapshot(getState().snap!, 'site')}>
              Inspect raw graph anyway
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Utility pill (zoom · fit · layers)

export function Utility() {
  const open = useStore((s) => s.layersOpen);
  const layers = useStore((s) => s.layers);
  const reduced = useStore((s) => s.reducedMotion);
  const theme = useStore((s) => s.theme);
  const snap = useStore((s) => s.snap);
  return (
    <div className="utility glass">
      <button className="btn icon sm" onClick={() => bus.emit({ type: 'zoom', factor: 1.25 })} aria-label="Zoom in">
        <Plus size={15} />
      </button>
      <button className="btn icon sm" onClick={() => bus.emit({ type: 'zoom', factor: 0.8 })} aria-label="Zoom out">
        <Minus size={15} />
      </button>
      <button className="btn icon sm" onClick={() => bus.emit({ type: 'fit' })} aria-label="Fit to screen">
        <Maximize size={14} />
      </button>
      <button className={`btn icon sm`} style={{ background: open ? 'var(--subtle)' : undefined }} onClick={() => setState({ layersOpen: !open })} aria-label="Layers" aria-expanded={open}>
        <LayersIcon size={15} />
      </button>
      {open && (
        <div className="layers">
          <h4>Layers</h4>
          <Row label="Services & runbooks" on={layers.showServices} onClick={() => setState({ layers: { ...layers, showServices: !layers.showServices } })} />
          <Row label="All name labels" on={layers.showLabels} onClick={() => setState({ layers: { ...layers, showLabels: !layers.showLabels } })} />
          <Row label="Friction flow pulses" on={layers.flow} onClick={() => setState({ layers: { ...layers, flow: !layers.flow } })} />
          <Row label="Reduce motion" on={reduced} onClick={() => setState({ reducedMotion: !reduced })} />
          <Row label="Dark mode" on={theme === 'dark'} onClick={() => setState({ theme: theme === 'dark' ? 'light' : 'dark' })} />
          <div className="legend">
            {snap?.teams.map((t) => (
              <TeamSwatch key={t.id} color={teamColor(t.color, theme)} name={t.name} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function TeamSwatch({ color, name }: { color: string; name: string }) {
  return (
    <>
      <span style={{ width: 14, height: 10, borderRadius: 5, background: color, opacity: 0.25, border: `1.5px solid ${color}` }} />
      <span>{name}</span>
    </>
  );
}

function Row({ label, on, onClick }: { label: string; on: boolean; onClick: () => void }) {
  const t = useToggleTween(on, 160);
  return (
    <div className="layer-row" onClick={onClick} role="switch" aria-checked={on}>
      {label}
      <span className="switch" style={{ background: on ? 'var(--cobalt)' : 'var(--ink-3)' }}>
        <i style={{ transform: `translateX(${t * 12}px)` }} />
      </span>
    </div>
  );
}

// ---------------------------------------------------------------- Toasts

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <ToastRow key={t.id} t={t} />
      ))}
    </div>
  );
}

function ToastRow({ t }: { t: { id: number; kind: string; text: string; at: number } }) {
  const p = useSince(t.at, 260);
  const e = ease.outCubic(p);
  const out = 1 - clamp01((clock.now() - t.at - 3800) / 300);
  useClockFrame(clock.now() - t.at > 3700 && clock.now() - t.at < 4200);
  return (
    <div className="toast" style={{ opacity: e * out, transform: `translateX(${(1 - e) * 16}px)` }}>
      {t.kind === 'success' ? <CheckCircle2 size={16} color="var(--emerald)" /> : t.kind === 'warning' ? <TriangleAlert size={16} color="var(--ochre)" /> : <Info size={16} color="var(--cobalt)" />}
      {t.text}
    </div>
  );
}

// ---------------------------------------------------------------- Keyboard "Move to…" menu

export function MoveMenu() {
  const mm = useStore((s) => s.moveMenu);
  const snap = useStore((s) => s.snap);
  const metrics = useStore((s) => s.metrics);
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (mm) first.current?.focus();
  }, [mm]);
  if (!mm || !snap || !metrics) return null;
  const isSvc = mm.id.startsWith('svc:');
  const name = isSvc ? snap.services.find((s) => `svc:${s.id}` === mm.id)?.name : actions.displayName(mm.id);
  const moves = getState().moves;
  let current = '';
  for (const mv of moves) if ((mv.type === 'person' && mv.personId === mm.id) || (mv.type === 'service' && `svc:${mv.serviceId}` === mm.id)) current = mv.to;
  if (!current) current = isSvc ? snap.services.find((s) => `svc:${s.id}` === mm.id)!.teamId : snap.people.find((p) => p.id === mm.id)!.teamId;
  return (
    <div className="movemenu" style={{ left: mm.x, top: mm.y }} role="menu" onKeyDown={(e) => e.key === 'Escape' && setState({ moveMenu: null })}>
      <div className="hd">Move {name} to…</div>
      {snap.teams
        .filter((t) => t.id !== current)
        .map((t, i) => (
          <button
            key={t.id}
            ref={i === 0 ? first : undefined}
            role="menuitem"
            onClick={() => {
              setState({ moveMenu: null });
              actions.applyMove(isSvc ? { type: 'service', serviceId: mm.id.slice(4), to: t.id } : { type: 'person', personId: mm.id, to: t.id });
            }}
            onFocus={() => actions.previewMove(isSvc ? { type: 'service', serviceId: mm.id.slice(4), to: t.id } : { type: 'person', personId: mm.id, to: t.id })}
            onBlur={() => actions.previewMove(null)}
          >
            <i style={{ width: 8, height: 8, borderRadius: 4, background: teamColor(t.color, getState().theme) }} />
            {t.name}
            <span className="spacer" />
            <span className="mono small muted">{metrics.sizes[t.id] ?? 0}</span>
          </button>
        ))}
    </div>
  );
}
