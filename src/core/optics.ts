/** Optics prototype: which way the display shader reads the density grid (see `OPTICS`). */

import { OPTICS } from "../config";

export const OPTICS_MODES = ["off", "gloop", "defocus", "cross", "snow"] as const;
export type OpticsMode = (typeof OPTICS_MODES)[number];

export const isOpticsMode = (s: string): s is OpticsMode => (OPTICS_MODES as readonly string[]).includes(s);

export const nextOptics = (m: OpticsMode): OpticsMode =>
  OPTICS_MODES[(OPTICS_MODES.indexOf(m) + 1) % OPTICS_MODES.length];

/** The display shader's `optics` vec4: kind (its index in `OPTICS_MODES`), then three per-kind params. */
export function opticsUniform(m: OpticsMode): [number, number, number, number] {
  const kind = OPTICS_MODES.indexOf(m);
  switch (m) {
    case "gloop":
      return [kind, OPTICS.gloop.radius, OPTICS.gloop.threshold, OPTICS.gloop.edge];
    case "defocus":
      return [kind, OPTICS.defocus.radius, 0, 0];
    case "cross":
      return [kind, OPTICS.cross.arm, 0, 0];
    case "snow":
      return [kind, 0, OPTICS.snow.ground, OPTICS.snow.ink];
    default:
      return [0, 0, 0, 0];
  }
}
