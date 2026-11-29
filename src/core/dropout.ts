/**
 * Telemetry dropout: a few times a loop the GPU readback link stalls. The Kalman gimbal only predicts
 * (it coasts on its last velocity), the overlay reads the last good packet, and the first packet after
 * the stall pulls the camera back. The schedule is deterministic and inside the loop (never across a
 * landing or the seam), so live, offline and export agree.
 */

import { TELEMETRY_DROPOUTS, TELEMETRY_DROPOUT_BEATS } from "../config";
import { type LoopEvent, eventAt, segmentEvents } from "./schedule";

export type Dropout = LoopEvent;

/** The loop's stalls (see `segmentEvents`). */
export const telemetryDropouts = (seed: number): readonly Dropout[] =>
  segmentEvents(seed, 0x5a11, TELEMETRY_DROPOUTS, TELEMETRY_DROPOUT_BEATS);

/** True while the readback link is down at loop phase `t` (periodic in t). */
export const telemetryLost = (t: number, seed: number): boolean => eventAt(telemetryDropouts(seed), t) !== null;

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
