/**
 * A single clock for every animation (canvas, dials, drawer, Story Mode).
 * In 'manual' mode the capture script advances time frame by frame, which
 * makes the 1080p60 video render perfectly smooth and fully deterministic.
 */
type FrameFn = (now: number) => boolean | void;

class Clock {
  mode: 'realtime' | 'manual' = 'realtime';
  private manualT = 0;
  private origin = performance.now();
  private subs = new Set<FrameFn>();
  private waiters: { at: number; resolve: () => void }[] = [];
  private raf = 0;
  private running = false;

  now(): number {
    return this.mode === 'manual' ? this.manualT : performance.now() - this.origin;
  }

  /** Register a per-frame callback. Return true from it to keep frames coming. */
  subscribe(fn: FrameFn): () => void {
    this.subs.add(fn);
    this.wake();
    return () => this.subs.delete(fn);
  }

  /** Request at least one more frame. */
  wake(): void {
    if (this.mode === 'manual' || this.running) return;
    this.running = true;
    this.raf = requestAnimationFrame(this.tick);
  }

  private tick = () => {
    this.running = false;
    const busy = this.runFrame();
    if (busy) this.wake();
  };

  private runFrame(): boolean {
    const t = this.now();
    let busy = false;
    for (const fn of [...this.subs]) if (fn(t)) busy = true;
    if (this.waiters.length) {
      const ready = this.waiters.filter((w) => w.at <= t);
      this.waiters = this.waiters.filter((w) => w.at > t);
      ready.forEach((w) => w.resolve());
      if (this.waiters.length) busy = true;
    }
    return busy;
  }

  /** Promise that resolves after `ms` of clock time (virtual-time safe). */
  wait(ms: number): Promise<void> {
    return new Promise((resolve) => {
      this.waiters.push({ at: this.now() + ms, resolve });
      this.wake();
      // rAF pauses in hidden tabs/iframes; a timer keeps scripted waits moving.
      if (this.mode === 'realtime')
        setTimeout(() => {
          if (this.mode !== 'realtime') return;
          const t = this.now();
          const ready = this.waiters.filter((w) => w.at <= t);
          if (!ready.length) return;
          this.waiters = this.waiters.filter((w) => w.at > t);
          ready.forEach((w) => w.resolve());
        }, ms + 30);
    });
  }

  // ---- capture mode
  enterManual(): void {
    this.manualT = this.now();
    this.mode = 'manual';
    cancelAnimationFrame(this.raf);
    this.running = false;
  }
  exitManual(): void {
    this.origin = performance.now() - this.manualT;
    this.mode = 'realtime';
    this.wake();
  }
  step(ms: number): void {
    this.manualT += ms;
    this.runFrame();
  }
}

export const clock = new Clock();

// ---- easing & springs ---------------------------------------------------------

export const ease = {
  linear: (t: number) => t,
  outCubic: (t: number) => 1 - Math.pow(1 - t, 3),
  inOutCubic: (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  outQuint: (t: number) => 1 - Math.pow(1 - t, 5),
  outExpo: (t: number) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t)),
  outBack: (t: number) => {
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  },
  /** cubic-bezier(.22, 1, .36, 1): the Louvain morph curve */
  morph: bezier(0.22, 1, 0.36, 1),
  standard: bezier(0.2, 0, 0, 1),
};

export function clamp01(t: number): number {
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

/** Cubic-bezier easing (CSS semantics), Newton-Raphson solve. */
export function bezier(x1: number, y1: number, x2: number, y2: number) {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sx = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sy = (t: number) => ((ay * t + by) * t + cy) * t;
  const dsx = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 8; i++) {
      const d = sx(t) - x;
      if (Math.abs(d) < 1e-5) break;
      const dd = dsx(t);
      if (Math.abs(dd) < 1e-6) break;
      t -= d / dd;
    }
    return sy(Math.min(1, Math.max(0, t)));
  };
}

/**
 * Damped spring (stiffness, damping), unit mass. Analytic step-response so it
 * is frame-rate independent: returns progress 0→1 (may overshoot) at time ms.
 */
export function springAt(stiffness: number, damping: number, ms: number): number {
  const t = ms / 1000;
  const w0 = Math.sqrt(stiffness);
  const zeta = damping / (2 * w0);
  if (zeta < 1) {
    const wd = w0 * Math.sqrt(1 - zeta * zeta);
    return 1 - Math.exp(-zeta * w0 * t) * (Math.cos(wd * t) + ((zeta * w0) / wd) * Math.sin(wd * t));
  }
  return 1 - Math.exp(-w0 * t) * (1 + w0 * t);
}

/** Time (ms) after which a spring has settled within 0.1%. */
export function springSettle(stiffness: number, damping: number): number {
  const w0 = Math.sqrt(stiffness);
  const zeta = Math.min(1, damping / (2 * w0));
  return Math.min(2500, (Math.log(1000) / (zeta * w0)) * 1000);
}

/** Stateful spring for continuously retargeted values (dial needles). */
export class Spring {
  value: number;
  velocity = 0;
  target: number;
  private last: number | null = null;
  constructor(
    v: number,
    public stiffness = 260,
    public damping = 26,
  ) {
    this.value = v;
    this.target = v;
  }
  set(target: number) {
    this.target = target;
  }
  snap(v: number) {
    this.value = v;
    this.target = v;
    this.velocity = 0;
  }
  /** Advance to clock time `now`; returns true while still moving. */
  update(now: number): boolean {
    if (this.last == null) {
      this.last = now;
      return this.value !== this.target;
    }
    let dt = Math.min(64, now - this.last) / 1000;
    this.last = now;
    while (dt > 0) {
      const h = Math.min(dt, 1 / 240);
      const f = -this.stiffness * (this.value - this.target) - this.damping * this.velocity;
      this.velocity += f * h;
      this.value += this.velocity * h;
      dt -= h;
    }
    const done = Math.abs(this.value - this.target) < 1e-4 && Math.abs(this.velocity) < 1e-3;
    if (done) {
      this.value = this.target;
      this.velocity = 0;
    }
    return !done;
  }
}
