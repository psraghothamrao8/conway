import type React from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowRight, BookOpen, Check, FileText, GitMerge, Hexagon, MessageSquare, RotateCcw, Search, ShieldAlert, ShieldCheck, Sparkles, Undo2, User, Users, X, Zap } from 'lucide-react';
import { applyMoves, baselineAssignment, describeMove, explainTeam, guardrails, modelOf, STORY_PROMPT, type Move, type Snapshot } from '@engine';
import { getState, setState, useStore, type DrawerTab, type FeedItem } from '../lib/store';
import * as actions from '../lib/actions';
import { clamp01, clock, ease } from '../lib/clock';
import { useSince, useToggleTween } from '../lib/useClock';
import { teamColor } from '../lib/theme';

const SIGNAL_META: { key: 'handoff' | 'link' | 'comment' | 'coedit' | 'pagecomment'; label: string; color: string; source: 'Jira' | 'Confluence' }[] = [
  { key: 'handoff', label: 'Handoffs', color: 'var(--coral)', source: 'Jira' },
  { key: 'link', label: 'Blocking links', color: 'var(--ochre)', source: 'Jira' },
  { key: 'comment', label: 'Issue comments', color: 'var(--cobalt)', source: 'Jira' },
  { key: 'coedit', label: 'Page co-edits', color: '#0D9488', source: 'Confluence' },
  { key: 'pagecomment', label: 'Page comments', color: 'var(--ink-3)', source: 'Confluence' },
];

export function Drawer() {
  const tab = useStore((s) => s.drawer);
  const [last, setLast] = useState<DrawerTab>('inspect');
  if (tab && tab !== last) setLast(tab);
  const t = useToggleTween(tab != null, 280);
  const bodyRef = useRef<HTMLDivElement>(null);
  const feedLen = useStore((s) => s.rovo.feed.length);
  const replay = useStore((s) => s.rovo.replayIndex);
  const rstatus = useStore((s) => s.rovo.status);
  // Follow the Rovo conversation and Move Replay as they grow (eased on the shared clock).
  useEffect(() => {
    const el = bodyRef.current;
    if (!el || (tab ?? last) !== 'scenario') return;
    const from = el.scrollTop;
    const to = el.scrollHeight - el.clientHeight;
    if (to <= from + 2) return;
    const t0 = clock.now();
    return clock.subscribe((now) => {
      const p = clamp01((now - t0) / 420);
      el.scrollTop = from + (to - from) * ease.outCubic(p);
      return p < 1;
    });
  }, [feedLen, replay, rstatus, tab, last]);
  if (t < 0.001 && !tab) return null;
  const shown = tab ?? last;
  return (
    <aside className="drawer glass" style={{ transform: `translateX(${(1 - t) * 410}px)`, opacity: Math.min(1, t * 1.6) }} aria-label="Details">
      <div className="drawer-head">
        <div className="tabs" role="tablist">
          <Tab id="inspect" cur={shown} icon={<Search size={14} />} label="Inspect" />
          <Tab id="guardrails" cur={shown} icon={<ShieldCheck size={14} />} label="Guardrails" />
          <Tab id="scenario" cur={shown} icon={<Sparkles size={14} />} label="Scenario & Rovo" />
        </div>
        <button className="btn icon sm" onClick={() => actions.closeDrawer()} aria-label="Close panel">
          <X size={16} />
        </button>
      </div>
      <div className="drawer-body" ref={bodyRef}>
        {shown === 'inspect' && <InspectTab />}
        {shown === 'guardrails' && <GuardrailsTab />}
        {shown === 'scenario' && <ScenarioTab />}
      </div>
    </aside>
  );
}

function Tab({ id, cur, icon, label }: { id: DrawerTab; cur: DrawerTab; icon: React.ReactElement; label: string }) {
  return (
    <button role="tab" aria-selected={cur === id} className={`tab ${cur === id ? 'on' : ''}`} onClick={() => actions.openDrawer(id)} data-tab={id}>
      {icon}
      {label}
    </button>
  );
}

/** Rows stagger in 40ms apart after the drawer content changes. */
function Stagger({ i, at, children }: { i: number; at: number; children: React.ReactNode }) {
  const p = useSince(at + i * 40, 280);
  const e = ease.outCubic(p);
  return <div style={{ opacity: e, transform: `translateY(${(1 - e) * 8}px)` }}>{children}</div>;
}

// ---------------------------------------------------------------- Inspect

