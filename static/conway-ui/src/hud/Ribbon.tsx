import type React from 'react';
import { useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, Database, Eye, EyeOff, FileUp, GitCompareArrows, Network, Play, Redo2, Sparkles, Undo2, Workflow, Square } from 'lucide-react';
import { Logo } from './Logo';
import { getState, setState, useStore, type Lens } from '../lib/store';
import * as actions from '../lib/actions';
import { useSpring, useToggleTween } from '../lib/useClock';

const LENSES: { id: Lens; label: string; icon: React.ReactElement; key: string }[] = [
  { id: 'org', label: 'Org Chart', icon: <Network size={14} />, key: '1' },
  { id: 'current', label: 'Current Teams', icon: <Workflow size={14} />, key: '2' },
  { id: 'natural', label: 'Natural Teams', icon: <Sparkles size={14} />, key: '3' },
  { id: 'diff', label: 'Diff', icon: <GitCompareArrows size={14} />, key: '4' },
];

export function Ribbon() {
  const lens = useStore((s) => s.lens);
  const dataset = useStore((s) => s.dataset);
  const orgName = useStore((s) => s.snap?.org.name ?? '');
  const siteName = useStore((s) => s.siteName);
  const anonymise = useStore((s) => s.anonymise);
  const moves = useStore((s) => s.moves.length);
  const canRedo = useStore((s) => s.redoStack.length > 0);
  const story = useStore((s) => s.story != null);
  const menu = useStore((s) => s.datasetMenu);
  const inForge = useStore((s) => s.inForge);

  return (
    <header className="ribbon glass" role="toolbar" aria-label="Conway controls">
      <div className="brand">
        <Logo />
        <span className="wordmark">CONWAY</span>
      </div>
      <div className="divider" />
      <div className="dataset">
        <button className="dataset-btn" onClick={() => setState({ datasetMenu: !menu })} aria-haspopup="menu" aria-expanded={menu}>
          <Database size={14} color="var(--ink-2)" />
          {dataset === 'reference' ? (
            <>
              <span>{orgName || 'Reference Org'}</span>
              <span className="badge synthetic">Synthetic</span>
            </>
          ) : (
            <>
              <span>{siteName ?? 'Your Site'}</span>
              <span className="badge live">Live</span>
            </>
          )}
          <ChevronDown size={14} color="var(--ink-2)" />
        </button>
        {menu && (
          <div className="menu" role="menu" onMouseLeave={() => setState({ datasetMenu: false })}>
            <button
              className={`menu-item ${dataset === 'reference' ? 'on' : ''}`}
              onClick={() => {
                setState({ datasetMenu: false });
                if (getState().dataset !== 'reference') actions.loadReference();
              }}
            >
              <Database size={16} color="var(--ochre)" />
              <div>
                <div className="t">
                  Reference Org · Kestrel Pay <span className="badge synthetic">Synthetic</span>
                </div>
                <div className="d">42 engineers, 6 teams, 18 epics. Same engine, generated data.</div>
              </div>
            </button>
            <button
              className={`menu-item ${dataset === 'site' ? 'on' : ''}`}
              onClick={() => {
                setState({ datasetMenu: false });
                actions.loadSite();
              }}
            >
              <Database size={16} color="var(--emerald)" />
              <div>
                <div className="t">Your Site {inForge ? '' : <span className="badge" style={{ color: 'var(--ink-3)', background: 'var(--subtle)' }}>Needs Atlassian</span>}</div>
                <div className="d">Reads 90 days of Jira and Confluence activity as you. Nothing leaves Atlassian.</div>
              </div>
            </button>
          </div>
        )}
      </div>
      <div className="divider" />
      <LensSwitch lens={lens} />
      <div className="spacer" />
      <button className={`toggle ${anonymise ? 'on' : ''}`} onClick={() => actions.toggleAnonymise()} aria-pressed={anonymise} title="Anonymise names (A)">
        {anonymise ? <EyeOff size={15} /> : <Eye size={15} />}
        <span className="lbl">Anonymise</span>
        <Switch on={anonymise} />
      </button>
      <div className="divider" />
      <button className="btn icon" onClick={() => actions.undo()} disabled={!moves} title="Undo (Ctrl+Z)" aria-label="Undo">
        <Undo2 size={16} />
      </button>
      <button className="btn icon" onClick={() => actions.redo()} disabled={!canRedo} title="Redo (Ctrl+Shift+Z)" aria-label="Redo">
        <Redo2 size={16} />
      </button>
      <button className="chip" onClick={() => actions.openDrawer('scenario')} title="Open the move log">
        <span className="mono">{moves}</span> {moves === 1 ? 'move' : 'moves'}
      </button>
      <div className="divider" />
      <button
        className="btn outline story-btn"
        onClick={() => import('../story/runner').then((m) => (story ? m.stopStory() : m.playStory()))}
        title="A 90-second guided story that drives the real UI"
      >
        {story ? <Square size={13} fill="currentColor" /> : <Play size={14} fill="currentColor" />}
        <span className="lbl-long">{story ? 'Stop story' : 'Play 90s Story'}</span>
        <span className="lbl-short">{story ? 'Stop' : 'Story'}</span>
      </button>
      <button className="btn primary" onClick={() => setState({ publish: { open: true, stage: 'form', at: 0 } })}>
        <FileUp size={15} />
        Publish
      </button>
    </header>
  );
}

function Switch({ on }: { on: boolean }) {
  const t = useToggleTween(on, 180);
  return (
    <span className="switch" style={{ background: on ? 'var(--cobalt)' : 'var(--ink-3)' }}>
      <i style={{ transform: `translateX(${t * 12}px)` }} />
    </span>
  );
}

function LensSwitch({ lens }: { lens: Lens }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const [geo, setGeo] = useState<{ x: number; w: number }[]>([]);
  useLayoutEffect(() => {
    const measure = () => setGeo(refs.current.map((b) => ({ x: b?.offsetLeft ?? 0, w: b?.offsetWidth ?? 0 })));
    measure();
    document.fonts?.ready.then(measure);
  }, []);
  const i = LENSES.findIndex((l) => l.id === lens);
  const x = useSpring(geo[i]?.x ?? 0, 420, 38);
  const w = useSpring(geo[i]?.w ?? 0, 420, 38);
  return (
    <div className="seg-wrap">
      <div className="seg" role="tablist" aria-label="Lens">
        {geo.length > 0 && <span className="thumb" style={{ left: x, width: w }} />}
        {LENSES.map((l, k) => (
          <button
            key={l.id}
            ref={(el) => {
              refs.current[k] = el;
            }}
            role="tab"
            aria-selected={lens === l.id}
            className={lens === l.id ? 'on' : ''}
            onClick={() => actions.setLens(l.id)}
            title={`${l.label} (${l.key})`}
            data-lens={l.id}
          >
            {l.icon}
            {l.label}
          </button>
        ))}
      </div>
    </div>
  );
}
