/**
 * Every tuning knob of the piece, in one place. Structural data (lore tables, Hershey glyphs,
 * reference geometry, GPU buffer sizes) stays with the code that owns it.
 *
 * Comments say what a knob does, never what it is currently set to.
 * WGSL cannot import this: `CHAMBER_OVERSCAN` is mirrored in `scene.wgsl` (guarded by wgsl.test.ts).
 */

import type { Regime, RGB, TextRole } from "./core/types";

// ── Loop & pacing ────────────────────────────────────────────────────────────────────────────
export const BPM = 140; // tempo shared by the visual clock and the audio synth
export const TARGET_FPS = 30; // simulation and export frame rate
export const LOOP_BEATS = 112; // loop length in beats; must equal the sum of SEG_BEATS
export const LOOP_SECONDS = 48; // loop length in seconds; must equal LOOP_BEATS at BPM
export const PHASES = 9; // number of demon/mesh crossing windows per loop
export const PHRASE_BEATS = 32; // length of the 8-bar macro cycle each dive closes
export const SWOOP_BEATS = 1; // length of the wormhole dive that ends each segment
// Beats per segment, one per dive of the Time-Circuit route; the first carries the cold-boot intro.
export const SEG_BEATS = [48, 32, 32] as const;
export const SEG_BOUNDS = [0.0, 48 / LOOP_BEATS, 80 / LOOP_BEATS, 1.0] as const; // segment starts as loop phase
// Fraction of each segment spent resting before the dive launches.
export const SEG_HOLDS = [
  (48 - SWOOP_BEATS) / 48,
  (32 - SWOOP_BEATS) / 32,
  (32 - SWOOP_BEATS) / 32,
] as const;
export const BOOT_SECONDS = 4.5; // length of the cold-boot / shock re-lock envelope

// ── Stage & sprouting cadences (whole cycles per loop, so the loop closes) ───────────────────
// Resting stage orientation (radians) of each segment's world.
export const STAGE_ANGLES = [0.0, 2.72, -0.4] as const;
export const SLOT_CYCLES = [3, 4, 5] as const; // sprout slot lifecycles per loop
export const BUD_CYCLES = [5, 7] as const; // secondary bud lifecycles per loop
// Crisis recursion cadences per generation: long-lived, so the crown never strobes.
export const CRISIS_SLOT_CYCLES = [4, 5, 6, 4, 5, 6, 7] as const;
export const CRISIS_GEN2_CYCLES = [5, 7] as const;
export const CRISIS_GEN3_CYCLES = [5, 7] as const;
export const CRISIS_GEN4_CYCLES = [7] as const;

// ── Per-segment regimes: the material each world is made of ──────────────────────────────────
// whorl: flight curl multiplier, sign = handedness; speed: flight stride multiplier;
// pull: Bars 2-7 crisis suction multiplier (<= 1, TRACK_R is the ceiling); spread: crisis branch length.
export const REGIMES: readonly Regime[] = [
  { whorl: 1.25, speed: 0.8, pull: 1.0, spread: 1.0 }, // -> 7: viscous, heavy curl
  { whorl: -1.7, speed: 1.9, pull: 0.6, spread: 0.75 }, // -> 5: counter-handed, frantic, tight crown
  { whorl: 0.2, speed: 0.45, pull: 1.0, spread: 1.3 }, // -> 1: near-ballistic, slow, sprawling crown
];
export const REGIME_SETTLE_BEATS = 2.0; // how long after landing the crossfade to the new regime ends

// ── Analysis insight (what the AI has worked out by each segment; resets at the seam) ────────────
// 0 = detect (reticles + readouts), 1 = + topology (syzygies, currents, one wrong chord), 2 = + lore
// (gates, demons, mesh crossings; the wrong chord withdrawn). All 2s restores the full overlay.
export const INSIGHT_STAGES = [0, 1, 2] as const;
// Confident wrong chords the topology stage may draw: pairs summing to ten, not nine.
export const WRONG_CHORDS = [
  [1, 9],
  [2, 8],
  [3, 7],
  [4, 6],
] as const;

