import type { Constraints, Domain } from './types';

const WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, zero: 0, no: 0 };

export interface ParsedConstraints {
  constraints: Constraints;
  /** Human-readable list of what was understood, for the Rovo feed. */
  understood: string[];
}

function num(s: string): number {
  const k = s.toLowerCase();
  return k in WORDS ? WORDS[k] : Number(k);
}

/**
 * Deterministic translation of a plain-English goal into numeric constraints.
 * Rovo's LLM does this in chat; the in-app panel uses this parser so the
 * on-screen behaviour never depends on a model call.
 */
export function parseConstraints(text: string): ParsedConstraints {
  const t = text.replace(/\s+/g, ' ').trim();
  const c: Constraints = {};
  const understood: string[] = [];

  const h =
    t.match(/hand-?offs?[^.\d]{0,40}?(?:under|below|<|less than|at most|≤|no more than|to)\s*(\d+(?:\.\d+)?)/i) ??
    t.match(/(?:under|below|<|less than|at most)\s*(\d+(?:\.\d+)?)\s*hand-?offs?/i);
  if (h) {
    c.maxHandoffs = Number(h[1]);
    const scoped = /payouts?\s+hand-?offs?|hand-?offs?\s+(?:on|for|in)\s+(?:instant\s+)?payouts?/i.test(t);
    if (scoped) c.handoffScope = 'payouts' as Domain;
    understood.push(`handoffs per epic ≤ ${c.maxHandoffs}${scoped ? ' (Instant Payouts epics)' : ''}`);
  }

  const l =
    t.match(/(\d{1,3})\s*%\s*(?:cognitive\s+)?load/i) ??
    t.match(/load[^.\d]{0,40}?(?:under|below|<|less than|at most|≤)\s*(\d{1,3})\s*%?/i);
  if (l) {
    c.maxLoad = Math.min(1, Number(l[1]) / 100);
    understood.push(`every team's cognitive load ≤ ${Math.round(c.maxLoad * 100)}%`);
  }

  const o = t.match(/\b(zero|no|\d+)\s+orphan/i) ?? t.match(/orphan\w*[^.\d]{0,20}?(?:under|below|at most|≤)\s*(\d+)/i);
  if (o) {
    c.maxOrphans = num(o[1]);
    understood.push(`orphaned runbooks ≤ ${c.maxOrphans}`);
  }

  const mv = t.match(/\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:moves?|changes?|steps?)/i) ?? t.match(/(?:max(?:imum)?|at most)\s+(\d+)\s+moves?/i);
  if (mv) {
    c.maxMoves = Math.max(1, Math.min(10, num(mv[1])));
    understood.push(`at most ${c.maxMoves} moves`);
  }

  if (/keep managers|managers stay/i.test(t)) c.lockManagers = true;
  return { constraints: c, understood };
}

export const STORY_PROMPT =
  'Cut handoffs under 2 per epic, keep every team below 80% load, and leave zero orphaned runbooks. Six moves max.';
