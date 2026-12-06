import { useEffect, useReducer, useRef } from 'react';
import { Spring, clamp01, clock } from './clock';

/** Re-render on every clock frame while `active`. Returns the current clock time. */
export function useClockFrame(active: boolean): number {
  const [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    if (!active) return;
    return clock.subscribe(() => {
      force();
      return true;
    });
  }, [active]);
  return clock.now();
}

/** Progress 0→1 over `dur` ms since clock time `at` (re-renders until done). */
export function useSince(at: number, dur: number): number {
  const now = clock.now();
  const active = now - at < dur + 20;
  useClockFrame(active);
  return clamp01((clock.now() - at) / dur);
}

/** A spring-animated value that follows `target` on the shared clock. */
export function useSpring(target: number, stiffness = 260, damping = 26, snap = false): number {
  const ref = useRef<Spring | null>(null);
  if (!ref.current) ref.current = new Spring(target, stiffness, damping);
  const sp = ref.current;
  if (snap) sp.snap(target);
  else sp.set(target);
  const [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    let wasMoving = true;
    return clock.subscribe((t) => {
      const moving = sp.update(t);
      if (moving || wasMoving) force();
      wasMoving = moving;
      return moving;
    });
  }, [target, sp]);
  return sp.value;
}

/** 0→1 tween toward `on` (1) or off (0) over `dur` ms on the shared clock. */
export function useToggleTween(on: boolean, dur = 240): number {
  const state = useRef({ from: on ? 1 : 0, to: on ? 1 : 0, at: -1e9 });
  const s = state.current;
  const target = on ? 1 : 0;
  if (s.to !== target) {
    const cur = valueAt(s, clock.now(), dur);
    state.current = { from: cur, to: target, at: clock.now() };
  }
  const p = useSince(state.current.at, dur);
  const e = 1 - Math.pow(1 - p, 3);
  return state.current.from + (state.current.to - state.current.from) * e;
}

function valueAt(s: { from: number; to: number; at: number }, now: number, dur: number): number {
  const p = clamp01((now - s.at) / dur);
  const e = 1 - Math.pow(1 - p, 3);
  return s.from + (s.to - s.from) * e;
}