function InspectTab() {
  const sel = useStore((s) => s.selection);
  const snap = useStore((s) => s.snap);
  const moves = useStore((s) => s.moves);
  const anon = useStore((s) => s.anonymise);
  const at = useMemo(() => clock.now(), [sel]);
  if (!snap) return null;
  if (!sel)
    return (
      <div className="muted small" style={{ lineHeight: 1.6 }}>
        <div className="h-title" style={{ color: 'var(--ink)' }}>
          <Search size={16} /> Inspect anything
        </div>
        Click a coral line to see the evidence behind it, a person or service to see who holds what, or a team header to see why its load is what it is.
        <Legend />
      </div>
    );
  if (sel.type === 'edge') return <EdgeInspect snap={snap} a={sel.a} b={sel.b} moves={moves} at={at} anon={anon} />;
  if (sel.type === 'team') return <TeamInspect snap={snap} id={sel.id} moves={moves} at={at} />;
  if (sel.id.startsWith('svc:')) return <ServiceInspect snap={snap} id={sel.id.slice(4)} moves={moves} at={at} anon={anon} />;
  return <PersonInspect snap={snap} id={sel.id} moves={moves} at={at} anon={anon} />;
}

function useAssign(snap: Snapshot, moves: Move[]) {
  return useMemo(() => {
    const m = modelOf(snap);
    return { m, a: applyMoves(m, baselineAssignment(m), moves) };
  }, [snap, moves]);
}

function teamName(snap: Snapshot, id: string) {
  return snap.teams.find((t) => t.id === id)?.name ?? id;
}

function TeamChip({ snap, id }: { snap: Snapshot; id: string }) {
  const t = snap.teams.find((x) => x.id === id);
  const theme = getState().theme;
  return (
    <span className="chip" style={{ cursor: 'default', background: 'var(--subtle)', color: 'var(--ink)' }}>
      <i style={{ width: 7, height: 7, borderRadius: 4, background: t ? teamColor(t.color, theme) : 'var(--ink-3)', display: 'inline-block' }} />
      {t?.name ?? id}
    </span>
  );
}

function EdgeInspect({ snap, a, b, moves, at, anon }: { snap: Snapshot; a: string; b: string; moves: Move[]; at: number; anon: boolean }) {
  const { m, a: asg } = useAssign(snap, moves);
  const e = snap.edges.find((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a));
  if (!e) return null;
  const pa = snap.people.find((p) => p.id === e.a)!;
  const pb = snap.people.find((p) => p.id === e.b)!;
  const ta = asg.teamIds[asg.person[m.pIdx.get(pa.id)!]];
  const tb = asg.teamIds[asg.person[m.pIdx.get(pb.id)!]];
  const cross = ta !== tb;
  const total = Object.values(e.by).reduce((x, y) => x + y, 0);
  const nm = (p: typeof pa) => (anon ? p.alias : p.name);
  // team-pair evidence
  const pair = useMemo(() => {
    const inA = new Set(snap.people.filter((p) => asg.teamIds[asg.person[m.pIdx.get(p.id)!]] === ta).map((p) => p.id));
    const inB = new Set(snap.people.filter((p) => asg.teamIds[asg.person[m.pIdx.get(p.id)!]] === tb).map((p) => p.id));
    let handoffs = 0;
    const epics = new Set<string>();
    for (const iss of snap.issues) {
      for (let i = 1; i < iss.assignees.length; i++) {
        const x = iss.assignees[i - 1];
        const y = iss.assignees[i];
        if ((inA.has(x) && inB.has(y)) || (inB.has(x) && inA.has(y))) {
          handoffs++;
          if (iss.epicKey) epics.add(iss.epicKey);
        }
      }
    }
    let coedits = 0;
    for (const art of snap.artifacts) {
      const ids = art.authors.map((x) => x[0]);
      if (ids.some((x) => inA.has(x)) && ids.some((x) => inB.has(x))) coedits++;
    }
    return { handoffs, epics: epics.size, coedits };
  }, [snap, moves, ta, tb]);
  const rows = e.evidence.map((ref) => {
    const iss = snap.issues.find((x) => x.key === ref);
    if (iss) {
      const ep = snap.epics.find((x) => x.key === iss.epicKey);
      return { key: ref, icon: <Zap size={13} />, title: iss.title, meta: ep ? `Epic ${ep.key} · ${ep.title}` : 'Operational ticket' };
    }
    const art = snap.artifacts.find((x) => x.id === ref);
    if (art) return { key: art.kind.toUpperCase(), icon: <FileText size={13} />, title: art.title, meta: `${snap.services.find((s) => s.id === art.serviceId)?.name ?? ''} · ${art.authors.length} editors` };
    return { key: ref, icon: <MessageSquare size={13} />, title: ref, meta: '' };
  });
  let i = 0;
  return (
    <div>
      <Stagger i={i++} at={at}>
        <div className="sec-title">{cross ? 'Cross-team line' : 'In-team line'}</div>
        <div className="h-title" style={{ fontSize: 15 }}>
          {nm(pa)} <span className="muted">↔</span> {nm(pb)}
        </div>
        <div className="row wrap" style={{ marginTop: 6 }}>
          <TeamChip snap={snap} id={ta} />
          <ArrowRight size={13} color="var(--ink-3)" />
          <TeamChip snap={snap} id={tb} />
          {cross && <span className="badge" style={{ color: 'var(--coral)', background: 'var(--coral-soft)' }}>Friction</span>}
        </div>
      </Stagger>
      <Stagger i={i++} at={at}>
        <div className="sec" style={{ marginTop: 14 }}>
          <div className="sec-title">
            Signal mix <span className="mono muted" style={{ marginLeft: 'auto', letterSpacing: 0 }}>w = {e.w.toFixed(1)}</span>
          </div>
          <div className="bar">
            {SIGNAL_META.map((sm) => (
              <i key={sm.key} style={{ width: `${(e.by[sm.key] / total) * 100}%`, background: sm.color }} />
            ))}
          </div>
          <div className="legend-row">
            {SIGNAL_META.filter((sm) => e.n[sm.key] > 0).map((sm) => (
              <span key={sm.key}>
                <i style={{ background: sm.color }} />
                {e.n[sm.key]} {sm.label.toLowerCase()} <span style={{ color: 'var(--ink-3)' }}>· {sm.source}</span>
              </span>
            ))}
          </div>
          <div className="small muted" style={{ marginTop: 6 }}>
            Time-decayed: w = Σ α·e<sup>−age/45d</sup>. Team roster: {snap.source === 'synthetic' ? 'synthetic' : snap.teams[0]?.source === 'teamwork-graph' ? 'Teamwork Graph' : snap.teams[0]?.source === 'teams-api' ? 'Atlassian Team field' : 'Jira projects'}.
          </div>
        </div>
      </Stagger>
      <Stagger i={i++} at={at}>
        <div className="sec">
          <div className="sec-title">Evidence</div>
          {rows.map((r) => (
            <div className="ev" key={r.key + r.title}>
              <span style={{ color: 'var(--ink-3)', marginTop: 1 }}>{r.icon}</span>
              <div>
                <div className="row">
                  <span className="key">{r.key}</span>
                  {snap.source === 'synthetic' && <span className="badge synthetic" style={{ height: 15, fontSize: 9 }}>synthetic</span>}
                </div>
                <div className="txt">{r.title}</div>
                {r.meta && <div className="meta">{r.meta}</div>}
              </div>
            </div>
          ))}
        </div>
      </Stagger>
      {cross && (
        <Stagger i={i++} at={at}>
          <div className="sec">
            <div className="sec-title">
              {teamName(snap, ta)} ⇄ {teamName(snap, tb)} · 90 days
            </div>
            <div className="kv">
              <span>Cross-team handoffs</span>
              <span className="v">{pair.handoffs}</span>
              <span>Epics that bounced between them</span>
              <span className="v">{pair.epics}</span>
              <span>Pages co-edited across the boundary</span>
              <span className="v">{pair.coedits}</span>
              <span>Mean wait after a cross-team handoff</span>
              <span className="v">{(snap.stats.waitHours / 24).toFixed(1)} d</span>
            </div>
          </div>
        </Stagger>
      )}
    </div>
  );
}

