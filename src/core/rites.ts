/** Rite paths: a demon's rite walks the numogram's own edges (syzygies, currents, gates). */

import { RITE_SAMPLES } from "../config";
import type { Layout, Path } from "./layout";
import { GATES, current, syzygy, syzygyKey } from "./model";
import type { Vec2 } from "./types";

export type HopKind = "syzygy" | "current" | "gate";

/** Which numogram edge carries the hop from zone x to zone y (null if none does). */
export function hopKind(x: number, y: number): HopKind | null {
  if (x + y === 9) return "syzygy";
  if (y === current(syzygy(x))) return "current";
  if (y === GATES[x]) return "gate";
  return null;
}

/** Samples a path from the end nearer `from` to the other end. */
function along(path: Path, from: Vec2): Vec2[] {
  const a = path.at(0);
  const b = path.at(1);
  const flip = Math.hypot(b[0] - from[0], b[1] - from[1]) < Math.hypot(a[0] - from[0], a[1] - from[1]);
  const out: Vec2[] = [];
  for (let i = 0; i <= RITE_SAMPLES; i++) out.push(path.at(flip ? 1 - i / RITE_SAMPLES : i / RITE_SAMPLES));
  return out;
}

/**
 * A rite as a polyline in layout space, through every zone centre on its route: syzygy hops are
 * chords; current and gate hops follow the drawn current and gate curves.
 */
export function ritePolyline(lay: Layout, zones: readonly number[]): Vec2[] {
  const pts: Vec2[] = [lay.pos[zones[0]]];
  for (let i = 1; i < zones.length; i++) {
    const x = zones[i - 1];
    const y = zones[i];
    const kind = hopKind(x, y);
    const path =
      kind === "current"
        ? lay.currents.get(syzygyKey(syzygy(x)))
        : kind === "gate"
          ? lay.gates.get(x)
          : undefined;
    if (path) pts.push(...along(path, lay.pos[x]));
    pts.push(lay.pos[y]);
  }
  return pts;
}
