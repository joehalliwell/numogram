/** Deterministic YOLO-style detector instability and reticle layout (matches swarmrender.py). */

import { hnoise } from "../core/anim";
import { ROLE_MIN, ROLE_SIZE, ramp } from "../core/droste";
import type { SceneFrame, ZoneAnchor, ZoneMeasurement } from "../core/types";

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
  /** The active zone is drawn as a double box. */
  readonly double: boolean;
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
  const isActive = Boolean(a.active || a.diveTarget || (a.activeLevel ?? 0) > 0.05);
  const maxR = isActive ? 0.95 : 0.46;
  if (
    a.r > maxR ||
    !(a.x > -a.r && a.x < aspect + a.r && a.y > -a.r && a.y < 1 + a.r) ||
    g.dropped ||
    a.alpha < 0.35
  ) {
    return null;
  }
  // The active zone keeps a legible box & numeral even while its geometry is tiny (e.g. just landed)
  const r = a.active ? Math.max(a.r, ACTIVE_MIN_R) : a.r;
  const jitR = isActive ? Math.min(r, 0.14) : r;
  const cx = a.x + g.dx * g.jit * jitR * 0.3;
  const cy = a.y + g.dy * g.jit * jitR * 0.3;
  const halfBox = r * 1.15 * (1 + g.ds * g.jit * (isActive ? 0.08 : 0.25));

  const rawSize = r * 0.9;
  const numeralA = isActive
    ? a.alpha * ramp(r, 0.004, 0.012)
    : a.alpha * (1 - ramp(r, 0.14, 0.34)) * ramp(r, 0.004, 0.012);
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
    double: Boolean(a.active),
  };
}

export const MIN_OVERLAY_GAIN = 0.68;
/** Minimum radius (viewport heights) of the always-visible active zone's reticle. */
export const ACTIVE_MIN_R = 0.035;

/**
 * Whether the analysis overlay holds lock this frame. Lost below MIN_OVERLAY_GAIN, at preamp
 * saturation (>= 2.0), and while the camera punches through the singularity (Phase B,
 * wormhole zoomRatio > 1): the detector cannot hold a target it is passing through.
 */
export function overlayLocked(frame: Pick<SceneFrame, "signalGain" | "wormhole">): boolean {
  if (frame.signalGain < MIN_OVERLAY_GAIN || frame.signalGain >= 2.0) return false;
  return !(frame.wormhole && frame.wormhole.kind === "dive" && frame.wormhole.zoomRatio > 1.0);
}

/**
 * Resolves all active reticles for a frame, keeping any active dive-target reticle
 * visible until the inset matching zone locks its own reticle and numeral.
 * Hides all reticles & zone numerals when signalGain is below MIN_OVERLAY_GAIN or saturated (>= 2.0).
 */
export function resolveReticles(
  zones: readonly ZoneMeasurement[],
  aspect: number,
  seed: number,
  k: number,
  signalGain = 1.0,
  locked = true,
): ResolvedReticle[] {
  // With the overlay unlocked (low/saturated gain, punch-through) only the active zone stays on screen
  const overlayOn = locked && signalGain >= MIN_OVERLAY_GAIN && signalGain < 2.0;
  const candidates: ResolvedReticle[] = [];
  const takenOver = new Set<number>();

  for (const zm of zones) {
    if (!overlayOn && !zm.anchor.active) continue;
    const rawG = computeGlitch(seed, zm.anchor.zone, k, zm.resolved, zm.flying);
    const L = Math.max(0, Math.min(1, zm.anchor.lockLevel ?? 0));
    const A = Math.max(0, Math.min(1, zm.anchor.activeLevel ?? 0));
    // Active crescendo target pulls thousands of incoming `flying` particles through its
    // measurement ring, which would artificially tank n/(n+fly+1). Keep the active zone
    // rock-solid whenever it holds real settled structure, while distant zones drop out.
    const activeStab =
      A > 0.01 && (zm.resolved > 15 || L >= 0.25 || zm.anchor.diveTarget)
        ? Math.min(1, A * 4.0)
        : 0;
    const stab = Math.max(L, activeStab);
    const g: GlitchState = zm.anchor.active
      ? { ...rawG, conf: Math.max(rawG.conf, 0.9), dropped: false, label: zm.anchor.zone, jit: 0 }
      : stab > 0.02
        ? {
            ...rawG,
            conf: Math.min(
              0.99,
              Math.max(
                rawG.conf,
                rawG.conf + (0.99 - rawG.conf) * L,
                activeStab > 0 ? 0.82 + 0.17 * activeStab : 0,
              ),
            ),
            dropped: stab >= 0.2 ? false : rawG.dropped,
            label: stab >= 0.2 ? zm.anchor.zone : rawG.label,
            jit: rawG.jit * (1 - stab) * (1 - stab),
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