function PersonInspect({ snap, id, moves, at, anon }: { snap: Snapshot; id: string; moves: Move[]; at: number; anon: boolean }) {
  const { m, a } = useAssign(snap, moves);
  const p = snap.people.find((x) => x.id === id);
  if (!p) return null;
  const pi = m.pIdx.get(id)!;
  const team = a.teamIds[a.person[pi]];
  const collab = snap.edges
    .filter((e) => e.a === id || e.b === id)
    .map((e) => ({ other: e.a === id ? e.b : e.a, w: e.w }))
    .sort((x, y) => y.w - x.w)
    .slice(0, 5);
  const sole = snap.artifacts.filter((art) => {
    const tot = art.authors.reduce((x, y) => x + y[1], 0);
    const top = art.authors.slice().sort((x, y) => y[1] - x[1])[0];
    return top && top[0] === id && top[1] >= 0.5 * tot;
  });
  const runbooks = sole.filter((x) => x.kind === 'runbook');
  let i = 0;
  const nm = (pid: string) => {
    const q = snap.people.find((x) => x.id === pid);
    return q ? (anon ? q.alias : q.name) : pid;
  };
  return (
    <div>
      <Stagger i={i++} at={at}>
        <div className="sec-title">
          <User size={12} /> Person
        </div>
        <div className="h-title">{anon ? p.alias : p.name}</div>
        <div className="h-sub">{anon ? 'Name hidden' : p.title}</div>
        <div className="row" style={{ marginTop: 8 }}>
          <TeamChip snap={snap} id={team} />
          {team !== p.teamId && (
            <span className="small muted">
              (today: {teamName(snap, p.teamId)})
            </span>
          )}
        </div>
      </Stagger>
      {runbooks.length >= 3 && (
        <Stagger i={i++} at={at}>
          <div className="card" style={{ marginTop: 14, borderColor: 'color-mix(in srgb, var(--ochre) 45%, transparent)', background: 'var(--ochre-soft)' }}>
            <div className="card-title" style={{ color: 'var(--ochre)' }}>
              <BookOpen size={15} /> Sole holder of {runbooks.length} runbooks
            </div>
            <ul className="list">
              {runbooks.map((r) => (
                <li key={r.id}>
                  <FileText size={13} color="var(--ink-3)" /> {r.title}
                </li>
              ))}
            </ul>
          </div>
        </Stagger>
      )}
      <Stagger i={i++} at={at}>
        <div className="sec" style={{ marginTop: 14 }}>
          <div className="sec-title">Strongest collaborators</div>
          {collab.map((c) => {
            const ct = a.teamIds[a.person[m.pIdx.get(c.other)!]];
            return (
              <div key={c.other} className="row" style={{ justifyContent: 'space-between', padding: '5px 0', fontSize: 13 }}>
                <span>{nm(c.other)}</span>
                <span className="row">
                  {ct !== team && <span className="badge" style={{ color: 'var(--coral)', background: 'var(--coral-soft)' }}>{teamName(snap, ct)}</span>}
                  <span className="mono muted" style={{ fontSize: 12 }}>{c.w.toFixed(1)}</span>
                </span>
              </div>
            );
          })}
        </div>
      </Stagger>
      <Stagger i={i++} at={at}>
        <button
          className="btn outline"
          disabled={getState().lens === 'org' || getState().story != null}
          onClick={() => {
            const r = document.querySelector('.stage canvas')!.getBoundingClientRect();
            setState({ moveMenu: { id, x: r.left + r.width / 2 - 110, y: r.top + 120 } });
          }}
        >
          <Users size={15} /> Move to…
        </button>
      </Stagger>
    </div>
  );
}

