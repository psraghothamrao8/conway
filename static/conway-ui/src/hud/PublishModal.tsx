import { useEffect, useMemo, useState } from 'react';
import { Check, Download, ExternalLink, EyeOff, Eye, FileUp, Lock, X } from 'lucide-react';
import { buildBrief, SNAPSHOT_FILENAME } from '@engine';
import { bus, getState, setState, useStore } from '../lib/store';
import * as actions from '../lib/actions';
import * as backend from '../lib/backend';
import { clamp01, clock, ease } from '../lib/clock';
import { useSince, useToggleTween } from '../lib/useClock';

export function PublishModal() {
  const pub = useStore((s) => s.publish);
  const t = useToggleTween(pub.open, 220);
  if (!pub.open && t < 0.001) return null;
  return (
    <div className="scrim" style={{ opacity: t }} onMouseDown={(e) => e.target === e.currentTarget && !getState().story && close()}>
      <div className="modal" style={{ transform: `translateY(${(1 - t) * 14}px) scale(${0.98 + 0.02 * t})` }} role="dialog" aria-label="Publish Reorg Readiness Brief">
        <Body />
      </div>
    </div>
  );
}

function close() {
  setState((s) => ({ publish: { ...s.publish, open: false } }));
}

function Body() {
  const snap = useStore((s) => s.snap)!;
  const moves = useStore((s) => s.moves);
  const anon = useStore((s) => s.anonymise);
  const pub = useStore((s) => s.publish);
  const inForge = useStore((s) => s.inForge);
  const story = useStore((s) => s.story != null);
  const [img, setImg] = useState<string>('');
  const [spaces, setSpaces] = useState<backend.SpaceRef[]>([]);
  const [space, setSpace] = useState('');
  const date = new Date().toISOString().slice(0, 10);
  const [title, setTitle] = useState(`Reorg Readiness Brief · ${snap.org.name} · ${date}`);
  const brief = useMemo(() => buildBrief({ snap, moves, anonymise: anon, title }), [snap, moves, anon, title]);

  useEffect(() => {
    bus.emit({ type: 'snapshot', width: 1200, height: 750, resolve: setImg });
  }, [anon, moves]);
  useEffect(() => {
    backend.listSpaces().then((sp) => {
      setSpaces(sp);
      if (sp[0]) setSpace(sp[0].id);
    });
  }, []);

  const shutterAt = pub.stage === 'publishing' || pub.stage === 'done' ? pub.at : -1e9;
  const sp = useSince(shutterAt, 520);
  const shutterT = ease.outCubic(clamp01(sp / 0.5));
  const drop = ease.outBack(clamp01((sp - 0.45) / 0.55));

  async function publish() {
    setState({ publish: { ...getState().publish, stage: 'publishing', at: clock.now() } });
    const t0 = clock.now();
    try {
      if (inForge && space && !story) {
        const res = await backend.publishBrief({ spaceId: space, title, storage: brief.storage, pngBase64: img.split(',')[1] ?? '' });
        await clock.wait(Math.max(0, 600 - (clock.now() - t0)));
        setState({ publish: { ...getState().publish, stage: 'done', url: res.url } });
        actions.toast('Readiness Brief published to Confluence', 'success');
      } else {
        await clock.wait(900);
        setState({ publish: { ...getState().publish, stage: 'done', url: undefined, message: story ? 'preview' : 'download' } });
      }
    } catch (e) {
      setState({ publish: { ...getState().publish, stage: 'error', message: (e as Error).message } });
    }
  }

  function download() {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([brief.markdown], { type: 'text/markdown' }));
    a.download = `${title.replace(/[^\w\- ]+/g, '').replace(/\s+/g, '-')}.md`;
    a.click();
    if (img) {
      const b = document.createElement('a');
      b.href = img;
      b.download = SNAPSHOT_FILENAME;
      b.click();
    }
  }

  return (
    <>
      <div className="modal-head">
        <FileUp size={20} color="var(--cobalt)" />
        <h2>Publish Reorg Readiness Brief</h2>
        <span className="spacer" />
        <button className="btn icon sm" onClick={close} aria-label="Close">
          <X size={16} />
        </button>
      </div>
      <div className="modal-body">
        <div className="row" style={{ gap: 12, alignItems: 'flex-start' }}>
          <div style={{ flex: 1 }}>
            <div className="field">
              <label>Confluence space</label>
              {inForge && spaces.length ? (
                <select className="input" value={space} onChange={(e) => setSpace(e.target.value)}>
                  {spaces.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.key})
                    </option>
                  ))}
                </select>
              ) : (
                <select className="input" disabled>
                  <option>{inForge ? 'No writable spaces found: download instead' : 'Engineering Leadership (ENG) · preview'}</option>
                </select>
              )}
            </div>
            <div className="field">
              <label>Page title</label>
              <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
            </div>
          </div>
          <div className="thumb" style={{ width: 210, flex: 'none' }}>
            {img && <img src={img} alt="Snapshot of the current scenario" style={{ transform: `translateY(${pub.stage === 'form' || pub.stage === 'error' ? 0 : (1 - drop) * -10}px)` }} />}
            {sp > 0 && sp < 1 && <div className="shutter" style={{ transform: `translate(${-60 + shutterT * 120}%, ${-60 + shutterT * 120}%)` }} />}
          </div>
        </div>
        <table className="ba">
          <thead>
            <tr>
              <th>Metric</th>
              <th>Before</th>
              <th>After</th>
              <th>Change</th>
            </tr>
          </thead>
          <tbody>
            {brief.rows.map((r) => (
              <tr key={r.metric}>
                <td>{r.metric}</td>
                <td className="n">{r.before}</td>
                <td className="n" style={{ color: r.good ? 'var(--emerald)' : 'var(--coral)' }}>
                  {r.after}
                </td>
                <td className="n muted">{r.change}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="privacy">
          {anon ? <EyeOff size={16} color="var(--emerald)" /> : <Eye size={16} color="var(--ochre)" />}
          <div style={{ flex: 1 }}>
            <b>Anonymise is {anon ? 'ON' : 'OFF'}.</b> {anon ? 'The page shows aliases (ENG-014), never names.' : 'Names will appear on the page.'}
            <div className="small muted" style={{ marginTop: 2 }}>
              <Lock size={11} style={{ verticalAlign: -1 }} /> Runs on Atlassian. Nothing leaves your site.
            </div>
          </div>
          <button className="btn outline sm" onClick={() => actions.toggleAnonymise()}>
            {anon ? 'Show names' : 'Anonymise'}
          </button>
        </div>
        {pub.stage === 'done' && (
          <div className="published" style={{ opacity: drop }}>
            <Check size={18} color="var(--emerald)" />
            <div style={{ flex: 1 }}>
              {pub.url ? (
                <>
                  <b>Published.</b> The brief is live in Confluence with the snapshot attached.
                </>
              ) : pub.message === 'preview' ? (
                <>
                  <b>Preview only.</b> Story Mode never writes to Confluence. Publish for real from here when you're ready.
                </>
              ) : (
                <>
                  <b>Ready.</b> Not connected to Confluence here, so download the brief (Markdown + PNG).
                </>
              )}
            </div>
            {pub.url && (
              <a className="btn outline sm" href={pub.url} target="_blank" rel="noreferrer">
                Open page <ExternalLink size={13} />
              </a>
            )}
          </div>
        )}
        {pub.stage === 'error' && (
          <div className="published" style={{ background: 'var(--coral-soft)' }}>
            <X size={18} color="var(--coral)" /> Could not publish ({pub.message}). Download the brief instead.
          </div>
        )}
      </div>
      <div className="modal-foot">
        <button className="btn" onClick={download}>
          <Download size={15} /> Download .md + .png
        </button>
        <span className="spacer" />
        <button className="btn" onClick={close}>
          Close
        </button>
        <button className="btn primary" onClick={publish} disabled={pub.stage === 'publishing'} data-publish-go>
          <FileUp size={15} /> {pub.stage === 'publishing' ? 'Publishing…' : inForge ? 'Publish to Confluence' : 'Publish preview'}
        </button>
      </div>
    </>
  );
}

export async function storyPublishPreview() {
  setState({ publish: { open: true, stage: 'form', at: 0 } });
  await clock.wait(1400);
  setState({ publish: { ...getState().publish, stage: 'publishing', at: clock.now() } });
  await clock.wait(900);
  setState({ publish: { ...getState().publish, stage: 'done', message: 'preview' } });
}
