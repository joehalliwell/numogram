/** Deterministic YOLO-style detector instability and reticle layout (matches swarmrender.py). */

import { hnoise } from "../core/anim";
import { ROLE_MIN, ROLE_SIZE, ramp } from "../core/droste";
import type { ZoneAnchor, ZoneMeasurement } from "../core/types";

export interface GlitchState {
  readonly conf: number;
  readonly dropped: boolean;
  readonly label: number;
  readonly dx: number;
  readonly dy: number;
  readonly ds: number;
  readonly jit: number;
}

export interface ReticleLayout {
  readonly cx: number;
  readonly cy: number;
  readonly halfBox: number;
  readonly zoneLabel: string | null;
  readonly zoneLabelSize: number;
  readonly zoneLabelAlpha: number;
  readonly lockLevel: number;
  readonly targetBracketHalf: number | null;
}

export function computeGlitch(
  seed: number,
  z: number,
  k: number,
  n: number,
  fly: number,
): GlitchState {
  const conf = n / (n + fly + 1);
  const b = Math.floor(k / 2);
  const h = (i: number) => hnoise(seed, z, b, i);
  const unsure = Math.max(0, 1 - conf);
  // Focused structures (conf >= ~0.9) lock cleanly with zero jitter/dropout/misread;
  // unsettled zones drop out aggressively, and shattered zones (conf < 0.22) lose lock completely.
  const instab = Math.pow(Math.max(0, (unsure - 0.1) / 0.9), 1.4);
  const confNoise = (h(0) - 0.5) * (0.03 + 0.08 * instab);
  return {
    conf: Math.max(0.05, Math.min(0.99, conf + confNoise)),
    dropped: conf < 0.22 || (instab > 0 && h(1) < Math.min(0.95, instab * 0.92)),
    label: instab > 0 && h(2) < instab * 0.16 ? 9 - z : z,
    dx: (h(3) - 0.5) * 2,
    dy: (h(4) - 0.5) * 2,
    ds: (h(5) - 0.5) * 2,
    jit: instab * 0.34,
  };
}

export interface ResolvedReticle {
  readonly measurement: ZoneMeasurement;
  readonly anchor: ZoneAnchor;
  readonly glitch: GlitchState;
  readonly reticle: ReticleLayout;
}

/**
 * Computes the detector box and its bound large zone label.
 * Both share the same jittered centre, dropout, and syzygetic twin misread as one measurement.
 */
export function computeReticle(
  a: ZoneAnchor,
  aspect: number,
  g: GlitchState,
): ReticleLayout | null {
  const maxR = a.diveTarget ? 0.95 : 0.46;
  if (
    a.r > maxR ||
    !(a.x > -a.r && a.x < aspect + a.r && a.y > -a.r && a.y < 1 + a.r) ||
    g.dropped ||
    a.alpha < 0.35
  ) {
    return null;
  }
  const jitR = a.diveTarget ? Math.min(a.r, 0.14) : a.r;
  const cx = a.x + g.dx * g.jit * jitR * 0.3;
  const cy = a.y + g.dy * g.jit * jitR * 0.3;
  const halfBox = a.r * 1.15 * (1 + g.ds * g.jit * (a.diveTarget ? 0.08 : 0.25));

  const rawSize = a.r * 0.9;
  const numeralA = a.diveTarget
    ? a.alpha * ramp(a.r, 0.004, 0.012)
    : a.alpha * (1 - ramp(a.r, 0.14, 0.34)) * ramp(a.r, 0.004, 0.012);
  const showZone = rawSize >= ROLE_MIN.zone && numeralA >= 0.35;
  const lockLevel = Math.max(0, Math.min(1, a.lockLevel ?? 0));
  // Snappy targeting bracket: snaps in wide (3.2x) and slams shut onto the rim (*bam*)
  const hunt = 0.14 * Math.sin(Math.PI * 2.0 * lockLevel) * (1 - lockLevel);
  const targetBracketHalf =
    lockLevel > 0.02
      ? halfBox * Math.max(1.0, 1.0 + 2.2 * Math.pow(1 - lockLevel, 2.6) + hunt) + 0.005
      : null;

  return {
    cx,
    cy,
    halfBox,
    zoneLabel: showZone ? String(g.label) : null,
    zoneLabelSize: ROLE_SIZE.zone,
    zoneLabelAlpha: showZone ? 1.0 : 0.0,
    lockLevel,
    targetBracketHalf,
  };
}

/**
 * Resolves all active reticles for a frame, keeping any active dive-target reticle
 * visible until the inset matching zone locks its own reticle and numeral.
 */
export function resolveReticles(
  zones: readonly ZoneMeasurement[],
  aspect: number,
  seed: number,
  k: number,
): ResolvedReticle[] {
  const candidates: ResolvedReticle[] = [];
  const takenOver = new Set<number>();

  for (const zm of zones) {
    const rawG = computeGlitch(seed, zm.anchor.zone, k, zm.resolved, zm.flying);
    const L = Math.max(0, Math.min(1, zm.anchor.lockLevel ?? 0));
    // Locking target stabilizes: stops dropping out, stops twin misreads, damps jitter to zero.
    const g: GlitchState =
      L > 0.02
        ? {
            ...rawG,
            conf: Math.min(0.99, Math.max(rawG.conf, rawG.conf + (0.99 - rawG.conf) * L)),
            dropped: L >= 0.25 ? false : rawG.dropped,
            label: L >= 0.25 ? zm.anchor.zone : rawG.label,
            jit: rawG.jit * (1 - L) * (1 - L),
          }
        : rawG;
    const ret = computeReticle(zm.anchor, aspect, g);
    if (!ret) continue;
    if (!zm.anchor.diveTarget && ret.zoneLabel !== null) {
      takenOver.add(zm.anchor.zone);
    }
    candidates.push({ measurement: zm, anchor: zm.anchor, glitch: g, reticle: ret });
  }

  return candidates.filter(
    (c) => !c.anchor.diveTarget || !takenOver.has(c.anchor.zone),
  );
}