function ServiceInspect({ snap, id, moves, at, anon }: { snap: Snapshot; id: string; moves: Move[]; at: number; anon: boolean }) {
  const { m, a } = useAssign(snap, moves);
  const metrics = useStore((s) => s.metrics);
  const svc = snap.services.find((s) => s.id === id);
  if (!svc) return null;
  const owner = a.teamIds[a.service[m.sIdx.get(id)!]];
  const arts = snap.artifacts.filter((x) => x.serviceId === id);
  const orph = new Set(metrics?.orphanIds ?? []);
  const nm = (pid: string) => {
    const q = snap.people.find((x) => x.id === pid);
    return q ? (anon ? q.alias : q.name.split(' ')[0]) : pid;
  };
  let i = 0;
  return (
    <div>
      <Stagger i={i++} at={at}>
        <div className="sec-title">
          <Hexagon size={12} /> Service
        </div>
        <div className="h-title">{svc.name}</div>
        <div className="row" style={{ marginTop: 6 }}>
          <span className="small muted">Owned by</span>
          <TeamChip snap={snap} id={owner} />
        </div>
      </Stagger>
      <Stagger i={i++} at={at}>
        <div className="sec" style={{ marginTop: 14 }}>
          <div className="sec-title">
            {arts.length} pages · bus factor
          </div>
          {arts.map((art) => {
            const tot = art.authors.reduce((x, y) => x + y[1], 0);
            const sorted = art.authors.slice().sort((x, y) => y[1] - x[1]);
            return (
              <div key={art.id} className="ev" style={orph.has(art.id) ? { borderColor: 'color-mix(in srgb, var(--ochre) 55%, transparent)', background: 'var(--ochre-soft)' } : undefined}>
                <span style={{ color: orph.has(art.id) ? 'var(--ochre)' : 'var(--ink-3)', marginTop: 1 }}>{orph.has(art.id) ? <AlertTriangle size={13} /> : <FileText size={13} />}</span>
                <div style={{ flex: 1 }}>
                  <div className="txt">{art.title}</div>
                  <div className="bar" style={{ height: 5, marginTop: 5 }}>
                    {sorted.map(([pid, w], k) => {
                      const inOwner = a.teamIds[a.person[m.pIdx.get(pid) ?? 0]] === owner;
                      return <i key={pid} style={{ width: `${(w / tot) * 100}%`, background: inOwner ? 'var(--emerald)' : 'var(--ink-3)', opacity: 1 - k * 0.2 }} />;
                    })}
                  </div>
                  <div className="meta">{sorted.map(([pid, w]) => `${nm(pid)} ${Math.round((w / tot) * 100)}%`).join(' · ')}</div>
                </div>
              </div>
            );
          })}
        </div>
      </Stagger>
    </div>
  );
}

