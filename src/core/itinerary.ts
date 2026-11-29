/**
 * The itinerary: which zone each world (absolute index, counting every 8-bar world since start)
 * lands in and which zone it dives to. Nobody has to steer: by default each world dives along the
 * current of its zone's syzygy (the lore), which from the Time-Circuit reproduces ROUTE. A pick
 * replaces one world's target; everything after it follows the lore from there. The past is fixed.
 */

import { DIVE_BEATS, EXPAND_BEATS, EXPAND_START, SEG_BEATS } from "../config";
import { hnoise } from "./anim";
import { ROUTE } from "./droste";
import { SYZYGIES, ZONES, current } from "./model";
import { hopKind } from "./rites";

/** Next zone for `world`, from where it `landed` and the zones landed in so far (`history`, oldest first). */
export type ZoneStrategy = ((landed: number, world: number, history: readonly number[]) => number) & {
  /** A planner's destination for a history (its ultimate target), if it has one. */
  readonly target?: (history: readonly number[]) => number;
};

/** The lore's next zone from `zone`: the current of its syzygy (Warp and Plex loop on themselves). */
export function loreNext(zone: number): number {
  const syz = SYZYGIES.find((s) => s[0] === zone || s[1] === zone);
  if (!syz) throw new Error(`no syzygy for zone ${zone}`);
  return current(syz);
}

const LINKED: readonly (readonly number[])[] = ZONES.map((x) =>
  ZONES.filter((y) => y !== x && (hopKind(x, y) !== null || hopKind(y, x) !== null)),
);

/** Distinct zones linked to `zone` by a numogram edge (syzygy, current or gate). */
export function linkedZones(zone: number): readonly number[] {
  const nbrs = LINKED[zone];
  if (!nbrs) throw new Error(`not a zone: ${zone}`);
  return nbrs;
}

// Shortest numogram path lengths between zones, over the links (syzygy, current or gate, either way)
const DIST: readonly (readonly number[])[] = ZONES.map((a) => {
  const d = ZONES.map(() => Infinity);
  d[a] = 0;
  const queue = [a];
  while (queue.length) {
    const x = queue.shift()!;
    for (const y of LINKED[x]) if (d[y] === Infinity) (d[y] = d[x] + 1), queue.push(y);
  }
  return d;
});

/** Number of numogram links on the shortest path from zone `a` to zone `b`. */
export function zoneDistance(a: number, b: number): number {
  return DIST[a][b];
}

/** The journey's target: a least-visited zone (in `history`) other than the current one; ties by `hnoise`. */
export function novelTarget(history: readonly number[], seed: number): number {
  const here = history[history.length - 1];
  const count = ZONES.map((z) => history.filter((h) => h === z).length);
  const min = Math.min(...ZONES.filter((z) => z !== here).map((z) => count[z]));
  // Ties keyed by the visit level, so the target holds for the whole journey to it
  const rank = (z: number) => hnoise(seed, 0x7a26, z, min);
  return ZONES.filter((z) => z !== here && count[z] === min).sort((a, b) => rank(a) - rank(b))[0];
}

/** One link along a shortest numogram path from `from` towards `to`; ties by `hnoise`. */
export function pathStep(from: number, to: number, seed: number): number {
  const rank = (y: number) => hnoise(seed, 0x9a74, from, to, y);
  return LINKED[from].filter((y) => DIST[y][to] === DIST[from][to] - 1).sort((a, b) => rank(a) - rank(b))[0];
}

/**
 * Journeys: head for the least-visited zone (`novelTarget`) one link at a time (`pathStep`), and on
 * arrival pick the next. A pure function of the history, so a pick simply becomes part of it.
 */
export function journeyNext(seed: number): ZoneStrategy {
  return Object.assign(
    (landed: number, _world: number, history: readonly number[]) => pathStep(landed, novelTarget(history, seed), seed),
    { target: (history: readonly number[]) => novelTarget(history, seed) },
  );
}