// ── Landing, emergence & acquisition (beats after landing unless noted) ──────────────────────
export const EXPAND_START = 0.5; // when the diagram starts to unfurl out of the singularity...
export const EXPAND_BEATS = 2.5; // ...and when it is fully open
export const EXPAND_FROM = 0.35; // diagram scale at the instant of landing (partly open, never a point)
export const ACQUIRE_START = 1.0; // when the tracking-acquisition front starts to spread...
export const FORM_LAG = 0.75; // ...how long after the front a zone's reticle appears
export const ACQUIRE_BEATS = 4.0; // how long the front takes to cover the diagram
export const ACQUIRE_SOFT = 0.06; // softness of the front's edge (layout units)
export const TRACK_RAMP_START = 0.0; // when tracking strength starts to fade in (eased out)...
export const TRACK_RAMP_BEATS = 2.0; // ...and how long it takes to reach full
export const TRACK_FLOOR = 0.05; // tracking strength at landing, so the strongest structure stays drawn

// ── Crisis ───────────────────────────────────────────────────────────────────────────────────
export const ACTIVE_HANDOVER = 0.5; // fraction of a segment at which the crisis moves to the next target
export const HANDOVER_BEATS = 2.0; // length of the crisis crossfade from exit zone to target
export const ACTIVE_VISIBLE = 0.2; // target crisis level at which the active reticle follows it

// ── Dive & detent ────────────────────────────────────────────────────────────────────────────
export const DIVE_LAUNCH_VEL = 0.25; // log-depth velocity leaving the Bar 8 coil (1/beat)
export const DIVE_IMPACT_VEL = 1.8; // log-depth velocity at impact (1/beat); higher = harder landing
export const PHASE_SPLIT = 0.2; // dive depth where the pinch (Phase A) hands over to punch-through (B)
export const SPRING_OMEGA_N = 8.4; // landing detent natural frequency (rad/beat); higher = stiffer
export const SPRING_ZETA = 0.75; // landing detent damping ratio; < 1 rings, 1 is critical
export const LANDING_KICK = 0.1; // fraction of the dive impact the camera catch shows

// ── Camera (Kalman gimbal) ───────────────────────────────────────────────────────────────────
export const CHAMBER_OVERSCAN = 2.0; // chamber size / viewport: headroom for roll + pan (mirrored in WGSL)
export const CAMERA_Q_ACC = 0.28; // process noise: lower = heavier, more inertial camera...
export const CAMERA_R_MEAS = 0.2; // ...measurement noise: higher = trusts each centroid less
export const CAMERA_WANDER = 0.025; // idle drift amplitude layered on the tracker (viewport heights)
export const FOCUS_ENGAGE_BEATS = 2.5; // how long the focus-pull zoom takes to engage after emergence

// ── Camera roll ──────────────────────────────────────────────────────────────────────────────
export const ALIGN_STRENGTH = 0.6; // fraction of each world's cant the servo squares away
export const ROLL_SERVO_FRAC = 0.05; // fraction of a segment after which the servo engages (until the dive)
export const ALIGN_OMEGA = 0.9; // servo spring (rad/beat)...
export const ALIGN_ZETA = 0.5; // ...and its damping ratio while engaged
export const ROLL_FRICTION = 0.001; // free-coast friction (1/beat): lower = dive spin carries further
export const ROLL_DIVE_TORQUE = 3.2; // angular impulse the dive pumps into the roll

// ── Swarm ────────────────────────────────────────────────────────────────────────────────────
export const VISIBLE = 0.02; // priority below which a cell is empty (mirrored in WGSL)
export const TRACK_R = 4; // tracking velocity ceiling (cells/frame); faster geometry evicts particles
export const CAPTURE_R = 16; // capture radius (cells) inside which flights curve onto their target
export const BASE_PARTICLES = 150_000; // particle count at the 1280x720 reference grid

