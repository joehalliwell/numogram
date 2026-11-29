/**
 * The itinerary: which zone each world (absolute index, counting every 8-bar world since start)
 * lands in and which zone it dives to. Nobody has to steer: by default each world dives along the
 * current of its zone's syzygy (the lore), which from the Time-Circuit reproduces ROUTE. A pick
 * replaces one world's target; everything after it follows the lore from there. The past is fixed.
 */

import { CRISIS_HANDOVER_FRAC, EXPAND_BEATS, EXPAND_START, SEG_BEATS } from "../config";
import { ROUTE } from "./droste";
import { SYZYGIES, current } from "./model";

/** The lore's next zone from `zone`: the current of its syzygy (Warp and Plex loop on themselves). */
export function loreNext(zone: number): number {
  const syz = SYZYGIES.find((s) => s[0] === zone || s[1] === zone);
  if (!syz) throw new Error(`no syzygy for zone ${zone}`);
  return current(syz);
}

/**
 * When a pick is allowed in segment `seg` (beats after landing): once the landing has unfurled,
 * until the crisis hands over to the target (after that the crisis is already growing there).
 */
export function pickWindow(seg: number): { from: number; until: number } {
  return { from: EXPAND_START + EXPAND_BEATS, until: CRISIS_HANDOVER_FRAC * SEG_BEATS[seg] };
}

export class Itinerary {
  private readonly picks = new Map<number, number>();
  private lastPicked = -1;
  private readonly dest: number[] = []; // memo: target of each world, filled in order

  constructor(private readonly origin = ROUTE[ROUTE.length - 1]) {}

  /** Zone world `w` lands in. */
  from(w: number): number {
    return w <= 0 ? this.origin : this.to(w - 1);
  }

  /** Zone world `w` dives to. */
  to(w: number): number {
    if (w < 0) return this.origin;
    for (let i = this.dest.length; i <= w; i++) {
      const landed = i === 0 ? this.origin : this.dest[i - 1];
      this.dest.push(this.picks.get(i) ?? loreNext(landed));
    }
    return this.dest[w];
  }

  /** Steer world `w` into `zone`. Worlds before the latest pick can't be changed. */
  pick(w: number, zone: number): void {
    if (w < this.lastPicked) throw new Error(`world ${w} is in the past (picked up to ${this.lastPicked})`);
    if (!Number.isInteger(zone) || zone < 0 || zone > 9) throw new Error(`not a zone: ${zone}`);
    this.picks.set(w, zone);
    this.lastPicked = w;
    this.dest.length = Math.min(this.dest.length, w); // recompute from w on
  }

  /** Whether world `w` was steered (rather than following the lore). */
  picked(w: number): boolean {
    return this.picks.has(w);
  }
}
