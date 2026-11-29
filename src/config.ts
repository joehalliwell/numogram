/**
 * Every tuning knob of the piece, in one place. Structural data (lore tables, Hershey glyphs,
 * reference geometry, GPU buffer sizes) stays with the code that owns it.
 *
 * WGSL cannot import this: `CHAMBER_OVERSCAN` is mirrored in `scene.wgsl` (guarded by wgsl.test.ts).
 */

import type { Regime, RGB, TextRole } from "./core/types";

// ── Loop & pacing ────────────────────────────────────────────────────────────────────────────
export const BPM = 140;
export const TARGET_FPS = 30;
export const LOOP_BEATS = 112; // 48.0 s = 1440 exact frames at 30 fps
export const LOOP_SECONDS = 48; // LOOP_BEATS at BPM
export const PHASES = 9;
export const PHRASE_BEATS = 32; // 8-bar 140 BPM macro cycle (~13.71 s)
export const SWOOP_BEATS = 1; // Bar 8 Beat 4: snappy 1-beat wormhole dive (~0.43 s)
// 3 dives (1 full Time-Circuit cycle 7->5->1) on 32-beat macro cycles:
// Dive 0 = 48 beats (16-beat cold-boot/recognition intro + 32-beat macro cycle); Dives 1..2 = 32 beats each.
export const SEG_BEATS = [48, 32, 32] as const;
export const SEG_BOUNDS = [0.0, 48 / LOOP_BEATS, 80 / LOOP_BEATS, 1.0] as const;
export const SEG_HOLDS = [
  (48 - SWOOP_BEATS) / 48,
  (32 - SWOOP_BEATS) / 32,
  (32 - SWOOP_BEATS) / 32,
] as const;
export const HOLD = 0.15;
export const BOOT_SECONDS = 4.5;

// ── Stage & sprouting cadences (whole cycles per loop) ───────────────────────────────────────
// Resting stage orientations (radians) per macro cycle: upright -> inverted cant -> diagonal cant
export const STAGE_ANGLES = [0.0, 2.72, -0.4] as const;
export const SLOT_CYCLES = [3, 4, 5] as const;
export const BUD_CYCLES = [5, 7] as const;
// Coherent, long-lived cadences for crisis recursion (no high-frequency strobing noise)
export const CRISIS_SLOT_CYCLES = [4, 5, 6, 4, 5, 6, 7] as const;
export const CRISIS_GEN2_CYCLES = [5, 7] as const;
export const CRISIS_GEN3_CYCLES = [5, 7] as const;
export const CRISIS_GEN4_CYCLES = [7] as const;

// ── Per-segment regimes (one per dive, crossfaded from dive start to REGIME_SETTLE_BEATS after landing) ─
export const REGIMES: readonly Regime[] = [
  { whorl: 1.0, speed: 1.0, pull: 1.0, spread: 1.0 }, // -> 7: loose, viscous (the original look)
  { whorl: -1.4, speed: 1.35, pull: 0.85, spread: 0.9 }, // -> 5: counter-handed, twitchy, compact
  { whorl: 0.55, speed: 0.7, pull: 1.0, spread: 1.12 }, // -> 1: laminar, slow, dense, sprawling
];
export const REGIME_SETTLE_BEATS = 2.0;

// ── Analysis insight (what the AI has worked out by each segment; resets at the seam) ────────────
// 0 = detect (reticles + readouts), 1 = + topology (syzygies, currents, one wrong chord), 2 = + lore
// (gates, demons, mesh crossings; the wrong chord withdrawn). [2, 2, 2] restores the full overlay.
export const INSIGHT_STAGES = [0, 1, 2] as const;
// Confident wrong chords the topology stage may draw: pairs summing to ten, not nine.
export const WRONG_CHORDS = [
  [1, 9],
  [2, 8],
  [3, 7],
  [4, 6],
] as const;

// ── Landing, emergence & acquisition ─────────────────────────────────────────────────────────
export const EXPAND_START = 0.5; // unfurl begins as the black quench lifts...
export const EXPAND_BEATS = 2.5; // ...and the forms are fully open by mid Bar 1
export const EXPAND_FROM = 0.35; // diagram scale at the instant of landing
export const ACQUIRE_START = 1.0; // the front starts spreading once the unfurled diagram is in view...
export const FORM_LAG = 0.75; // ...and a zone's reticle appears this long after the front reaches it
export const ACQUIRE_BEATS = 4.0; // post-landing tracking acquisition spreads from the remerged zone
export const ACQUIRE_SOFT = 0.06; // acquisition front softness (layout units)
export const TRACK_RAMP_START = 0.0; // tracking fades in from the landing frame (eased out)...
export const TRACK_RAMP_BEATS = 2.0; // ...the strongest structure at once, the rest over 2 beats
export const TRACK_FLOOR = 0.05; // tracking strength at the instant of landing

