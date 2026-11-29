/** World materials (from the zone each world lands in), crossfaded across each dive so the loop stays continuous. */
import { frac } from "./anim";

import { LOOP_BEATS, REGIME_SETTLE_BEATS, SEG_BEATS, SEG_BOUNDS, DIVE_BEATS, SNOW_RELEASE_BEATS, envOf } from "../config";
import { ROUTE } from "./droste";
import type { Regime } from "./types";

/** The lore's zone for segment `s`: the one the previous dive passed through. */
const loreZone = (s: number): number => ROUTE[(s + SEG_BEATS.length - 1) % SEG_BEATS.length];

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
    smear: a.smear + (b.smear - a.smear) * w,
    shot: a.shot + (b.shot - a.shot) * w,
    sprouts: a.sprouts + (b.sprouts - a.sprouts) * w,
    pump: a.pump + (b.pump - a.pump) * w,
    snow: a.snow + (b.snow - a.snow) * w,
    close: a.close + (b.close - a.close) * w,
  };
}

/**
 * Regime at loop phase t. Segment s holds the material of the zone it landed in (`zoneOf(s)`, the
 * lore's by default); the change from one world's material to the next runs from the start of the
 * dive (DIVE_BEATS before landing) to REGIME_SETTLE_BEATS after it. The window across the seam
 * wraps, so t = 0 and t = 1 agree.
 */
export function regimeAt(t: number, zoneOf: (seg: number) => number = loreZone): Regime {
  const n = SEG_BEATS.length;
  const R = (seg: number): Regime => envOf(zoneOf((seg + n) % n)).regime;
  const b = frac(t) * LOOP_BEATS;
  let s = 0;
  while (s < n - 1 && b >= SEG_BOUNDS[s + 1] * LOOP_BEATS) s++;
  const start = SEG_BOUNDS[s] * LOOP_BEATS;
  const end = SEG_BOUNDS[s + 1] * LOOP_BEATS;
  const win = DIVE_BEATS + REGIME_SETTLE_BEATS;
  const straight = (seg: number) => envOf(zoneOf((seg + n) % n)).straight === true;
  // Snow keeps its own window: it holds through the dive and changes just after landing, so no light
  // leaks in during a dive; out of a straight exit (a cut) it is gone on the cut, so the bang lands lit
  const snow =
    b - start < SNOW_RELEASE_BEATS && !straight(s - 1)
      ? R(s - 1).snow + (R(s).snow - R(s - 1).snow) * smooth((b - start) / SNOW_RELEASE_BEATS)
      : R(s).snow;
  // A straight exit is a cut, not a dive: the dying world keeps its material to the end, and the
  // next world's holds from the landing
  let r = R(s);
  if (b - start < REGIME_SETTLE_BEATS) {
    if (!straight(s - 1)) r = mix(R(s - 1), R(s), smooth((b - start + DIVE_BEATS) / win));
  } else if (end - b < DIVE_BEATS) {
    if (!straight(s)) r = mix(R(s), R(s + 1), smooth((b - end + DIVE_BEATS) / win));
  }
  return { ...r, snow };
}