function TeamInspect({ snap, id, moves, at }: { snap: Snapshot; id: string; moves: Move[]; at: number }) {
  const lens = useStore((s) => s.lens);
  const natural = useStore((s) => s.natural);
  const anon = useStore((s) => s.anonymise);
  if (lens === 'natural' && natural) {
    const c = natural.clusters.find((x) => x.id === id);
    if (!c) return null;
    return (
      <div>
        <Stagger i={0} at={at}>
          <div className="sec-title" style={{ color: 'var(--violet)' }}>
            <Sparkles size={12} /> Natural team (Louvain)
          </div>
          <div className="h-title">{c.name}</div>
          <div className="h-sub">
            {c.members.length} people · dominant work: {c.domain} · load {Math.round((natural.metrics.loads[c.id] ?? 0) * 100)}%
          </div>
        </Stagger>
        <Stagger i={1} at={at}>
          <div className="sec" style={{ marginTop: 14 }}>
            <div className="sec-title">Drawn from today's teams</div>
            {Object.entries(
              c.members.reduce<Record<string, number>>((acc, pid) => {
                const t = snap.people.find((p) => p.id === pid)!.teamId;
                acc[t] = (acc[t] ?? 0) + 1;
                return acc;
              }, {}),
            ).map(([t, n]) => (
              <div key={t} className="row" style={{ justifyContent: 'space-between', padding: '4px 0' }}>
                <TeamChip snap={snap} id={t} />
                <span className="mono">{n}</span>
              </div>
            ))}
          </div>
        </Stagger>
        <Stagger i={2} at={at}>
          <div className="small muted">Louvain is a direction, not a plan: it ignores ownership and load. Use Rovo to get a plan that respects the guardrails.</div>
        </Stagger>
      </div>
    );
  }
  const ex = explainTeam(snap, id, moves);
  if (!ex) return null;
  let i = 0;
  return (
    <div>
      <Stagger i={i++} at={at}>
        <div className="sec-title">
          <Users size={12} /> Team
        </div>
        <div className="h-title">{ex.name}</div>
        <div className="h-sub">
          {ex.size} people · cognitive load <b style={{ color: ex.load > 0.8 ? 'var(--coral)' : 'var(--ink)' }}>{Math.round(ex.load * 100)}%</b>
        </div>
      </Stagger>
      <Stagger i={i++} at={at}>
        <div className="sec" style={{ marginTop: 14 }}>
          <div className="sec-title">Pulled across the boundary by</div>
          {ex.frictionPeople.map((p) => (
            <div key={p.id} className="row" style={{ justifyContent: 'space-between', padding: '4px 0', fontSize: 13 }}>
              <span>{anon ? snap.people.find((x) => x.id === p.id)?.alias : p.name}</span>
              <span className="small muted">{p.pulledToward ? `→ ${p.pulledToward}` : ''} <span className="mono">{p.friction}</span></span>
            </div>
          ))}
        </div>
      </Stagger>
      <Stagger i={i++} at={at}>
        <div className="sec">
          <div className="sec-title">Top external partners</div>
          {ex.externalPartners.map((p) => (
            <div key={p.teamId} className="row" style={{ justifyContent: 'space-between', padding: '4px 0' }}>
              <TeamChip snap={snap} id={p.teamId} />
              <span className="mono small">{p.weight}</span>
            </div>
          ))}
        </div>
      </Stagger>
      <Stagger i={i++} at={at}>
        <div className="sec">
          <div className="sec-title">Owns</div>
          <div className="small">{ex.ownedServices.join(' · ') || 'No services'}</div>
          {ex.orphaned.length > 0 && <div className="small" style={{ color: 'var(--ochre)', marginTop: 6 }}>{ex.orphaned.length} orphaned page(s)</div>}
        </div>
      </Stagger>
    </div>
  );
}

function Legend() {
  return (
    <div className="legend" style={{ marginTop: 16 }}>
      <svg width="22" height="14">
        <circle cx="11" cy="7" r="5.5" fill="var(--panel)" stroke="var(--cobalt)" strokeWidth="1.5" />
      </svg>
      <span>Person (monogram). Dashed ochre ring: sole holder of key runbooks</span>
      <svg width="22" height="14">
        <polygon points="11,1 16.5,4 16.5,10 11,13 5.5,10 5.5,4" fill="var(--panel)" stroke="#0D9488" strokeWidth="1.5" />
      </svg>
      <span>Service with its runbooks. Dotted ochre: orphaned</span>
      <svg width="22" height="14">
        <path d="M2 11 Q11 0 20 11" stroke="var(--coral)" strokeWidth="2.5" fill="none" />
      </svg>
      <span>Cross-team friction, weighted by 90-day signals</span>
      <svg width="22" height="14">
        <line x1="2" y1="7" x2="20" y2="7" stroke="var(--ink-3)" strokeOpacity="0.5" />
      </svg>
      <span>Collaboration inside a team</span>
    </div>
  );
}

// ---------------------------------------------------------------- Guardrails

