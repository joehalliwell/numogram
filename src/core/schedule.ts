/**
 * Rare instrument faults on a deterministic in-loop schedule: at most one event per segment, in Bars
 * 2–7 (clear of the landing settle, the Bar 8 coil and the dive), so no event straddles a landing or
 * the seam and live, offline and export agree.
 */

import { hnoise } from "./anim";
import { DIVE_BEATS, LOOP_BEATS, SEG_BEATS, SEG_BOUNDS } from "../config";

const BAR_BEATS = 4;

export interface LoopEvent {
  /** Loop phase [0, 1) where the event starts and ends. */
  readonly start: number;
  readonly end: number;
}

const cache = new Map<string, readonly LoopEvent[]>();

/** `count` events of `beats` each, in distinct segments picked by `hnoise(seed, salt, …)`, on a half-beat grid. */
export function segmentEvents(seed: number, salt: number, count: number, beats: number): readonly LoopEvent[] {
  const key = `${seed}:${salt}:${count}:${beats}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const segs = SEG_BEATS.map((_, s) => s)
    .sort((a, b) => hnoise(seed, salt, a) - hnoise(seed, salt, b))
    .slice(0, Math.min(count, SEG_BEATS.length))
    .sort((a, b) => a - b);
  const out = segs.map((s) => {
    const lo = BAR_BEATS;
    const hi = SEG_BEATS[s] - BAR_BEATS - DIVE_BEATS - beats;
    const beat = lo + Math.floor(hnoise(seed, salt + 1, s) * (2 * Math.max(0, hi - lo) + 1)) / 2;
    const start = SEG_BOUNDS[s] + beat / LOOP_BEATS;
    return { start, end: start + beats / LOOP_BEATS };
  });
  cache.set(key, out);
  return out;
}

/** The event live at loop phase `t` (periodic in t), with its local phase u in [0, 1), or null. */
export function eventAt(events: readonly LoopEvent[], t: number): { u: number } | null {
  const p = t - Math.floor(t);
  for (const e of events) if (p >= e.start && p < e.end) return { u: (p - e.start) / (e.end - e.start) };
  return null;
}
