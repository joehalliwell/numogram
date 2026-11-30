/**
 * Where a moment sits in its world. A world is gated on at its landing and held until the next zone
 * is acquired (by the autopilot, or a pick), which ends it a bar-locked release later: the Bar 8 coil
 * then the dive. A part cues against this clock (its stage and beats since landing), never against
 * how long the world will last, so the same part plays a held world of any length.
 */
import { DIVE_BEATS, LOOP_BEATS, SEG_BEATS } from "../config";

const BAR_BEATS = 4;

/** Emerging (the landing bar), holding, or diving (the release bar: coil, lock, dive). */
export type Stage = "emerge" | "hold" | "dive";

export interface WorldClock {
  /** Beats since the world's landing (gate on). */
  readonly since: number;
  /** Beats to the next landing once it is acquired; null while the hold is open. */
  readonly until: number | null;
  readonly stage: Stage;
}

export function clockOf(since: number, until: number | null): WorldClock {
  const stage = until !== null && until <= BAR_BEATS ? "dive" : since < BAR_BEATS ? "emerge" : "hold";
  return { since, until, stage };
}

/** Whether the clock is in the dive beat itself (the pass-through), where patterns are stripped. */
export function onDiveBeat(c: WorldClock): boolean {
  return c.until !== null && c.until <= DIVE_BEATS;
}

/** A rise from 0 at the landing to 1 after `beats`, then flat however long the world holds. */
export function ramp(c: WorldClock, beats: number): number {
  return Math.min(1, c.since / beats);
}

const SEG_STARTS = SEG_BEATS.reduce<number[]>((a, b) => [...a, a[a.length - 1] + b], [0]);

/** The clock at a loop beat in the closed loop (every world held its fixed segment); periodic. */
export function loopClock(beat: number): WorldClock {
  const b = ((beat % LOOP_BEATS) + LOOP_BEATS) % LOOP_BEATS;
  let seg = 0;
  while (seg < SEG_BEATS.length - 1 && b >= SEG_STARTS[seg + 1]) seg++;
  return clockOf(b - SEG_STARTS[seg], SEG_STARTS[seg + 1] - b);
}
