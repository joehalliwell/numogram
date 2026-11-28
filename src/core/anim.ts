/** Loop-safe animation primitives and deterministic hashing/PRNG. */

import { DEMONS, type Demon, SYZYGIES, type Syzygy, current } from "./model";

export const LOOP_SECONDS = 48; // 112 beats at 140 BPM = 7 x 16-beat cycles = 1440 frames at 30 fps
export const PHASES = 9;

function assertCycles(c: number): number {
  if (!Number.isInteger(c)) {
    throw new Error(`non-integer cycle count ${c} would break the loop seam`);
  }
  return c;
}

export function wave(t: number, cycles = 1, offset = 0.0): number {
  return 0.5 - 0.5 * Math.cos(2 * Math.PI * (assertCycles(cycles) * t + offset));
}

export function osc(t: number, cycles = 1, offset = 0.0): number {
  return Math.sin(2 * Math.PI * (assertCycles(cycles) * t + offset));
}

export function travel(t: number, cycles = 1, offset = 0.0): number {
  const raw = assertCycles(cycles) * t + offset;
  return ((raw % 1) + 1) % 1;
}

function smooth(x: number): number {
  const u = Math.min(1, Math.max(0, x));
  return u * u * (3 - 2 * u);
}

export function window(t: number, k: number, n = PHASES, fade = 0.2): number {
  const u = (((t * n - k) % n) + n) % n;
  if (u >= 1.0) return 0.0;
  return smooth(u / fade) * smooth((1.0 - u) / fade);
}

export function local(t: number, k: number, n = PHASES): number {
  const u = (((t * n - k) % n) + n) % n;
  return u < 1.0 ? u : 0.0;
}

export function pulsesPerLoop(s: Syzygy): number {
  return current(s);
}

/** Exact 32-bit FNV-1a + Murmur finalizer matching Python's hnoise bit-for-bit. */
export function hnoise(...xs: number[]): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < xs.length; i++) {
    h = Math.imul((h ^ (xs[i] | 0)) >>> 0, 16777619) >>> 0;
  }
  h = (h ^ (h >>> 15)) >>> 0;
  h = Math.imul(h, 2246822519) >>> 0;
  h = (h ^ (h >>> 13)) >>> 0;
  return h / 4294967296;
}

/** Deterministic PRNG (Mulberry32) for repeatable particle/flow initialization. */
export class SeededRng {
  private state: number;

  constructor(seed: number) {
    this.state = (seed | 0) ^ 0x6d2b79f5;
  }

  next(): number {
    let t = (this.state = (this.state + 0x6d2b79f5) | 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  uniform(lo: number, hi: number): number {
    return lo + (hi - lo) * this.next();
  }

  int(maxExclusive: number): number {
    return Math.floor(this.next() * maxExclusive);
  }

  normal(mean = 0, std = 1): number {
    const u1 = Math.max(1e-12, this.next());
    const u2 = this.next();
    return mean + std * Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  }

  choice<T>(items: readonly T[]): T {
    return items[this.int(items.length)];
  }

  sample<T>(items: readonly T[], k: number): T[] {
    const copy = items.slice();
    const out: T[] = [];
    for (let i = 0; i < k && copy.length > 0; i++) {
      const idx = this.int(copy.length);
      out.push(copy[idx]);
      copy.splice(idx, 1);
    }
    return out;
  }
}

export class Schedule {
  constructor(
    public readonly dominant: Syzygy,
    public readonly crossings: readonly Demon[],
  ) {}

  static fromSeed(seed: number): Schedule {
    const rng = new SeededRng(seed);
    const dominant = rng.choice(SYZYGIES);
    const lesser = rng.sample(
      DEMONS.filter((d) => !d.syzygetic),
      PHASES - 1,
    );
    const domDemon = DEMONS.find(
      (d) => d.pair[0] === dominant[0] && d.pair[1] === dominant[1],
    )!;
    lesser.splice(rng.int(PHASES), 0, domDemon);
    return new Schedule(dominant, lesser);
  }
}