// ── Overlay ──────────────────────────────────────────────────────────────────────────────────
export const ORANGE_CSS = "#ff9424"; // the one overlay colour
export const AMBER: RGB = [1.0, 0.64, 0.2]; // scene-side text colour
export const PALE: RGB = [1.0, 0.88, 0.68]; // scene-side lore text colour
/** Exactly two label sizes (viewport heights): large zone numerals, medium for the rest. */
export const TEXT_LARGE = 0.04;
export const TEXT_MEDIUM = 0.017;
export const TEXT_STROKE_PX = 1; // Hershey stroke width (px); 1 = hairline, like every other overlay line
export const ROLE_SIZE: Record<Exclude<TextRole, "tiny">, number> = {
  zone: TEXT_LARGE,
  gate: TEXT_MEDIUM,
  demon: TEXT_MEDIUM,
  mesh: TEXT_MEDIUM,
  epithet: TEXT_MEDIUM,
  region: TEXT_MEDIUM,
  counter: TEXT_MEDIUM,
  timeloop: TEXT_MEDIUM,
};
// Screen-space size below which a label of each role is not drawn at all.
export const ROLE_MIN: Record<TextRole, number> = {
  zone: 0.02,
  gate: 0.012,
  demon: 0.015,
  mesh: 0.007,
  epithet: 0, // drawn only under a label that was drawn
  region: 0.012,
  counter: 0,
  timeloop: 0,
  tiny: 1e9,
};
export const MIN_OVERLAY_GAIN = 0.68; // signal gain below which the overlay loses lock
export const ACTIVE_MIN_R = 0.035; // minimum radius of the active reticle (viewport heights)
export const DOUBLE_GAP_PX = 4; // spacing between the active zone's two boxes (px)

// ── Tracker internals (the robot's Kalman state, drawn by the overlay) ────────────────────────────
export const TRACKER_TRAIL_FRAMES = 60; // how many past estimates the trail keeps
export const TRACKER_TRAIL_STRIDE = 2; // draw every n-th trail estimate as a 1px dot
export const TRACKER_LEAD_SECONDS = 0.5; // how far ahead the lead line extrapolates the velocity
export const TRACKER_RESIDUAL_TAU = 0.5; // smoothing time constant of the residual (s): lower = twitchier
export const TRACKER_ARM = 0.09; // crosshair half-length (viewport heights); fixed, the readout carries the error
export const TRACKER_HORIZON = 0.21; // half-length of the dotted roll horizon through the crosshair (viewport heights)
export const TRACKER_SERVO_SHOW = 0.1; // servo engagement above which the square-up target marks are drawn

// ── Quantum display (changes where particles are drawn, never where they are) ──────────────────
export const QUANTUM_SMEAR_CELLS = 3; // superposition spread of unobserved particles (cells); observed = crisp
export const QUANTUM_STATES = 3; // candidate cells each particle flickers between while unobserved
export const QUANTUM_GROUND = 0.6; // chance per frame an unobserved particle is drawn home: higher = more detail
export const QUANTUM_BOUND = 0.35; // spread of settled (bound) particles relative to flying (free) ones
export const OBSERVE_SOFT = 0.4; // collapse falloff beyond a reticle's radius (fraction of that radius)
export const SHOT_PHOTONS = 24; // photons per unit density: lower = grainier shot noise in dim regions

// ── URL-param defaults ───────────────────────────────────────────────────────────────────────
export const DEFAULTS = {
  seed: 0,
  transport: "tracked-curved",
  shade: "density",
  speed: "0.1:0.4",
  density: 0.38,
  quantum: true, // ?quantum=0 draws the swarm classically (no superposition, no shot noise)
  log: false, // ?log=1 shows the TX beat count and the zone-path log
  insightFull: true, // ?insight=staged stages the analysis across the loop
  flash: true, // ?flash=0 disables every 1-frame white flash (photosensitivity)
} as const;