function GuardrailsTab() {
  const snap = useStore((s) => s.snap);
  const metrics = useStore((s) => s.metrics);
  const breach = useStore((s) => s.breach);
  const moves = useStore((s) => s.moves);
  const anon = useStore((s) => s.anonymise);
  const at = useMemo(() => clock.now(), [breach]);
  if (!snap || !metrics) return null;
  const g = guardrails(snap, metrics);
  const live = breach && moves.includes(breach.move) ? breach : null;
  const fixes = live ? suggestFixes(snap, moves, live.move) : [];
  const nm = (pid: string) => {
    const q = snap.people.find((x) => x.id === pid);
    return q ? (anon ? q.alias : q.name) : pid;
  };
  let i = 0;
  return (
    <div>
      {live && (
        <Stagger i={i++} at={at}>
          <div className="card danger" style={{ marginBottom: 14 }}>
            <div className="card-title" style={{ color: 'var(--coral)' }}>
              <ShieldAlert size={16} /> Bus-factor fracture
            </div>
            <div className="small" style={{ marginTop: 6, lineHeight: 1.5 }}>
              <b>{describeMove(modelOf(snap), baselineAssignment(modelOf(snap)), live.move, anon)}</b> leaves {live.orphans.length} runbook{live.orphans.length === 1 ? '' : 's'} with <b>no editor left</b> in the owning team.
              {live.move.type === 'person' && <> Algorithms don't know who holds the keys at two in the morning. Conway does.</>}
            </div>
            <ul className="list">
              {live.orphans.map((o) => (
                <li key={o.id}>
                  <AlertTriangle size={13} color="var(--ochre)" style={{ marginTop: 2, flex: 'none' }} />
                  <span>
                    {o.title} <span className="muted">· {o.service}</span>
                  </span>
                </li>
              ))}
            </ul>
            <div className="row wrap" style={{ marginTop: 10 }}>
              <button className="btn outline sm" onClick={() => actions.undo()}>
                <Undo2 size={14} /> Undo
              </button>
              {fixes.map((f) => (
                <button key={f.label} className="btn outline sm" onClick={() => f.moves.forEach((mv) => actions.applyMove(mv, { quiet: true }))}>
                  {f.icon} {f.label}
                </button>
              ))}
            </div>
            <div className="small muted" style={{ marginTop: 8 }}>
              Or let Rovo find a plan that moves {live.move.type === 'person' ? nm(live.move.personId) : 'people'} <i>and</i> repairs the damage.
            </div>
          </div>
        </Stagger>
      )}
      <Stagger i={i++} at={at}>
        <div className="sec-title">Guardrails</div>
        {g.map((x) => (
          <div key={x.id} className={`card ${x.ok ? 'ok' : 'danger'}`} style={{ marginBottom: 8, padding: '10px 12px' }}>
            <div className="card-title" style={{ fontSize: 13, color: x.ok ? 'var(--emerald)' : 'var(--coral)' }}>
              {x.ok ? <ShieldCheck size={15} /> : <ShieldAlert size={15} />}
              {x.id === 'orphans' ? 'Zero orphaned runbooks' : 'Every team below 80% load'}
            </div>
            <div className="small" style={{ marginTop: 3, color: 'var(--ink)' }}>
              {x.message}
            </div>
          </div>
        ))}
        <div className="card" style={{ padding: '10px 12px', marginBottom: 8 }}>
          <div className="card-title" style={{ fontSize: 13 }}>
            <Users size={15} color="var(--ink-2)" /> Managers stay put · min team size 3
          </div>
          <div className="small muted" style={{ marginTop: 3 }}>
            Hard constraints for the Rovo optimizer. Conway never proposes headcount cuts.
          </div>
        </div>
      </Stagger>
      {metrics.orphaned > 0 && (
        <Stagger i={i++} at={at}>
          <div className="sec" style={{ marginTop: 10 }}>
            <div className="sec-title">Orphaned right now</div>
            {metrics.orphanIds.map((oid) => {
              const art = snap.artifacts.find((x) => x.id === oid)!;
              return (
                <div key={oid} className="ev">
                  <AlertTriangle size={13} color="var(--ochre)" />
                  <div>
                    <div className="txt">{art.title}</div>
                    <div className="meta">{snap.services.find((s) => s.id === art.serviceId)?.name}</div>
                  </div>
                </div>
              );
            })}
          </div>
        </Stagger>
      )}
    </div>
  );
}

function suggestFixes(snap: Snapshot, moves: Move[], mv: Move): { label: string; icon: React.ReactElement; moves: Move[] }[] {
  if (mv.type !== 'person') return [];
  const m = modelOf(snap);
  const a = applyMoves(m, baselineAssignment(m), moves);
  const personTeam = mv.to;
  const out: { label: string; icon: React.ReactElement; moves: Move[] }[] = [];
  const metrics = getState().metrics!;
  const orph = new Set(metrics.orphanIds);
  const bySvc = new Map<string, string[]>();
  for (const art of snap.artifacts) if (orph.has(art.id) && art.authors.some((x) => x[0] === mv.personId)) bySvc.set(art.serviceId, [...(bySvc.get(art.serviceId) ?? []), art.id]);
  for (const [sid] of bySvc) {
    const s = m.sIdx.get(sid)!;
    const owner = a.teamIds[a.service[s]];
    const svc = snap.services.find((x) => x.id === sid)!;
    // successor: in-team author with most weight on the service
    const w = new Map<string, number>();
    for (const art of snap.artifacts.filter((x) => x.serviceId === sid))
      for (const [pid, ww] of art.authors) if (pid !== mv.personId && a.teamIds[a.person[m.pIdx.get(pid)!]] === owner) w.set(pid, (w.get(pid) ?? 0) + ww);
    const succ = [...w.entries()].sort((x, y) => y[1] - x[1])[0]?.[0];
    const docsHeld = snap.artifacts.filter((x) => x.serviceId === sid).length;
    const heldByMover = bySvc.get(sid)!.length;
    if (heldByMover === docsHeld) out.push({ label: `Pair-move ${svc.name}`, icon: <GitMerge size={14} />, moves: [{ type: 'service', serviceId: sid, to: personTeam }] });
    if (succ) {
      const q = snap.people.find((x) => x.id === succ)!;
      out.push({ label: `Hand over ${svc.name} → ${getState().anonymise ? q.alias : q.name.split(' ')[0]}`, icon: <FileText size={14} />, moves: [{ type: 'handover', serviceId: sid, from: mv.personId, to: succ }] });
    }
  }
  return out.slice(0, 3);
}

// ---------------------------------------------------------------- Scenario & Rovo

function ScenarioTab() {
  const snap = useStore((s) => s.snap);
  const moves = useStore((s) => s.moves);
  const rovo = useStore((s) => s.rovo);
  const anon = useStore((s) => s.anonymise);
  const inForge = useStore((s) => s.inForge);
  const story = useStore((s) => s.story != null);
  if (!snap) return null;
  const m = modelOf(snap);
  const base = baselineAssignment(m);
  const busy = rovo.status === 'thinking' || rovo.status === 'replaying';
  return (
    <div>
      <div className="sec">
        <div className="sec-title" style={{ color: 'var(--violet)' }}>
          <Sparkles size={12} /> Conway agent · Rovo
        </div>
        <textarea
          className="prompt"
          value={rovo.prompt}
          placeholder={STORY_PROMPT}
          onChange={(e) => setState({ rovo: { ...getState().rovo, prompt: e.target.value } })}
          aria-label="Goal for the Rovo agent"
          data-rovo-prompt
        />
        <div className="row" style={{ marginTop: 8 }}>
          <button className="btn violet" disabled={busy} onClick={() => actions.runRovo(rovo.prompt || STORY_PROMPT)} data-rovo-run>
            <Sparkles size={15} /> {busy ? 'Working…' : 'Rebalance'}
          </button>
          {inForge && (
            <button className="btn outline" onClick={() => import('../lib/backend').then((b) => b.openRovoChat(rovo.prompt || STORY_PROMPT))}>
              Ask in Rovo chat
            </button>
          )}
          <span className="spacer" />
          <span className="small muted">deterministic · no LLM in the loop</span>
        </div>
        {rovo.feed.length > 0 && (
          <div className="feed">
            {rovo.feed.map((f) => (
              <FeedRow key={f.id} f={f} />
            ))}
            {rovo.status === 'thinking' && <Thinking />}
          </div>
        )}
        {rovo.plan && <PlanSteps />}
        {rovo.status === 'infeasible' && rovo.plan && (
          <button className="btn outline sm" style={{ marginTop: 8 }} onClick={() => actions.applyClosestPlan()}>
            Apply closest plan anyway
          </button>
        )}
      </div>
      <div className="sec">
        <div className="sec-title">
          Move log <span className="mono" style={{ letterSpacing: 0 }}>· {moves.length}</span>
          <span className="spacer" />
          {moves.length > 0 && (
            <button className="btn sm" style={{ height: 22, fontSize: 11.5 }} onClick={() => actions.resetScenario()} disabled={busy}>
              <RotateCcw size={12} /> Reset
            </button>
          )}
        </div>
        {moves.length === 0 ? (
          <div className="small muted">No moves yet. Drag a person or service onto another team, or ask Rovo.</div>
        ) : (
          <MoveLog />
        )}
      </div>
      <div className="small muted" style={{ lineHeight: 1.5 }}>
        The same <span className="mono">rebalance-org</span> action is exposed to the Rovo agent and to external agents over the Forge MCP server. Same inputs, same plan, every time.
      </div>
    </div>
  );

  function MoveLog() {
    const steps = useMemo(() => {
      const metr = moves.map((_, k) => actions.metricsFor(moves.slice(0, k + 1)));
      const before = [getState().baseline!, ...metr];
      return moves.map((mv, k) => ({ label: describeMove(m, base, mv, anon), dh: metr[k].handoffs - before[k].handoffs, dorph: metr[k].orphaned - before[k].orphaned }));
    }, [moves, anon]);
    return (
      <div>
        {steps.map((s, k) => (
          <div key={k} className="step">
            <span className="n">{k + 1}</span>
            <span>{s.label}</span>
            <span className="d" style={{ color: s.dorph > 0 ? 'var(--coral)' : s.dh < 0 ? 'var(--emerald)' : 'var(--ink-3)' }}>
              {s.dorph > 0 ? `+${s.dorph} orphaned` : `${s.dh <= 0 ? '−' : '+'}${Math.abs(s.dh).toFixed(2)} h/e`}
            </span>
          </div>
        ))}
      </div>
    );
  }
}

function FeedRow({ f }: { f: FeedItem }) {
  const p = useSince(f.at, 260);
  const e = ease.outCubic(p);
  const av =
    f.role === 'user' ? (
      <span className="avatar" style={{ background: 'var(--ink-2)' }}>
        <User size={13} />
      </span>
    ) : f.role === 'engine' ? (
      <span className="avatar" style={{ background: 'var(--ink)' }}>
        <Zap size={13} color="var(--panel)" />
      </span>
    ) : (
      <span className="avatar" style={{ background: 'var(--violet)' }}>
        <Sparkles size={13} />
      </span>
    );
  return (
    <div className="msg" style={{ opacity: e, transform: `translateY(${(1 - e) * 6}px)` }}>
      {av}
      <div className={`bubble ${f.role}`}>
        {f.role !== 'user' && f.role !== 'engine' && <div className="who">Conway agent</div>}
        <div>{f.text}</div>
        {f.detail && (
          <ul>
            {f.detail.map((d) => (
              <li key={d}>
                {f.role === 'rovo' && !/^\d/.test(d) ? <Check size={12} color="var(--emerald)" style={{ verticalAlign: -2, marginRight: 5 }} /> : null}
                {d}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function Thinking() {
  const now = clock.now();
  useSince(now, 1e9);
  return (
    <div className="msg">
      <span className="avatar" style={{ background: 'var(--violet)' }}>
        <Sparkles size={13} />
      </span>
      <div className="bubble dots">
        {[0, 1, 2].map((k) => (
          <i key={k} style={{ opacity: 0.35 + 0.65 * Math.max(0, Math.sin(clock.now() / 180 - k * 0.8)) }} />
        ))}
      </div>
    </div>
  );
}

function PlanSteps() {
  const rovo = useStore((s) => s.rovo);
  const snap = useStore((s) => s.snap)!;
  const anon = useStore((s) => s.anonymise);
  const plan = rovo.plan!;
  const m = modelOf(snap);
  const base = baselineAssignment(m);
  if (!plan.feasible) return null;
  return (
    <div className="card" style={{ marginTop: 10, padding: 8, borderColor: 'color-mix(in srgb, var(--violet) 35%, transparent)' }}>
      <div className="sec-title" style={{ padding: '4px 6px 2px', color: 'var(--violet)' }}>
        Move Replay
      </div>
      {plan.steps.map((st, k) => {
        const prev = k === 0 ? plan.before : plan.steps[k - 1].after;
        const dh = st.after.handoffs - prev.handoffs;
        const dorph = st.after.orphaned - prev.orphaned;
        const done = rovo.replayIndex >= k;
        const now = rovo.status === 'replaying' && rovo.replayIndex === k;
        return (
          <div key={k} className={`step ${done ? 'done' : ''} ${now ? 'now' : ''}`}>
            <span className="n">{done ? <Check size={11} /> : k + 1}</span>
            <span style={{ opacity: done ? 1 : 0.55 }}>{describeMove(m, base, st.move, anon)}</span>
            <span className="d" style={{ opacity: done ? 1 : 0, color: dorph > 0 ? 'var(--coral)' : dorph < 0 ? 'var(--emerald)' : dh < -0.005 ? 'var(--emerald)' : 'var(--ink-3)' }}>
              {dorph !== 0 ? `${dorph > 0 ? '+' : '−'}${Math.abs(dorph)} orph` : Math.abs(dh) > 0.005 ? `${dh < 0 ? '−' : '+'}${Math.abs(dh).toFixed(2)}` : '·'}
            </span>
          </div>
        );
      })}
      {rovo.status === 'done' && (
        <div className="row" style={{ padding: '8px 6px 2px', gap: 6 }}>
          <span className="badge" style={{ color: 'var(--emerald)', background: 'var(--emerald-soft)' }}>
            −{Math.round((1 - plan.after.handoffs / plan.before.handoffs) * 100)}% handoffs
          </span>
          <span className="badge" style={{ color: 'var(--emerald)', background: 'var(--emerald-soft)' }}>
            {plan.after.orphaned} orphaned
          </span>
          <span className="badge" style={{ color: 'var(--emerald)', background: 'var(--emerald-soft)' }}>
            peak {Math.round(plan.after.peakLoad * 100)}%
          </span>
          <span className="badge" style={{ color: 'var(--ink-2)', background: 'var(--subtle)' }}>
            ≈{(plan.waitingRemovedHours / 24).toFixed(1)} d wait/epic removed
          </span>
        </div>
      )}
    </div>
  );
}

void clamp01;
