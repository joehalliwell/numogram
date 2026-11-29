/** Observation: which zone anchors the detector is looking at (its drawn reticles) collapse the swarm there. */

import type { ZoneAnchor } from "../core/types";

const key = (a: ZoneAnchor): string => `${a.zone}:${a.diveTarget ? 1 : 0}`;

/** Per-anchor observation weight (1 = a reticle was drawn on it), aligned with `anchors`. */
export function observationWeights(
  anchors: readonly ZoneAnchor[],
  observed: readonly ZoneAnchor[],
): number[] {
  const seen = new Set(observed.map(key));
  return anchors.map((a) => (seen.has(key(a)) ? 1 : 0));
}