/**
 * When a pick is allowed in segment `seg` (beats after landing): once the landing has unfurled,
 * right up to the dive launch. A pick after the regular crisis handover hands the crisis over again,
 * from the old target to the new one (see Itinerary.handover).
 */
export function pickWindow(seg: number): { from: number; until: number } {
  return { from: EXPAND_START + EXPAND_BEATS, until: SEG_BEATS[seg] - DIVE_BEATS };
}

export class Itinerary {
  private readonly picks = new Map<number, number>();
  private readonly handovers = new Map<number, { from: number; at: number }>();
  private lastPicked = -1;
  private readonly dest: number[] = []; // memo: target of each world, filled in order
  private strategy: ZoneStrategy;

  constructor(
    private readonly origin = ROUTE[ROUTE.length - 1],
    strategy: ZoneStrategy = loreNext,
  ) {
    this.strategy = strategy;
  }

  /** Switch the unsteered next-zone strategy from `fromWorld` onward without rewriting earlier worlds. */
  setStrategy(strategy: ZoneStrategy, fromWorld = 0): void {
    const start = Math.max(0, fromWorld);
    if (start > 0) this.to(start - 1); // freeze worlds before `start`
    this.strategy = strategy;
    this.dest.length = Math.min(this.dest.length, start);
  }

  /** The planner's destination while world `w` plays (null if the strategy has none). */
  destination(w: number): number | null {
    const target = this.strategy.target;
    if (!target) return null;
    if (w > 0) this.to(w - 1);
    return target([this.origin, ...this.dest.slice(0, Math.max(0, w))]);
  }

  /** Zone world `w` lands in. */
  from(w: number): number {
    return w <= 0 ? this.origin : this.to(w - 1);
  }

  /** Zone world `w` dives to. */
  to(w: number): number {
    if (w < 0) return this.origin;
    for (let i = this.dest.length; i <= w; i++) {
      const landed = i === 0 ? this.origin : this.dest[i - 1];
      this.dest.push(this.picks.get(i) ?? this.strategy(landed, i, [this.origin, ...this.dest]));
    }
    return this.dest[w];
  }

  /** Steer world `w` into `zone`, `at` beats after its landing. Worlds before the latest pick can't be changed. */
  pick(w: number, zone: number, at = 0): void {
    if (w < this.lastPicked) throw new Error(`world ${w} is in the past (picked up to ${this.lastPicked})`);
    if (!Number.isInteger(zone) || zone < 0 || zone > 9) throw new Error(`not a zone: ${zone}`);
    this.handovers.set(w, { from: this.to(w), at });
    this.picks.set(w, zone);
    this.lastPicked = w;
    this.dest.length = Math.min(this.dest.length, w); // recompute from w on
  }

  /** World `w`'s latest pick: the target it replaced and when (beats after landing), if it was steered. */
  handover(w: number): { from: number; at: number } | undefined {
    return this.handovers.get(w);
  }

  /** Whether world `w` was steered (rather than following the lore). */
  picked(w: number): boolean {
    return this.picks.has(w);
  }
}

/**
 * The user's next-zone selection: it always takes precedence. A pick waits for the next open pick
 * window (one made during a landing or a dive steers the first world whose window opens), and a newer
 * pick always replaces an older one, queued or already applied.
 */
export class Steering {
  private pending: number | null = null;

  request(zone: number): void {
    this.pending = zone;
  }

  /** Apply the pending pick to world `w` (segment `seg`, `x` beats after landing) if its window is open. */
  apply(itinerary: Itinerary, w: number, seg: number, x: number): number | null {
    if (this.pending === null) return null;
    const win = pickWindow(seg);
    if (x < win.from || x >= win.until) return null;
    const zone = this.pending;
    this.pending = null;
    itinerary.pick(w, zone, x);
    return zone;
  }
}
