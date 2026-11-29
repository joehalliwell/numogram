/** Per-segment material regimes, crossfaded across each dive so the loop stays continuous. */
import { frac } from "./anim";

import { LOOP_BEATS, REGIME_SETTLE_BEATS, REGIMES, SEG_BOUNDS, DIVE_BEATS } from "../config";
import type { Regime } from "./types";

function smooth(x: number): number {
  const c = Math.min(1, Math.max(0, x));
  return c * c * (3 - 2 * c);
}

function mix(a: Regime, b: Regime, w: number): Regime {
  return {
    whorl: a.whorl + (b.whorl - a.whorl) * w,
    speed: a.speed + (b.speed - a.speed) * w,
    pull: a.pull + (b.pull - a.pull) * w,
    spread: a.spread + (b.spread - a.spread) * w,
  };
}

/**
 * Regime at loop phase t. Segment s holds REGIMES[s]; the change from one world's material to the
 * next runs from the start of the dive (DIVE_BEATS before landing) to REGIME_SETTLE_BEATS after it.
 * The window across the seam wraps (REGIMES[last] -> REGIMES[0]), so t = 0 and t = 1 agree.
 */
export function regimeAt(t: number): Regime {
  const n = REGIMES.length;
  const b = frac(t) * LOOP_BEATS;
  let s = 0;
  while (s < n - 1 && b >= SEG_BOUNDS[s + 1] * LOOP_BEATS) s++;
  const start = SEG_BOUNDS[s] * LOOP_BEATS;
  const end = SEG_BOUNDS[s + 1] * LOOP_BEATS;
  const win = DIVE_BEATS + REGIME_SETTLE_BEATS;
  if (b - start < REGIME_SETTLE_BEATS) {
    return mix(REGIMES[(s + n - 1) % n], REGIMES[s], smooth((b - start + DIVE_BEATS) / win));
  }
  if (end - b < DIVE_BEATS) {
    return mix(REGIMES[s], REGIMES[(s + 1) % n], smooth((b - end + DIVE_BEATS) / win));
  }
  return REGIMES[s];
}
