import { useEffect, useRef } from 'react';
import { Scene } from './canvas/scene';
import { Ribbon } from './hud/Ribbon';
import { Dock } from './hud/Dock';
import { Drawer } from './hud/Drawer';
import { PublishModal } from './hud/PublishModal';
import { CoachMarks, LensCaption, LoadingCard, MoveMenu, SparseState, StoryBar, Toasts, Utility } from './hud/Overlays';
import { getState, setState, useStore, type Lens } from './lib/store';
import * as actions from './lib/actions';
import { playStory, stopStory, storyRunning } from './story/runner';

let sceneRef: Scene | null = null;

export function App() {
  const theme = useStore((s) => s.theme);
  const phase = useStore((s) => s.phase);
  const story = useStore((s) => s.story != null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  useEffect(() => {
    const scene = new Scene(canvasRef.current!);
    sceneRef = scene;
    // Follow Atlassian's theme when embedded
    const obs = new MutationObserver(() => {
      const mode = document.documentElement.getAttribute('data-color-mode');
      if ((mode === 'dark' || mode === 'light') && mode !== getState().theme) setState({ theme: mode });
    });
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-color-mode'] });
    return () => {
      obs.disconnect();
      scene.destroy();
      sceneRef = null;
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      const s = getState();
      if (e.key === 'Escape') {
        if (storyRunning()) return stopStory();
        if (s.moveMenu) return setState({ moveMenu: null });
        if (s.publish.open) return setState({ publish: { ...s.publish, open: false } });
        if (s.layersOpen || s.datasetMenu) return setState({ layersOpen: false, datasetMenu: false });
        if (s.drawer) return actions.closeDrawer();
        if (s.focusId) return setState({ focusId: null });
        return;
      }
      if (typing || s.phase !== 'ready') return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (s.story) return;
        return e.shiftKey ? actions.redo() : actions.undo();
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        return actions.redo();
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const lenses: Record<string, Lens> = { '1': 'org', '2': 'current', '3': 'natural', '4': 'diff' };
      if (lenses[e.key] && !s.story) return actions.setLens(lenses[e.key]);
      if (e.key.toLowerCase() === 'a' && !s.story) return actions.toggleAnonymise();
      if (e.key.toLowerCase() === 'p' && !s.story) return void playStory();
      const onCanvas = document.activeElement === canvasRef.current;
      if (e.key === 'Tab' && onCanvas && s.snap) {
        e.preventDefault();
        const scene = sceneRef;
        const people = (scene?.nodes ?? []).filter((n) => n.kind !== 'leader' && n.alpha > 0.5).sort((a, b) => a.group - b.group || a.y - b.y || a.x - b.x);
        if (!people.length) return;
        const i = people.findIndex((n) => n.id === s.focusId);
        const next = people[(i + (e.shiftKey ? -1 : 1) + people.length) % people.length];
        setState({ focusId: next.id });
        return;
      }
      if (e.key === 'Enter' && onCanvas && s.focusId && (s.lens === 'current' || s.lens === 'diff') && !s.story) {
        e.preventDefault();
        const n = sceneRef?.byId.get(s.focusId);
        if (!n || !sceneRef) return;
        const p = sceneRef.toScreen(n.x, n.y);
        setState({ moveMenu: { id: n.id, x: Math.min(window.innerWidth - 240, p.x + 18), y: Math.min(window.innerHeight - 280, p.y - 10) } });
        return;
      }
      if (e.key === 'i' && s.focusId) return actions.select({ type: 'node', id: s.focusId });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="app" data-phase={phase} data-story={story ? '1' : '0'}>
      <div className="stage">
        <canvas ref={canvasRef} tabIndex={0} aria-label="Org simulation canvas. Tab cycles people, Enter opens Move to." />
      </div>
      <LensCaption />
      <Ribbon />
      <CoachMarks />
      <Dock />
      <Utility />
      <Drawer />
      <StoryBar />
      <MoveMenu />
      <PublishModal />
      <Toasts />
      <SparseState />
      <LoadingCard />
    </div>
  );
}
