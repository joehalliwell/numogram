/**
 * Telemetry dropout: a few times a loop the GPU readback link stalls. The Kalman gimbal only predicts
 * (it coasts on its last velocity), the overlay reads the last good packet, and the first packet after
 * the stall pulls the camera back. The schedule is deterministic and inside the loop (never across a
 * landing or the seam), so live, offline and export agree.
 */

import { hnoise } from "./anim";
import {
  DIVE_BEATS,
  LOOP_BEATS,
  SEG_BEATS,
  SEG_BOUNDS,
  TELEMETRY_DROPOUTS,
  TELEMETRY_DROPOUT_BEATS,
} from "../config";

const BAR_BEATS = 4;

export interface Dropout {
  /** Loop phase [0, 1) where the stall starts and ends. */
  readonly start: number;
  readonly end: number;
}

const cache = new Map<number, readonly Dropout[]>();

/** The loop's stalls: one per chosen segment, in Bars 2–7 (clear of the landing settle and the coil). */
export function telemetryDropouts(seed: number): readonly Dropout[] {
  const hit = cache.get(seed);
  if (hit) return hit;
  const segs = SEG_BEATS.map((_, s) => s)
    .sort((a, b) => hnoise(seed, 0x5a11, a) - hnoise(seed, 0x5a11, b))
    .slice(0, Math.min(TELEMETRY_DROPOUTS, SEG_BEATS.length))
    .sort((a, b) => a - b);
  const out = segs.map((s) => {
    const lo = BAR_BEATS;
    const hi = SEG_BEATS[s] - BAR_BEATS - DIVE_BEATS - TELEMETRY_DROPOUT_BEATS;
    const beat = lo + Math.floor(hnoise(seed, 0x5a12, s) * (2 * Math.max(0, hi - lo) + 1)) / 2;
    const start = SEG_BOUNDS[s] + beat / LOOP_BEATS;
    return { start, end: start + TELEMETRY_DROPOUT_BEATS / LOOP_BEATS };
  });
  cache.set(seed, out);
  return out;
}

/** True while the readback link is down at loop phase `t` (periodic in t). */
export function telemetryLost(t: number, seed: number): boolean {
  const u = t - Math.floor(t);
  return telemetryDropouts(seed).some((d) => u >= d.start && u < d.end);
}

/**
 * The live end of the link: passes fresh packets (new `seq`) through while it is up, and holds the
 * last good packet, reporting nothing fresh, while it is down.
 */
export class TelemetryLink<P extends { readonly seq?: number }> {
  private held: P | null = null;
  private lastSeq = -1;

  receive(packet: P, lost: boolean): { packet: P; fresh: boolean } {
    if (lost && this.held) return { packet: this.held, fresh: false };
    const seq = packet.seq ?? -1;
    const fresh = seq !== this.lastSeq;
    this.lastSeq = seq;
    this.held = packet;
    return { packet, fresh };
  }
}
