/**
 * Focus hunting: a few times a loop the optics lose focus and hunt back (out, partly in, out again,
 * sharp). Display-only: the blur acts on where particles are drawn, never on telemetry or the camera.
 */

import { FOCUS_HUNTS, FOCUS_HUNT_BEATS, FOCUS_HUNT_CELLS } from "../config";
import { type LoopEvent, eventAt, segmentEvents } from "./schedule";

export const focusHunts = (seed: number): readonly LoopEvent[] =>
  segmentEvents(seed, 0xf0c5, FOCUS_HUNTS, FOCUS_HUNT_BEATS);

/** Display blur (Gaussian sigma, cells) at loop phase `t`: 0 when sharp, continuous, periodic. */
export function defocusAt(t: number, seed: number): number {
  const e = eventAt(focusHunts(seed), t);
  if (!e) return 0;
  const s = Math.sin(Math.PI * e.u);
  return FOCUS_HUNT_CELLS * s * s * (0.6 + 0.4 * Math.cos(4 * Math.PI * e.u));
}