// ── Crisis ───────────────────────────────────────────────────────────────────────────────────
export const ACTIVE_HANDOVER = 0.5; // fraction of a segment at which the crisis hands over to the target
export const HANDOVER_BEATS = 2.0; // crisis crossfade from the exit zone to the new target
export const ACTIVE_VISIBLE = 0.2; // the active reticle follows once the target's crisis level is visible

// ── Dive & detent ────────────────────────────────────────────────────────────────────────────
export const DIVE_LAUNCH_VEL = 0.25; // log-depth velocity leaving the Bar 8 coil (beats^-1)
export const DIVE_IMPACT_VEL = 1.8; // log-depth velocity at g = 1 impact (beats^-1)
export const PHASE_SPLIT = 0.2; // dive depth g where the pinch (Phase A) hands over to punch-through (B)
export const SPRING_OMEGA_N = 8.4; // stiff damped detent natural frequency (rad / beat, ~3.1 Hz)
export const SPRING_ZETA = 0.75; // damped: a single firm catch, no ringing
export const LANDING_KICK = 0.1; // fraction of the dive impact the camera catch shows

// ── Camera (Kalman gimbal) ───────────────────────────────────────────────────────────────────
export const CHAMBER_OVERSCAN = 2.0; // headroom for camera roll + pan (mirrored in scene.wgsl)
export const CAMERA_Q_ACC = 0.28; // process noise: lower = heavier, more inertial...
export const CAMERA_R_MEAS = 0.2; // ...measurement noise: higher = trusts each centroid less (t50 ~1.6 s)
export const CAMERA_WANDER = 0.025; // idle drift amplitude (viewport heights) layered on the tracker
export const FOCUS_ENGAGE_BEATS = 2.5; // focus-pull zoom engages over this long once emergence is done

// ── Camera roll ──────────────────────────────────────────────────────────────────────────────
export const ALIGN_STRENGTH = 0.6; // the servo squares the camera up this fraction of each world's cant
export const ROLL_SERVO_FRAC = 0.05; // servo engages this far through the segment, releases for the dive
export const ALIGN_OMEGA = 0.9; // servo spring (rad/beat)...
export const ALIGN_ZETA = 0.5; // ...and its damping while engaged
export const ROLL_FRICTION = 0.001; // free-coast friction (1/beat)
export const ROLL_DIVE_TORQUE = 3.2; // sin-shaped torque through the dive

// ── Swarm ────────────────────────────────────────────────────────────────────────────────────
export const VISIBLE = 0.02;
export const TRACK_R = 4; // tracking velocity ceiling (cells/frame)
export const CAPTURE_R = 16;
export const BASE_PARTICLES = 150_000; // at 1280x720

// ── Overlay ──────────────────────────────────────────────────────────────────────────────────
export const ORANGE_CSS = "#ff9424";
export const AMBER: RGB = [1.0, 0.64, 0.2];
export const PALE: RGB = [1.0, 0.88, 0.68];
/** Exactly two label sizes (viewport heights): large zone numerals, medium for the rest. */
export const TEXT_LARGE = 0.04;
export const TEXT_MEDIUM = 0.017;
export const ROLE_SIZE: Record<Exclude<TextRole, "tiny">, number> = {
  zone: TEXT_LARGE,
  gate: TEXT_MEDIUM,
  demon: TEXT_MEDIUM,
  mesh: TEXT_MEDIUM,
};
export const ROLE_MIN: Record<TextRole, number> = {
  zone: 0.02,
  gate: 0.012,
  demon: 0.015,
  mesh: 0.007,
  tiny: 1e9,
};
export const MIN_OVERLAY_GAIN = 0.68;
export const ACTIVE_MIN_R = 0.035; // minimum radius (viewport heights) of the active reticle
export const DOUBLE_GAP_PX = 4; // spacing between the active zone's two boxes

// ── Tracker internals (the robot's Kalman state, drawn by the overlay) ────────────────────────────
export const TRACKER_TRAIL_FRAMES = 60; // ~2 s of estimates behind the crosshair
export const TRACKER_TRAIL_STRIDE = 2; // draw every n-th trail estimate as a 1px dot
export const TRACKER_LEAD_SECONDS = 0.5; // the predicted position the lead line points at
export const TRACKER_SIGMA_K = 2; // crosshair arms span +-k sigma of position uncertainty
export const TRACKER_ARM_MIN = 0.012; // viewport heights
export const TRACKER_ARM_MAX = 0.12;

// ── URL-param defaults ───────────────────────────────────────────────────────────────────────
export const DEFAULTS = {
  seed: 0,
  transport: "tracked-curved",
  shade: "density",
  speed: "0.1:0.4",
  density: 0.38,
} as const;
