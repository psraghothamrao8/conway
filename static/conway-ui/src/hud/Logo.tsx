import { useRef } from 'react';
import { clock, springAt } from '../lib/clock';
import { useClockFrame } from '../lib/useClock';

/**
 * "The Converging Caliper": a square bracket (the org chart) inside a rounded arc
 * (the communication flow), joined by three tension lines that form a C.
 * On load the two loops oscillate, then snap into alignment. `busy` keeps them oscillating.
 */
export function Logo({ size = 26, busy = false }: { size?: number; busy?: boolean }) {
  const born = useRef(clock.now());
  const now = useClockFrame(busy || clock.now() - born.current < 1400);
  const el = now - born.current;
  let rot: number;
  let shift: number;
  if (busy) {
    rot = Math.sin(now / 260) * 9;
    shift = Math.sin(now / 260 + 1.2) * 1.6;
  } else {
    const settle = 1 - springAt(90, 7, Math.max(0, el - 200));
    rot = 14 * settle;
    shift = -2.2 * settle;
  }
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-label="Conway">
      <g transform={`rotate(${rot} 12 12)`}>
        <path d="M18.4 6.1 A8.6 8.6 0 1 0 18.4 17.9" stroke="var(--cobalt)" strokeWidth="2.1" strokeLinecap="round" />
      </g>
      <g transform={`translate(${shift} 0)`}>
        <path d="M14.2 8.2 H10.2 V15.8 H14.2" stroke="var(--ink)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </g>
      <g stroke="var(--cobalt)" strokeWidth="1.25" strokeLinecap="round" opacity="0.75">
        <line x1={10.2 + shift} y1="8.2" x2="7.3" y2="5.7" />
        <line x1={10.2 + shift} y1="12" x2="3.6" y2="12" />
        <line x1={10.2 + shift} y1="15.8" x2="7.3" y2="18.3" />
      </g>
    </svg>
  );
}
