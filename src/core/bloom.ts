/** Bloom scene: every zone sprouts copies of the whole, which bud copies of their own. */

import { telemetryLost } from "./dropout";
import { defocusAt } from "./focus";
import {
  Schedule,
  SeededRng,
  frac,
  hnoise,
  local as phaseLocal,
  osc,
  wave,
  window as phaseWindow,
} from "./anim";
import {
  ROUTE,
  Xf,
  Zoom,
  diveAngleProgress,
  fishPt,
  ramp,
} from "./droste";
import { Layout, type Path } from "./layout";
import { regimeAt } from "./regime";
import { ritePolyline } from "./rites";
import { segment } from "./text";
import { DEMONS, type Region, SYZYGIES, ZONES, current, region, syzygy, syzygyKey } from "./model";
import { tx } from "./tx";
import { kickAt } from "../audio/pattern";
import type { Itinerary } from "./itinerary";
import type {
  AffineOp,
  DustDot,
  GraphEdgeOverlay,
  RollState,
  Scene,
  SceneFrame,
  SproutAnchor,
  SproutDraw,
  TargetPull,
  TextAnchor,
  TextOp,
  TextRole,
  Vec2,
  WholeDraw,
  WormholeFlow,
  ZoneAnchor,
} from "./types";
import {
  ACQUIRE_BEATS,
  ACQUIRE_SOFT,
  ACQUIRE_START,
  CRISIS_HANDOVER_FRAC,
  ACTIVE_FOLLOW_LEVEL,
  ROLL_SERVO_OMEGA,
  ROLL_SERVO_ZETA,
  BOOT_SECONDS,
  BPM,
  FPS,
  SHOCK_SECONDS,
  SPROUT_BUD_CYCLES,
  CAMERA_Q_ACC,
  CAMERA_R_MEAS,
  CAMERA_WANDER,
  CHAMBER_OVERSCAN,
  CRISIS_GEN2_CYCLES,
  CRISIS_GEN3_CYCLES,
  CRISIS_GEN4_CYCLES,
  CRISIS_SLOT_CYCLES,
  DIVE_IMPACT_VEL,
  DIVE_LAUNCH_VEL,
  EXPAND_BEATS,
  EXPAND_FROM,
  EXPAND_START,
  CAMERA_FOCUS_BEATS,
  ACQUIRE_FORM_LAG_BEATS,
  CRISIS_HANDOVER_BEATS,
  INSIGHT_STAGES,
  LANDING_KICK,
  LOOP_BEATS,
  LOOP_SECONDS,
  CROSSING_PHASES,
  DIVE_PHASE_SPLIT,
  PHRASE_BEATS,
  TEXT_MIN,
  TEXT_SIZE,
  ROLL_DIVE_TORQUE,
  ROLL_FRICTION,
  ROLL_SERVO_FRAC,
  SEG_BEATS,
  SEG_BOUNDS,
  SEG_HOLDS,
  SPROUT_SLOT_CYCLES,
  LANDING_SPRING_OMEGA,
  LANDING_SPRING_ZETA,
  ZONE_STAGE_ANGLES,
  DIVE_BEATS,
  TEXT_MEDIUM,
  ACQUIRE_FLOOR,
  ACQUIRE_RAMP_BEATS,
  ACQUIRE_RAMP_START,
  TRACKER_RESIDUAL_TAU,
  INSIGHT_WRONG_CHORDS,
  KICK_PUMP_BARS,
  KICK_PUMP_BOOST,
  KICK_PUMP_DECAY,
  KICK_PUMP_DIP,
  envOf,
  BANG_BEATS,
  BANG_EXPAND_FROM,
  BANG_KICK,
  BANG_KICK_BEATS,
  SNOW_CRISIS_DARK,
  SNOW_GROUND,
  DEATH_DARK_BEATS,
  DEATH_FADE_BEATS,
} from "../config";

// Peripheral outer vertices of the stamp for clean, non-overlapping recursive tree branching
const GEN2_BRANCH_ZONES = [0, 2, 3, 6, 7, 9] as const;
const GEN3_BRANCH_ZONES = [0, 6, 9] as const;
const GEN4_BRANCH_ZONES = [0, 9] as const;

function invertAffine(a: AffineOp): AffineOp {
  const det = a.m00 * a.m11 - a.m01 * a.m10 || 1e-12;
  const inv00 = a.m11 / det;
  const inv01 = -a.m01 / det;
  const inv10 = -a.m10 / det;
  const inv11 = a.m00 / det;
  return {
    kind: "affine",
    m00: inv00,
    m01: inv01,
    m10: inv10,
    m11: inv11,
    tx: -(inv00 * a.tx + inv01 * a.ty),
    ty: -(inv10 * a.tx + inv11 * a.ty),
  };
}

/**
 * Plunge transit in log-magnification depth g in [0, 1]: a cubic Hermite leaving the Bar 8 coil at
 * DIVE_LAUNCH_VEL and accelerating the whole way down (g'' > 0 throughout, no braking crawl), arriving
 * at g = 1 with steep impact velocity DIVE_IMPACT_VEL into the stiff spring detent.
 */
export function diveCurve(u: number, hold: number): number {
  if (u <= hold) return 0.0;
  if (u >= 1.0) return 1.0;
  const s = (u - hold) / (1.0 - hold);
  const s2 = s * s;
  const s3 = s2 * s;
  return (
    DIVE_LAUNCH_VEL * (s3 - 2 * s2 + s) +
    (3 * s2 - 2 * s3) +
    DIVE_IMPACT_VEL * (s3 - s2)
  );
}

/**
 * Exact unit-impulse response of the stiff damped harmonic oscillator (m*u'' + c*u' + k*u = 0,
 * u(0) = 0, u'(0) = 1) catching the dive's impact velocity at g = 1 with C1 velocity continuity:
 * u(b) = exp(-zeta * omega_n * b) * sin(omega_d * b) / omega_d, tapered cleanly to 0 by beat 2.6.
 */
/** Post-landing tracking strength: ease-out 0 -> 1 over ACQUIRE_RAMP_BEATS from ACQUIRE_RAMP_START. */
function trackRamp(b: number): number {
  const u = Math.min(
    1.0,
    Math.max(0.0, (b - ACQUIRE_RAMP_START) / ACQUIRE_RAMP_BEATS),
  );
  // Floor keeps the strongest structure at the singularity drawn through the landing (never black)
  return ACQUIRE_FLOOR + (1.0 - ACQUIRE_FLOOR) * (1.0 - (1.0 - u) * (1.0 - u));
}

/** Wraps an angle difference into (-pi, pi]. */
export function wrapPi(a: number): number {
  return a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
}

/**
 * The roll servo's target as seen from the current roll a: the equivalent of `want` (mod 2 pi) nearest
 * a, so the servo corrects orientation without unwinding rotation the dive put in.
 */
export function servoTarget(a: number, want: number): number {
  return a + wrapPi(want - a);
}

/** Acquisition front: 1 well inside radius r, fading to 0 at r over `soft` (reverse of crisis drain). */
export function acquireMask(d: number, r: number, soft: number): number {
  return 1.0 - ramp(d, r - soft, r);
}

export function landingBounce(beatsSinceLand: number): number {
  if (beatsSinceLand <= 0.0 || beatsSinceLand >= 2.6) return 0.0;
  const wd = LANDING_SPRING_OMEGA * Math.sqrt(1.0 - LANDING_SPRING_ZETA * LANDING_SPRING_ZETA);
  const env =
    Math.exp(-LANDING_SPRING_ZETA * LANDING_SPRING_OMEGA * beatsSinceLand) *
    (1.0 - ramp(beatsSinceLand, 2.0, 2.6));
  return (Math.sin(wd * beatsSinceLand) / wd) * env;
}

/** Constant-velocity 2D Kalman filter for heavy, silky inertial tracking of average particle mass. */
export class KalmanTracker2D {
  private x: number;
  private y: number;
  private vx = 0;
  private vy = 0;
  private p00 = 0.0012;
  private p01 = 0.001;
  private p11 = 0.006;
  private innov2 = 0;
  private readonly qAcc: number;
  private readonly rMeas: number;

  constructor(x = 0, y = 0, qAcc = 0.38, rMeas = 0.14) {
    this.x = x;
    this.y = y;
    this.qAcc = qAcc;
    this.rMeas = rMeas;
  }

  reset(x: number, y: number): void {
    this.x = x;
    this.y = y;
    this.vx = 0;
    this.vy = 0;
    this.p00 = 0.0012;
    this.p01 = 0.001;
    this.p11 = 0.006;
    this.innov2 = 0;
  }

  get position(): Vec2 {
    return [this.x, this.y];
  }
  get velocity(): Vec2 {
    return [this.vx, this.vy];
  }
  /**
   * Model position standard deviation (one covariance shared by both axes). With fixed Q, R and a
   * steady update rate it converges to a data-independent fixed point: a property of the tuning.
   */
  get sigma(): number {
    return Math.sqrt(Math.max(0, this.p00));
  }
  /** Exponentially smoothed RMS innovation (measurement minus prediction): the observed tracking error. */
  get residual(): number {
    return Math.sqrt(this.innov2);
  }
  /** Move the tracked point (e.g. onto where the landing flow put the mass) keeping its velocity & covariance. */
  moveTo(x: number, y: number): void {
    this.x = x;
    this.y = y;
  }

  /** Time-update / inertial coasting step (run every tick even while async GPU readback is in flight). */
  predict(dt: number): Vec2 {
    const h = Math.max(1e-4, Math.min(0.3, dt));
    const damp = Math.exp(-1.8 * h);
    this.x += this.vx * h;
    this.y += this.vy * h;
    this.vx *= damp;
    this.vy *= damp;

    const h2 = h * h;
    const h3 = h2 * h;
    const h4 = h2 * h2;
    const q = this.qAcc * this.qAcc;
    const p00 = this.p00 + 2 * h * this.p01 + h2 * this.p11 + 0.25 * h4 * q;
    const p01 = damp * (this.p01 + h * this.p11) + 0.5 * h3 * q;
    const p11 = damp * damp * this.p11 + h2 * q;
    this.p00 = p00;
    this.p01 = p01;
    this.p11 = p11;
    return [this.x, this.y];
  }

  /** Full predict + measurement update when a fresh centroid observation arrives. */
  update(mx: number, my: number, dt: number): Vec2 {
    this.predict(dt);
    const s = this.p00 + this.rMeas;
    const k0 = this.p00 / s;
    const k1 = this.p01 / s;
    const rx = mx - this.x;
    const ry = my - this.y;
    const a = 1 - Math.exp(-Math.max(1e-4, dt) / TRACKER_RESIDUAL_TAU);
    this.innov2 += a * (rx * rx + ry * ry - this.innov2);
    this.x += k0 * rx;
    this.y += k0 * ry;
    this.vx += k1 * rx;
    this.vy += k1 * ry;
    this.p00 = (1 - k0) * this.p00;
    this.p01 = (1 - k0) * this.p01;
    this.p11 = this.p11 - k1 * this.p01;
    return [this.x, this.y];
  }
}

/**
 * Whole-section sprout crisis crescendo tied to the 32-beat (8-bar) macro cycle:
 * - Bar 1 (beats 0..4.5): calm post-dive settle with whole-system sprouting (0)
 * - Bars 2-8 Beat 3 (beats 4.5..31): monotonic accelerating crescendo (0 -> 1.0) with ZERO plateau before launch
 * - Bar 8 Beat 4 (beats 31..32, g in (0, 1)): stays at peak 1.0 through the 1-beat dive until Beat 1
 *   of the next 32-beat segment releases all tension suddenly (g = 1 -> 0).
 */
export function precursorEnv(
  u: number,
  hold: number,
  g: number,
  segBeats = PHRASE_BEATS,
): number {
  if (g >= 1.0) return 0.0;
  if (g > 0.0) return 1.0;
  const beatsBeforeLaunch = (hold - u) * segBeats;
  if (beatsBeforeLaunch >= 26.5) return 0.0; // Bar 1 (beats 0..4.5) + Dive 0 cold-boot intro completely clear
  const s = Math.min(1.0, Math.max(0.0, (26.5 - beatsBeforeLaunch) / 26.5));
  return Math.pow(s, 1.75);
}

/** Phase B (Bar 8 Beat 3 Lock): accelerating 1-beat bracket slam (beats 30..31) with zero flat tail into dive. */
export function lockEnv(
  u: number,
  hold: number,
  g: number,
  segBeats = PHRASE_BEATS,
): number {
  if (g > 0.0) return 1.0;
  const beatsBeforeLaunch = (hold - u) * segBeats;
  if (beatsBeforeLaunch >= 1.0) return 0.0;
  return Math.pow(Math.min(1.0, Math.max(0.0, 1.0 - beatsBeforeLaunch)), 1.4);
}

/**
 * Deterministic analog overdrive crescendo -> 1 exact white frame on Beat 1 -> black quench -> gain stabilization ramp:
 * - Bars 3 .. 7: clean 1.0
 * - Bar 8 Beats 1-3 (3.5 -> 0 beats before launch): sharp overdrive surge 1.0 -> 1.78 (particles blaze on black)
 * - Bar 8 Beat 4 (1-beat dive, g: 0 -> 1): pushes right to preamp rail edge 1.78 -> 1.98 (strictly < 2.0)
 * - Beat 1 of next segment (beatsSinceLand < 1 frame at 30 Hz = 112/1440 beats): 1 perfect white frame (3.0)
 *   when `whiteFlash` is on (default off: straight into the quench)
 * - Immediate quench (beatsSinceLand < 0.75 beats, ~0.32s): dead black (0.0)
 * - Gain stabilization ramp (0.75 -> 2.0 beats, Bar 1 Beats 1-2, ~0.54s): runs the exact same `stutterRamp` lock-on curve
 *   as cold boot / chamber shock (smooth u^0.55 ramp by default, or 140 BPM AGC hunting when gainFlicker is on),
 *   crossing OVERLAY_MIN_GAIN (0.68) late in Beat 2 and hitting full intensity (1.0) on Bar 1 Beat 3.
 */
export function climaxGain(
  beatsBeforeLaunch: number,
  beatsSinceLand: number,
  g: number,
  allowRecovery = true,
  seed = 0,
  stutter = false,
  whiteFlash = false,
  stabilizeEndBeats = 2.0, // full intensity on Bar 1 Beat 3 (~0.54s ramp); longer after a big bang
): number {
  if (g > 0.0) {
    return 1.78 + 0.2 * Math.pow(Math.min(1.0, g), 1.3);
  }
  const oneFrameBeats = LOOP_BEATS / (LOOP_SECONDS * 30); // exact 1 frame at 30 Hz (0.07778 beats)
  if (allowRecovery && beatsSinceLand < stabilizeEndBeats) {
    if (whiteFlash && beatsSinceLand < oneFrameBeats) return 3.0; // optional 1 solid white frame on Beat 1
    // No dip: carry the dive's overdrive straight through the landing and ease it back to normal
    const peak = 1.78 + 0.2; // climaxGain at g = 1 (end of the dive)
    let gain =
      1.0 + (peak - 1.0) * (1.0 - ramp(beatsSinceLand, 0.0, stabilizeEndBeats));
    if (stutter) {
      // FLICKER: the AGC still hunts as it settles (photosensitivity rail cap applies downstream)
      const u = Math.min(1.0, beatsSinceLand / stabilizeEndBeats);
      const sec = 0.65 + u * (SHOCK_SECONDS - 0.65);
      gain *=
        stutterRamp(u, sec, seed, true) /
        Math.max(1e-6, stutterRamp(u, sec, seed, false));
    }
    // Never above the dive's own peak (stays under the white rail; >= 3.0 would read as a flash frame)
    return Math.min(gain, peak);
  }
  if (beatsBeforeLaunch < 3.5) {
    const c = Math.pow(
      Math.min(1.0, Math.max(0.0, (3.5 - beatsBeforeLaunch) / 3.5)),
      2.0,
    );
    return 1.0 + 0.78 * c;
  }
  return 1.0;
}

function stutterRamp(u: number, sec: number, seed: number, stutter = true): number {
  const clamped = Math.max(0, Math.min(1, u));
  const base = Math.pow(clamped, 0.55);
  if (!stutter) return base;
  // Sixteenth-note quantized AGC hunting: dips + bright overshoots locked to the groove
  const bucket = Math.floor((sec * BPM * 4) / 60);
  const roll = hnoise(seed, 977, bucket);
  const dropStrength = (1 - clamped) * (1 - clamped);
  let mult = 1.0;
  if (roll < 0.32) {
    mult = 1.0 - 0.72 * dropStrength;
  } else if (roll < 0.54) {
    mult = 1.0 - 0.36 * dropStrength;
  } else if (roll > 0.86) {
    mult = 1.0 + 0.65 * dropStrength;
  }
  return Math.max(0, Math.min(2.4, base * mult));
}

/** Cold-boot rig lock-on envelope (live web pass 0 only): optional frame-0 rail flash -> Bar 1 ramp. */
export function bootGain(
  sec: number,
  seed: number,
  stutter = true,
  whiteFlash = false,
): number {
  if (sec < 0) return 0.0;
  if (whiteFlash && sec < 1 / FPS) return 3.0; // optional 1-frame full-white preamp rail flash on Beat 1
  if (sec >= BOOT_SECONDS - 1e-9) return 1.0;
  return stutterRamp(sec / BOOT_SECONDS, sec, seed, stutter);
}

/** Chamber shock re-lock envelope: 1-frame full-screen white flash -> immediate quench -> thermal blip -> ramp. */
export function shockGain(
  sec: number,
  seed: number,
  stutter = true,
  whiteFlash = false,
): number {
  if (sec < 0.033) return whiteFlash ? 3.0 : 0.0; // optional 1 frame at 30 Hz: full-screen white overload flash
  if (sec < 0.38) return 0.0; // immediate quench blackout
  if (sec < 0.65) {
    const p = (sec - 0.38) / 0.27;
    return 0.32 * Math.sin(Math.PI * p);
  }
  if (sec >= SHOCK_SECONDS) return 1.0;
  return stutterRamp((sec - 0.65) / (SHOCK_SECONDS - 0.65), sec, seed, stutter);
}

/**
 * Elapsed beats and velocity of the most recent kick hit at `loopBeat` in `zone`, looking back up
 * to one bar on the 16th grid (null if no kick fired in the last bar).
 */
function recentKick(loopBeat: number, zone: number): { dtBeats: number; vel: number } | null {
  const loopSixteenths = LOOP_BEATS * 4;
  const pos16 = (((loopBeat * 4) % loopSixteenths) + loopSixteenths) % loopSixteenths;
  const curStep = Math.floor(pos16);
  const fracStep = pos16 - curStep;
  for (let back = 0; back < 16; back++) {
    const hit = kickAt(curStep - back, zone);
    if (hit) {
      return { dtBeats: (back + fracStep) / 4, vel: hit.vel };
    }
  }
  return null;
}

/** Slow cosine LFO of KICK_PUMP_BARS bars starting at exact zero on Beat 1 (globalBeats = 0). */
function kickPumpLfo(globalBeats: number): number {
  const periodBeats = KICK_PUMP_BARS * 4;
  return 0.5 * (1 - Math.cos((2 * Math.PI * Math.max(0, globalBeats)) / periodBeats));
}

/**
 * Non-random visual gain pump locked to the zone's kick pattern, modulated by a slow cosine LFO
 * of KICK_PUMP_BARS bars starting at exact zero on Beat 1 (globalBeats = 0), scaled by the scene's
 * pump intensity (`regime.pump`).
 */
export function kickPump(
  globalBeats: number,
  loopBeat: number,
  zone: number,
  intensity = 1.0,
): number {
  const depth = kickPumpLfo(globalBeats) * Math.max(0, intensity);
  if (depth <= 1e-9) return 1.0;
  const hit = recentKick(loopBeat, zone);
  const env = hit ? Math.exp((-hit.dtBeats * (60 / BPM)) / KICK_PUMP_DECAY) * hit.vel : 0;
  return 1 + depth * (KICK_PUMP_BOOST * env - KICK_PUMP_DIP * (1 - env));
}

/**
 * Kick onset impulse for perturbing the particle swarm on the exact frame a kick hits, scaled by
 * the KICK_PUMP_BARS LFO and the scene's pump intensity (`regime.pump`).
 */
export function kickImpulse(
  globalBeats: number,
  loopBeat: number,
  zone: number,
  intensity = 1.0,
): number {
  const depth = kickPumpLfo(globalBeats) * Math.max(0, intensity);
  if (depth <= 1e-9) return 0;
  const hit = recentKick(loopBeat, zone);
  if (!hit) return 0;
  const frameBeats = (BPM / 60) / FPS;
  return hit.dtBeats < frameBeats ? depth * hit.vel : 0;
}

export interface Sprout {
  readonly zone: number;
  readonly centre: Vec2;
  readonly radius: number;
  readonly alpha: number;
  readonly angle: number;
  readonly u: number;
  readonly origin: Vec2;
  readonly ctrl: Vec2;
  readonly end: Vec2;
  readonly grow: number;
  readonly rareEcho?: boolean;
  readonly branchSalt?: number;
  /** Deterministic [0, 1) abundance rank for regime.sprouts gating (background sprouts only). */
  readonly abundance?: number;
}

export function sproutVisibility(sigma: number): number {
  return ramp(sigma, 0.2, 0.6);
}

function quadPt(a: Vec2, c: Vec2, b: Vec2, s: number): Vec2 {
  const u = 1 - s;
  const w0 = u * u;
  const w1 = 2 * u * s;
  const w2 = s * s;
  return [w0 * a[0] + w1 * c[0] + w2 * b[0], w0 * a[1] + w1 * c[1] + w2 * b[1]];
}

function growCurve(u: number): number {
  return 1 - Math.pow(1 - u, 2.2);
}

export class Garden {
  public readonly lay: Layout;
  public readonly seed: number;
  private readonly c: Vec2;

  constructor(lay: Layout, seed = 0) {
    this.lay = lay;
    this.seed = seed;
    this.c = [lay.centre[0], lay.centre[1]];
  }

  private emit(
    origin: Vec2,
    outward: Vec2,
    u: number,
    h: (i: number) => number,
    length: number,
    size: number,
  ): Omit<Sprout, "zone"> {
    const theta = Math.atan2(outward[1], outward[0]) + (h(1) - 0.5) * 2.2;
    const L = length * (0.6 + 0.8 * h(2));
    const dx = Math.cos(theta);
    const dy = Math.sin(theta);
    const end: Vec2 = [origin[0] + L * dx, origin[1] + L * dy];
    const perpScale = (h(3) - 0.5) * 1.4 * L * 0.5;
    const ctrl: Vec2 = [
      (origin[0] + end[0]) / 2 - dy * perpScale,
      (origin[1] + end[1]) / 2 + dx * perpScale,
    ];
    const grow = growCurve(u);
    const centre = quadPt(origin, ctrl, end, grow);
    const radius = u > 0 ? size * (0.5 + 0.5 * h(4)) * ramp(u, 0.0, 0.45) : 0.0;
    const alpha = ramp(u, 0.0, 0.06) * (1 - ramp(u, 0.7, 1.0));
    const angle = 2 * Math.PI * h(5) + (h(6) - 0.5) * 4.0 * u;
    return { centre, radius, alpha, angle, u, origin, ctrl, end, grow };
  }

  sprout(zone: number, slot: number, emission: number, u: number): Sprout {
    const h = (i: number) => hnoise(this.seed, zone, slot, emission, i);
    const origin = this.lay.pos[zone];
    let ox = origin[0] - this.c[0];
    let oy = origin[1] - this.c[1];
    if (Math.hypot(ox, oy) < 1e-6) {
      const a0 = 2 * Math.PI * h(0);
      ox = Math.cos(a0);
      oy = Math.sin(a0);
    }
    // ~90% delicate subordinate sprouts; ~10% rare ghostly larger Droste echoes (2-3 on screen at once)
    const rareEcho = h(7) > 0.9;
    return {
      zone,
      ...this.emit(
        origin,
        [ox, oy],
        u,
        h,
        rareEcho ? 0.4 : 0.23,
        rareEcho ? 0.105 : 0.044,
      ),
      rareEcho,
      abundance: h(8),
    };
  }

  sprouts(t: number): Sprout[] {
    const out: Sprout[] = [];
    for (const z of ZONES) {
      for (let j = 0; j < SPROUT_SLOT_CYCLES.length; j++) {
        const c = SPROUT_SLOT_CYCLES[j];
        const x = c * t + hnoise(this.seed, z, j, 99);
        const fx = Math.floor(x);
        const k = ((fx % c) + c) % c;
        const s = this.sprout(z, j, k, x - fx);
        if (s.alpha > 0.005) out.push(s);
      }
    }
    return out;
  }

  /** Coherent, higher-branching primary fronds flourishing openly around an activating zone during crisis. */
  crisisSprouts(zone: number, t: number, intensity: number): Sprout[] {
    if (intensity <= 0.03) return [];
    const env = ramp(intensity, 0.03, 0.78);
    if (env <= 0.01) return [];
    const out: Sprout[] = [];
    const origin = this.lay.pos[zone];
    // Open, lush reach during Bars 2-7 flourishing so Gen 1-4 branching reads cleanly clear of the zone rim;
    // the final-beat crisis coil pulls the entire recursive tree inward right before dive detonation.
    const flourishLen = 0.25 + 0.04 * env;
    const flourishSize = 0.048 + 0.006 * env;
    for (let j = 0; j < CRISIS_SLOT_CYCLES.length; j++) {
      const c = CRISIS_SLOT_CYCLES[j];
      const x = c * t + hnoise(this.seed, zone, j + 20, 199);
      const fx = Math.floor(x);
      const k = ((fx % c) + c) % c;
      const u = x - fx;
      const h = (i: number) => hnoise(this.seed, zone, j + 20, k, i, 17);
      // Evenly distributed radial sectors so sibling recursive trees stay legible instead of clumping
      const baseAng =
        (j / CRISIS_SLOT_CYCLES.length) * Math.PI * 2 + (h(0) - 0.5) * 0.55;
      const varietyLen = flourishLen * (0.78 + 0.44 * h(8));
      const varietySize = flourishSize * (0.8 + 0.4 * h(9));
      const base = this.emit(
        origin,
        [Math.cos(baseAng), Math.sin(baseAng)],
        u,
        h,
        varietyLen,
        varietySize,
      );
      const alpha = base.alpha * env;
      if (alpha > 0.005) {
        out.push({ ...base, zone, alpha, branchSalt: j + 11 });
      }
    }
    return out;
  }

  buds(
    parent: Sprout,
    miniPos: readonly Vec2[],
    t: number,
    cycles: readonly number[] = SPROUT_BUD_CYCLES,
    lengthScale = 1.0,
    zoneFilter?: readonly number[],
    sizeRatio = 0.38,
    salt = 0,
  ): Sprout[] {
    const out: Sprout[] = [];
    const ca = Math.cos(parent.angle);
    const sa = Math.sin(parent.angle);
    const zones = zoneFilter ?? ZONES;
    const pSalt = (parent.branchSalt ?? 0) * 31 + salt;
    for (let zi = 0; zi < zones.length; zi++) {
      const z = zones[zi];
      const m = miniPos[z];
      const rx = ca * m[0] - sa * m[1];
      const ry = sa * m[0] + ca * m[1];
      const origin: Vec2 = [
        parent.centre[0] + parent.radius * rx,
        parent.centre[1] + parent.radius * ry,
      ];
      const outVec: Vec2 = [
        origin[0] - parent.centre[0],
        origin[1] - parent.centre[1],
      ];
      for (let j = 0; j < cycles.length; j++) {
        const c = cycles[j];
        const x = c * t + hnoise(this.seed, parent.zone, z, j, 77 + pSalt);
        const fx = Math.floor(x);
        const k = ((fx % c) + c) % c;
        const u = x - fx;
        const h = (i: number) =>
          hnoise(this.seed, parent.zone, z, j, k, i, 5 + pSalt);
        const base = this.emit(
          origin,
          outVec,
          u,
          h,
          parent.radius * 1.4 * lengthScale,
          parent.radius * sizeRatio,
        );
        const alpha = base.alpha * parent.alpha;
        if (alpha > 0.01) {
          out.push({ ...base, zone: z, alpha, branchSalt: pSalt + z + 1 });
        }
      }
    }
    return out;
  }
}

export class Stamp {
  public readonly currents: readonly Vec2[][];
  public readonly gates: readonly Vec2[][];
  public readonly pos: readonly Vec2[];
  public readonly nodeR: readonly number[];
  public readonly pairs: readonly [Vec2, Vec2][];

  constructor(lay: Layout) {
    const c = lay.centre;
    let maxDist = 0;
    for (const p of lay.pos) {
      maxDist = Math.max(maxDist, Math.hypot(p[0] - c[0], p[1] - c[1]));
    }
    for (const path of [...lay.currents.values(), ...lay.gates.values()]) {
      for (const p of path.pts) {
        maxDist = Math.max(maxDist, Math.hypot(p[0] - c[0], p[1] - c[1]));
      }
    }
    const R = maxDist + lay.r;
    const lam = R / 2;
    const mapPt = (p: Vec2): Vec2 => {
      const f = fishPt(p[0] - c[0], p[1] - c[1], lam);
      return [f[0] / lam, f[1] / lam];
    };
    const sub = (pts: readonly Vec2[], count: number): Vec2[] => {
      const out: Vec2[] = new Array(count);
      for (let i = 0; i < count; i++) {
        const idx = Math.floor((i * (pts.length - 1)) / (count - 1));
        out[i] = mapPt(pts[idx]);
      }
      return out;
    };

    this.currents = [...lay.currents.values()].map((p) => sub(p.pts, 24));
    this.gates = [...lay.gates.values()].map((p) => sub(p.pts, 20));
    this.pos = lay.pos.map((p) => mapPt(p));
    this.nodeR = lay.pos.map((p) => {
      const eps = 1e-4;
      const a = mapPt(p);
      const b = mapPt([p[0] + eps, p[1]]);
      const stretch = Math.hypot(b[0] - a[0], b[1] - a[1]) / eps;
      return lay.r * 0.92 * stretch;
    });
    this.pairs = SYZYGIES.map(([a, b]) => [this.pos[a], this.pos[b]]);
  }
}

interface DustSpec {
  readonly x: number;
  readonly y: number;
  readonly cyc: number;
  readonly off: number;
  readonly alpha: number;
}

export class BloomScene implements Scene {
  public readonly id = "bloom";
  public readonly seed: number;
  public readonly schedule: Schedule;
  public gainFlicker: boolean;
  /** Photosensitivity gate for every 1-frame white flash (boot, shock relock, dive landing); default off. */
  public whiteFlash: boolean;
  /** Analysis insight stage per segment (INSIGHT_STAGES; [2, 2, 2] = full overlay throughout). */
  public insightStages: readonly number[] = INSIGHT_STAGES;

  private cachedAspect = -1;
  private lay!: Layout;
  private zoom!: Zoom;
  private garden!: Garden;
  private stamp!: Stamp;
  private demonPaths: Path[] = [];
  private dustSpecs: DustSpec[] = [];
  private kalmanTrack: Vec2[] = [];
  /** Live steering (null offline: tables, export and tests follow the lore's ROUTE). */
  private itinerary: Itinerary | null = null;
  /** This frame's steered worlds by segment (current and previous), set only inside a live buildFrame. */
  private live = new Map<number, { from: number; to: number; hand?: { from: number; at: number } }>();
  private kalmanResets = new Set<number>(); // track samples where the tracker re-seeds (landings)
  private alignTrack: number[] = []; // per-frame camera roll from the inertial square-up spring
  private servoTrack: number[] = []; // per-frame servo engagement (0..1) of that spring
  private calmAlign: Map<number, number>[] = []; // per segment: the roll if its dive pumps no spin

  constructor(seed = 0, gainFlicker = false, whiteFlash = false) {
    this.seed = seed;
    this.gainFlicker = gainFlicker;
    this.whiteFlash = whiteFlash;
    this.schedule = Schedule.fromSeed(seed);
    this.ensureAspect(16 / 9);
  }

  getLayout(aspect: number): {
    lay: Layout;
    zoom: Zoom;
    stamp: Stamp;
    demonPaths: readonly Path[];
  } {
    this.ensureAspect(aspect);
    return {
      lay: this.lay,
      zoom: this.zoom,
      stamp: this.stamp,
      demonPaths: this.demonPaths,
    };
  }

  private ensureAspect(aspect: number): void {
    if (Math.abs(aspect - this.cachedAspect) < 1e-5) return;
    this.cachedAspect = aspect;
    this.lay = new Layout(aspect);
    this.zoom = new Zoom(this.lay);
    this.garden = new Garden(this.lay, this.seed);
    this.stamp = new Stamp(this.lay);
    this.demonPaths = this.schedule.crossings.map((d) =>
      this.lay.demonPath(d.pair, d.mesh),
    );
    const rng = new SeededRng(this.seed);
    const m = 140;
    this.dustSpecs = Array.from({ length: m }, () => ({
      x: rng.uniform(0, aspect),
      y: rng.uniform(0, 1),
      cyc: 1 + rng.int(3),
      off: rng.next(),
      alpha: rng.uniform(0.04, 0.2),
    }));
    this.buildKalmanTrack();
    this.buildAlignTrack();
  }

  /** Instantaneous intensity-weighted (prio^2) chamber-space particle center of mass. */
  /**
   * Crisis handover progress x in [0, 1]: the crisis runs on the exit (remerged) zone with weight 1 - x
   * and on the new target with weight x, crossfading over CRISIS_HANDOVER_BEATS from CRISIS_HANDOVER_FRAC. Without a
   * landing (cold boot) the crisis is on the target throughout.
   */
  private crisisX(seg: number, u: number, landed: boolean): number {
    if (!landed) return 1.0;
    const b = u * SEG_BEATS[seg];
    const late = this.lateHandover(seg);
    if (late) return ramp(b, late.at, late.at + late.len);
    const h0 = CRISIS_HANDOVER_FRAC * SEG_BEATS[seg];
    return ramp(b, h0, h0 + CRISIS_HANDOVER_BEATS);
  }

  /**
   * A live pick made after the regular handover: the crisis hands over again, from the target it
   * replaced, starting at the pick (compressed to fit before the dive launch).
   */
  private lateHandover(seg: number): { from: number; at: number; len: number } | null {
    const hand = this.live.get(seg)?.hand;
    if (!hand || hand.at < CRISIS_HANDOVER_FRAC * SEG_BEATS[seg]) return null;
    const launch = SEG_BEATS[seg] - DIVE_BEATS;
    return { ...hand, len: Math.max(0.25, Math.min(CRISIS_HANDOVER_BEATS, launch - hand.at)) };
  }

  /** The zone the crisis hands over from: the exit zone, or the replaced target after a late pick. */
  private crisisFrom(seg: number): number {
    return this.lateHandover(seg)?.from ?? this.remergeZone(seg);
  }

  /** The zone each segment remerges on: the one the previous dive passed through. */
  /** Steer live frames by `it` (null: follow the lore's ROUTE). */
  setItinerary(it: Itinerary | null): void {
    this.itinerary = it;
  }

  /** Dive target of absolute world `w` (loopCount * segments + seg). */
  /** Zone segment `seg` lands in this frame: steered (current world, or the next one it dives to) or the lore's. */
  private worldZoneOfSeg(seg: number): number {
    const n = SEG_BEATS.length;
    const here = this.live.get(seg);
    if (here) return here.from;
    const prev = this.live.get((seg + n - 1) % n);
    if (prev) return prev.to;
    return this.remergeZone(seg);
  }

  private destOf(w: number): number {
    return this.itinerary ? this.itinerary.to(w) : ROUTE[((w % ROUTE.length) + ROUTE.length) % ROUTE.length];
  }

  private remergeZone(seg: number): number {
    const steered = this.live.get(seg);
    if (steered) return steered.from;
    const n = SEG_BEATS.length;
    return ROUTE[((seg + n - 1) % n) % ROUTE.length];
  }

  /**
   * Post-landing acquisition front in layout units around the remerged zone, or null once the whole
   * diagram is tracked (or with no landing, i.e. cold boot).
   */
  private acquireFront(
    seg: number,
    u: number,
    g: number,
    landed: boolean,
  ): {
    zone: number;
    r: number;
    formed: number;
    soft: number;
    gain: number;
    formedGain: number;
  } | null {
    const b = u * SEG_BEATS[seg];
    if (!landed || g > 0.0 || b >= ACQUIRE_BEATS + ACQUIRE_FORM_LAG_BEATS) return null;
    const zone = this.remergeZone(seg);
    const p0 = this.lay.pos[zone];
    let reach = 0;
    for (const p of this.lay.pos)
      reach = Math.max(reach, Math.hypot(p[0] - p0[0], p[1] - p0[1]));
    // Starts just around the remerged zone's capsule, ends beyond every zone + its sprout crown
    const r0 = this.lay.r * 1.3;
    const r1 = reach + this.lay.r * 3.0 + ACQUIRE_SOFT;
    return {
      zone,
      r: r0 + (r1 - r0) * ramp(b, ACQUIRE_START, ACQUIRE_BEATS),
      // Forms take shape behind the front: reticles follow this lagged radius
      formed: r0 + (r1 - r0) * ramp(b - ACQUIRE_FORM_LAG_BEATS, ACQUIRE_START, ACQUIRE_BEATS),
      soft: ACQUIRE_SOFT,
      // Temporal fade-in of tracking inside the front: even the nearest structures emerge gradually
      gain: trackRamp(b),
      formedGain: trackRamp(b - ACQUIRE_FORM_LAG_BEATS),
    };
  }

  private measureMassCentroid(t: number): Vec2 {
    const { seg, target, g, pre, u } = this.descent(t);
    const stage = this.stagePose(seg, g);
    const [cx, cy] = this.lay.centre;
    if (g > 0.0) {
      return stage.xf.pt(this.zoom.params(g, target).q);
    }
    // Crisis zones (exit zone, then the new target after the handover) carry the swarm's mass
    const exitZ = this.crisisFrom(seg);
    const x = this.crisisX(seg, u, true);
    const cw = (z: number) =>
      (z === exitZ ? 1.0 - x : 0.0) + (z === target ? x : 0.0);
    // Post-landing: only geometry inside the acquisition front carries priority (stage space)
    const front = this.acquireFront(seg, u, g, true);
    const fc = front ? stage.xf.pt(this.lay.pos[front.zone]) : null;
    const fk = front ? stage.xf.scale(this.lay.pos[front.zone]) : 1;
    const acq = (px: number, py: number) =>
      front && fc
        ? acquireMask(
            Math.hypot(px - fc[0], py - fc[1]),
            front.r * fk,
            front.soft * fk,
          )
        : 1.0;

    // Mirrors sceneRenderer's chamberDrain (1 - 0.88 * flareEnv) + prio^2 weighting in swarm_step.wgsl
    const drain = 1.0 - 0.88 * pre;
    let wSum = 10.0 * drain * drain * acq(cx, cy);
    let xSum = cx * wSum;
    let ySum = cy * wSum;
    if (fc) {
      // A light anchor on the remerged zone (where the mass lands); the rest follows the acquired mass
      wSum += 1.0;
      xSum += fc[0];
      ySum += fc[1];
    }

    // Crisis nodes + their flaring currents carry full un-drained priority
    const activeNodeW = (1.0 + 5.5 * pre) * (1.0 + 1.2 * pre);
    for (const z of [exitZ, target]) {
      const w = cw(z);
      if (w <= 0.0) continue;
      const [zx, zy] = stage.xf.pt(this.lay.pos[z]);
      const W = activeNodeW * w * acq(zx, zy);
      wSum += W;
      xSum += zx * W;
      ySum += zy * W;
    }

    const otherAlpha = 1.0 - 0.94 * pre;
    const targetAlpha = 1.0 + 1.65 * pre;
    const reachMult = 1.0 - 0.36 * pre;
    for (const sp of this.garden.sprouts(t)) {
      const w = pre > 0.01 ? cw(sp.zone) : 0.0;
      const a = Math.min(
        1.0,
        sp.alpha * (otherAlpha + (targetAlpha - otherAlpha) * w),
      );
      const wt = a * a * (0.65 + (2.4 - 0.65) * w);
      if (wt <= 0.002) continue;
      const zp = this.lay.pos[sp.zone];
      const pulled: Vec2 = [
        zp[0] + (sp.centre[0] - zp[0]) * reachMult,
        zp[1] + (sp.centre[1] - zp[1]) * reachMult,
      ];
      const pt: Vec2 = [
        sp.centre[0] + (pulled[0] - sp.centre[0]) * w,
        sp.centre[1] + (pulled[1] - sp.centre[1]) * w,
      ];
      const [wx, wy] = stage.xf.pt(pt);
      const wa = wt * acq(wx, wy);
      wSum += wa;
      xSum += wx * wa;
      ySum += wy * wa;
    }
    for (const z of [exitZ, target]) {
      const lvl = pre * cw(z);
      if (lvl <= 0.03) continue;
      for (const sp of this.garden.crisisSprouts(z, t, lvl)) {
        const a = Math.min(1.0, sp.alpha * targetAlpha);
        const wt = a * a * 2.8;
        if (wt <= 0.002) continue;
        const [wx, wy] = stage.xf.pt(sp.centre);
        const wa = wt * acq(wx, wy);
        wSum += wa;
        xSum += wx * wa;
        ySum += wy * wa;
      }
    }
    return [xSum / wSum, ySum / wSum];
  }

  /** Precomputes a periodic 2D Kalman trajectory over the full loop (machine-exact t=0 == t=1). */
  private buildKalmanTrack(): void {
    const N = 224; // 2 samples per beat
    const dt = LOOP_SECONDS / N;
    const [cx, cy] = this.lay.centre;
    const kf = new KalmanTracker2D(cx, cy, CAMERA_Q_ACC, CAMERA_R_MEAS); // same tracker as the live camera
    const raw: Vec2[] = new Array(N);
    for (let i = 0; i < N; i++) {
      raw[i] = this.measureMassCentroid(i / N);
    }
    // Mirror the live loop (main.ts): the tracker is moved onto the exit zone at landing (momentum kept),
    // then simply follows the mass.
    const landsAt = (i: number) =>
      this.descent(((i - 1 + N) % N) / N).g > 0.0 &&
      this.descent(i / N).g <= 0.0;
    const step = (i: number): Vec2 => {
      if (landsAt(i)) {
        // The landing flow carries the mass onto the exit zone (already at screen centre): move the
        // tracker there, keeping its momentum so the camera drifts on through the landing
        this.kalmanResets.add(i);
        const d = this.descent(i / N);
        const [rx, ry] = this.stagePose(d.seg, 0).xf.pt(
          this.lay.pos[this.remergeZone(d.seg)],
        );
        kf.moveTo(rx, ry);
      }
      // Mirror the live link: through a telemetry stall the tracker only predicts
      return telemetryLost(i / N, this.seed) ? kf.predict(dt) : kf.update(raw[i][0], raw[i][1], dt);
    };
    // 2 warm-up laps so steady-state velocity & position close seamlessly across t=0 / t=1
    for (let lap = 0; lap < 2; lap++) {
      for (let i = 0; i < N; i++) step(i);
    }
    const track: Vec2[] = new Array(N);
    for (let i = 0; i < N; i++) {
      track[i] = step(i);
    }
    this.kalmanTrack = track;
  }

  private sampleKalmanTrack(t: number): Vec2 {
    const N = this.kalmanTrack.length;
    if (N === 0) return [this.lay.centre[0], this.lay.centre[1]];
    const u = frac(t) * N;
    const i0 = Math.floor(u) % N;
    const i1 = (i0 + 1) % N;
    const f = u - Math.floor(u);
    // Catmull-Rom (C1): the camera keeps a continuous velocity between samples (no stop-go per sample)
    // One-sided at a tracker re-seed: never interpolate across the landing reset
    const p0 = this.kalmanResets.has(i0)
      ? this.kalmanTrack[i0]
      : this.kalmanTrack[(i0 - 1 + N) % N];
    const p1 = this.kalmanTrack[i0];
    const p2 = this.kalmanTrack[i1];
    const p3 = this.kalmanTrack[(i1 + 1) % N];
    const f2 = f * f;
    const f3 = f2 * f;
    const cr = (a: number, b: number, c: number, d: number) =>
      0.5 *
      (2 * b +
        (-a + c) * f +
        (2 * a - 5 * b + 4 * c - d) * f2 +
        (-a + 3 * b - 3 * c + d) * f3);
    return [cr(p0[0], p1[0], p2[0], p3[0]), cr(p0[1], p1[1], p2[1], p3[1])];
  }

  private descent(t: number): {
    seg: number;
    target: number;
    u: number;
    g: number;
    pre: number;
    lock: number;
    /** A straight exit's dive beat: no wormhole, the world holds still and dies (0..1 through the beat). */
    die: number;
  } {
    const wrapped = frac(t);
    let seg = SEG_HOLDS.length - 1;
    for (let i = 0; i < SEG_HOLDS.length; i++) {
      if (wrapped < SEG_BOUNDS[i + 1]) {
        seg = i;
        break;
      }
    }
    const start = SEG_BOUNDS[seg];
    const span = SEG_BOUNDS[seg + 1] - start;
    const rawU = (wrapped - start) / span;
    const segBeats = SEG_BEATS[seg];
    const hold = SEG_HOLDS[seg];
    // A straight exit does not dive: the world freezes at launch and dies over the dive beat
    const die = rawU > hold && this.straightExit(seg) ? (rawU - hold) / (1 - hold) : 0;
    const u = die > 0 ? hold : rawU;
    const g = die > 0 ? 0 : diveCurve(u, hold);
    const pre = precursorEnv(u, hold, g, segBeats);
    const lock = lockEnv(u, hold, g, segBeats);
    return { seg, target: this.live.get(seg)?.to ?? ROUTE[seg % ROUTE.length], u, g, pre, lock, die };
  }

  private stageFitScale(theta: number): number {
    if (Math.abs(theta) < 1e-6) return 1.0;
    const [cx, cy] = this.lay.centre;
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    let maxDx = 0;
    let maxDy = 0;
    const pad = this.lay.r * 1.15;
    for (const [x, y] of this.lay.pos) {
      const rx = c * (x - cx) - s * (y - cy);
      const ry = s * (x - cx) + c * (y - cy);
      maxDx = Math.max(maxDx, Math.abs(rx) + pad);
      maxDy = Math.max(maxDy, Math.abs(ry) + pad);
    }
    const mx = this.lay.portrait
      ? Math.min(0.06, this.lay.aspect * 0.06)
      : 0.06;
    const my = 0.06;
    return Math.min(
      1.0,
      (this.lay.aspect * 0.5 - mx) / Math.max(1e-6, maxDx),
      (0.5 - my) / Math.max(1e-6, maxDy),
    );
  }

  private stageTransform(theta: number, scale: number): Xf {
    if (Math.abs(theta) < 1e-9 && Math.abs(scale - 1.0) < 1e-9) {
      return Xf.affine(1, 0, 0, 1, 0, 0);
    }
    const [cx, cy] = this.lay.centre;
    const c = Math.cos(theta) * scale;
    const s = Math.sin(theta) * scale;
    return Xf.affine(
      c,
      -s,
      s,
      c,
      cx - (c * cx - s * cy),
      cy - (s * cx + c * cy),
    );
  }

  private stagePose(
    seg: number,
    g: number,
  ): { theta: number; scale: number; xf: Xf } {
    const theta0 = this.stageOf(seg);
    const theta1 = this.stageOf(seg + 1);
    const s0 = this.stageFitScale(theta0);
    if (g <= 0.0) {
      return { theta: theta0, scale: s0, xf: this.stageTransform(theta0, s0) };
    }
    const s1 = this.stageFitScale(theta1);
    if (g >= 1.0) {
      return { theta: theta1, scale: s1, xf: this.stageTransform(theta1, s1) };
    }
    const u = diveAngleProgress(g);
    const theta = theta0 + (theta1 - theta0) * u;
    const scale = s0 + (s1 - s0) * ramp(g, 0.15, 0.9);
    return { theta, scale, xf: this.stageTransform(theta, scale) };
  }

  /**
   * The roll the servo squares the camera to: none. Each world's stage cant (its zone's) is its
   * horizontal, so the servo only takes out the spin the dive put in (mod 2 pi, see servoTarget).
   */
  alignTarget(): number {
    return 0;
  }

  /** Stage cant of segment `seg`: its world's zone's (steered live, the lore's otherwise). */
  private stageOf(seg: number): number {
    const n = SEG_BEATS.length;
    return ZONE_STAGE_ANGLES[this.worldZoneOfSeg(((seg % n) + n) % n)];
  }

  /** Whether segment `seg`'s exit is straight: no dive, no spin; the world dies and the next bangs. */
  private straightExit(seg: number): boolean {
    const n = SEG_BEATS.length;
    return envOf(this.worldZoneOfSeg(((seg % n) + n) % n)).straight === true;
  }

  /** Net view rotation across segment `seg`'s dive: stage cant change less the Droste child's cant. */
  protected twistOf(seg: number, target = this.remergeZone((seg + 1) % SEG_BEATS.length)): number {
    return this.stageOf(seg + 1) - this.stageOf(seg) - this.zoom.zoneAngle(target);
  }

  /**
   * Precomputes the camera roll as one physical system per frame: the dive pumps angular momentum in
   * (ROLL_DIVE_TORQUE, in the dive's twist direction), the roll coasts through the landing with light
   * friction, and late in each segment (ROLL_SERVO_FRAC) a damped spring servos it to the world's
   * square-up target, releasing again before the next dive. Warm-up laps make it exactly periodic.
   */
  private buildAlignTrack(): void {
    const N = Math.round(LOOP_SECONDS * 30);
    const dtB = LOOP_BEATS / N;
    const twistSign = (seg: number) => {
      const tw =
        this.stageOf(seg + 1) -
        this.stageOf(seg) -
        this.zoom.zoneAngle(ROUTE[seg % ROUTE.length]);
      return tw >= 0 ? 1 : -1;
    };
    const cServo = 2 * ROLL_SERVO_ZETA * ROLL_SERVO_OMEGA;
    let a = this.alignTarget();
    let v = 0;
    const out: number[] = new Array(N);
    const servoOut: number[] = new Array(N);
    const vel: number[] = new Array(N);
    const step = (i: number, a: number, v: number, calm: number | null): { a: number; v: number; servo: number } => {
      const d = this.descent(i / N);
      const segBeats = SEG_BEATS[d.seg];
      const b = d.u * segBeats;
      const launchB = SEG_HOLDS[d.seg] * segBeats;
      const s0 = ROLL_SERVO_FRAC * segBeats;
      // Servo engages late, then releases over the last 1.5 beats so the dive spins freely
      const servo =
        d.g > 0.0
          ? 0.0
          : ramp(b, s0, s0 + 2.0) * (1.0 - ramp(b, launchB - 1.5, launchB));
      const k = ROLL_SERVO_OMEGA * ROLL_SERVO_OMEGA * servo;
      const c = ROLL_FRICTION + (cServo - ROLL_FRICTION) * servo;
      // No kick on the dive into the first segment: the loop (like a cold boot) starts with the roll at rest;
      // none either on a straight exit (the calm variant of that segment's dive)
      const intoFirst = (d.seg + 1) % SEG_BEATS.length === 0;
      const tau =
        d.g > 0.0 && !intoFirst && d.seg !== calm
          ? ROLL_DIVE_TORQUE *
            twistSign(d.seg) *
            Math.sin(Math.PI * Math.min(1.0, (b - launchB) / DIVE_BEATS))
          : 0.0;
      const acc = k * (servoTarget(a, this.alignTarget()) - a) - c * v + tau;
      const v1 = v + acc * dtB;
      return { a: a + v1 * dtB, v: v1, servo };
    };
    for (let lap = 0; lap < 4; lap++) {
      for (let i = 0; i < N; i++) {
        const r = step(i, a, v, null);
        a = r.a;
        v = r.v;
        if (lap === 3) {
          out[i] = a;
          vel[i] = v;
          servoOut[i] = r.servo;
        }
      }
    }
    // Calm variants: segment s's dive pumps no spin. Each runs from that dive's launch to the next
    // segment's launch, by which time the servo has squared both rolls up (mod 2 pi) again.
    const launchIdx = SEG_BEATS.map((_, s) => {
      for (let i = 0; i < N; i++) {
        const d = this.descent(i / N);
        if (d.seg === s && d.g > 0.0) return i;
      }
      return 0;
    });
    this.calmAlign = SEG_BEATS.map((_, s) => {
      const from = launchIdx[s];
      const to = launchIdx[(s + 1) % SEG_BEATS.length];
      const len = (to - from + N) % N || N;
      const track = new Map<number, number>();
      let ca = out[(from - 1 + N) % N];
      let cv = vel[(from - 1 + N) % N];
      for (let j = 0; j < len; j++) {
        const i = (from + j) % N;
        const r = step(i, ca, cv, s);
        ca = r.a;
        cv = r.v;
        track.set(i, ca);
      }
      return track;
    });
    this.alignTrack = out;
    this.servoTrack = servoOut;
  }

  /** Physical camera roll: dive spin, free coast, late square-up servo (sampled from the periodic track). */
  cameraAlign(t: number): number {
    const N = this.alignTrack.length;
    if (N === 0) return 0;
    const u = frac(t) * N;
    const i0 = Math.floor(u) % N;
    const f = u - Math.floor(u);
    // The roll may wind whole turns over the loop: unwrap across the seam so it never jumps by 2 pi
    // A straight exit's dive (and the coast after it) rides that segment's calm roll
    const calm = this.calmAlign.find((tr, s) => tr.has(i0) && this.straightExit(s));
    const at = (i: number) => calm?.get(i) ?? this.alignTrack[i];
    const a0 = at(i0);
    const a1 = a0 + wrapPi(at((i0 + 1) % N) - a0);
    return a0 + (a1 - a0) * f;
  }

  /** Roll servo state at t: the physical roll, its square-up goal, and how engaged the servo is. */
  rollState(t: number): RollState {
    const angle = this.cameraAlign(t);
    const N = this.servoTrack.length;
    let servo = 0;
    if (N > 0) {
      const u = frac(t) * N;
      const i0 = Math.floor(u) % N;
      const f = u - Math.floor(u);
      servo = this.servoTrack[i0] + (this.servoTrack[(i0 + 1) % N] - this.servoTrack[i0]) * f;
    }
    return { angle, target: servoTarget(angle, this.alignTarget()), servo };
  }

  cameraAngle(t: number): number {
    const align = this.cameraAlign(t);
    if (t <= 0.0 || t >= 1.0) return align;
    // Slow whole-cycle camera twist even at rest (zero at t=0/t=1 loop seam, zero judder)
    const restTwist = 0.085 * osc(t, 2) + 0.035 * osc(t, 3);
    // The dive's spin is physical (pumped into the roll track), so it carries on past the landing
    return align + restTwist;
  }

  private camera(
    t: number,
    frameIdx: number,
    seg: number,
    u: number,
    pre: number,
    lock: number,
    target: number,
    g: number,
    stageXf: Xf,
    allowBounce: boolean,
    trackedCentroid?: Vec2,
  ): { cam: Xf; sceneZoom: number; zoomPivot: Vec2 } {
    const [cx, cy] = this.lay.centre;
    const plunge = g > 0.0 && g < 1.0 ? Math.sin(Math.PI * g) : 0.0;
    const judder = plunge * plunge;
    // Microscopic-scale mechanical stage judder during high-velocity portal plunge (zero at holds/seams)
    const jx =
      judder > 0
        ? (hnoise(this.seed, frameIdx, 941) - 0.5) * 2 * 0.016 * judder
        : 0;
    const jy =
      judder > 0
        ? (hnoise(this.seed, frameIdx, 942) - 0.5) * 2 * 0.016 * judder
        : 0;
    const jRot =
      judder > 0
        ? (hnoise(this.seed, frameIdx, 943) - 0.5) * 2 * 0.022 * judder
        : 0;
    const jSc =
      judder > 0
        ? (hnoise(this.seed, frameIdx, 944) - 0.5) * 2 * 0.028 * judder
        : 0;

    // Exact C1 stiff damped spring catch on Bar 1 Beat 1 driven by incoming log-scale & angular velocity
    const beatsSinceLand = u * SEG_BEATS[seg];
    const bounce =
      allowBounce && g <= 0.0 ? landingBounce(beatsSinceLand) : 0.0;
    const nStage = SEG_BEATS.length;
    const prevSeg = (seg + nStage - 1) % nStage;
    const prevTarget = this.remergeZone(seg); // the zone the previous dive passed through
    // Twist kicks at the landing and the coil, signed by the dive's twist; none on a straight exit
    const prevSign = this.straightExit(prevSeg) ? 0 : this.twistOf(prevSeg, prevTarget) >= 0 ? 1 : -1;
    const nextSign = this.straightExit(seg) ? 0 : this.twistOf(seg, target) >= 0 ? 1 : -1;

    // Accelerating Bar 8 pull-in crescendo (3.5 -> 0 beats before launch): draws camera into the
    // collapsing singularity and holds full zoom through the throat pinch before handing off to Zoom.child.
    const beatsBeforeLaunch = (SEG_HOLDS[seg] - u) * SEG_BEATS[seg];
    // A straight exit's coil runs on through its death beat and eases to a stop at the cut
    const die = this.descent(t).die; // a straight exit's death beat (0 otherwise)
    const coilX = Math.min(1.0, Math.max(0.0, (3.5 - beatsBeforeLaunch + die * DIVE_BEATS) / (3.5 + DIVE_BEATS)));
    const camCoil =
      g > 0.0
        ? 1.0 - ramp(g, 0.45, 0.98)
        : this.straightExit(seg)
          ? coilX * coilX * (3 - 2 * coilX)
          : Math.pow(
              Math.min(1.0, Math.max(0.0, (3.5 - beatsBeforeLaunch) / 3.5)),
              2.0,
            );

    const rot =
      this.cameraAngle(t) +
      0.78 * prevSign * bounce +
      0.13 * nextSign * camCoil * (1 - g) +
      jRot;
    // Slow whole-cycle zoom breathe in rest + crisis pull-in, applied PRE-SWARM to chamber geometry
    // so particles keep constant screen-space pixel size and never grow larger as we zoom in!
    const restZoom = 1.025 + 0.045 * osc(t, 2) + 0.018 * osc(t, 3);

    // Pure 1:1 Kalman tracking of the intensity-weighted particle center of mass across Bars 1-7;
    // during Bar 8 lock-in (camCoil -> 1) and the 1-beat singularity plunge (g > 0), tightens
    // smoothly onto the singularity barrel so the camera punches dead-center through the core.
    // On the landing frame the tracker is re-seeded on the exit zone (where the landing flow carries the
    // mass); use that seed now so the frame agrees with the next ones.
    const landingFrame =
      allowBounce &&
      g <= 0.0 &&
      beatsSinceLand < LOOP_BEATS / (LOOP_SECONDS * 30);
    const kfPt: Vec2 = landingFrame
      ? stageXf.pt(this.lay.pos[prevTarget])
      : (trackedCentroid ?? this.sampleKalmanTrack(t));
    let panOffX = 0;
    let panOffY = 0;
    let focusPull = 0;
    if (g > 0.0) {
      const qWorld = stageXf.pt(this.zoom.params(g, target).q);
      // Seamless C0 handoff from Bar 8 lock-in (0.65 at g=0) to exact singularity center by g=0.15
      const portalHand = 0.65 + 0.35 * ramp(g, 0.0, 0.15);
      const px = kfPt[0] + (qWorld[0] - kfPt[0]) * portalHand;
      const py = kfPt[1] + (qWorld[1] - kfPt[1]) * portalHand;
      panOffX = px - cx;
      panOffY = py - cy;
      focusPull = 1.0 - ramp(g, 0.45, 0.96);
    } else {
      // Smoothly engage Kalman tracking after the stiff landing spring rings (exact 0 at b=0 -> seamless seam)
      const landTrackBlend = ramp(beatsSinceLand, 0.35, 1.8);
      const tgtWorld = stageXf.pt(this.lay.pos[target]);
      const aimBlend = 0.65 * camCoil * camCoil;
      const px = kfPt[0] + (tgtWorld[0] - kfPt[0]) * aimBlend;
      const py = kfPt[1] + (tgtWorld[1] - kfPt[1]) * aimBlend;
      // After a real landing the camera is the swarm tracker, full stop (it was re-seeded on the exit zone,
      // which is also the bloom-out pivot); cold boot eases tracking in from the centre.
      const track = allowBounce ? 1.0 : landTrackBlend;
      panOffX = (px - cx) * track;
      panOffY = (py - cy) * track;
      // Idle wander: a slow seamless drift so the frame never rests even when the swarm's mass is still.
      // Fades in after landing and out through the Bar 8 coil (no fight with the dive's forced pan).
      const wanderEnv =
        (allowBounce ? ramp(beatsSinceLand, 0.0, 2.0) : landTrackBlend) *
        (1.0 - camCoil);
      panOffX +=
        CAMERA_WANDER *
        wanderEnv *
        (0.65 * osc(t, 3, 0.11) + 0.35 * osc(t, 7, 0.37));
      panOffY +=
        CAMERA_WANDER *
        wanderEnv *
        (0.65 * osc(t, 4, 0.29) + 0.35 * osc(t, 5, 0.71));
      // Focus-pull zoom only engages once emergence is done
      const focusGate = allowBounce
        ? ramp(
            beatsSinceLand,
            ACQUIRE_BEATS,
            ACQUIRE_BEATS + CAMERA_FOCUS_BEATS,
          )
        : landTrackBlend;
      focusPull = Math.min(
        1.0,
        (Math.hypot(px - cx, py - cy) * focusGate) / 0.28 + 0.25 * pre,
      );
      // Through a straight exit's death beat the focus pull eases onto its maximum with the coil
      const dieEase = die * die * (3 - 2 * die);
      focusPull += (1.0 - focusPull) * dieEase;
    }

    const size0 =
      this.zoom.k *
      this.zoom.lamRest *
      Math.tanh(this.zoom.R / this.zoom.lamRest);
    const logZoomSpan = Math.log(this.zoom.R / size0);
    // No black quench hides the catch any more: keep the visible kick gentle
    const springScale = Math.exp(
      logZoomSpan * DIVE_IMPACT_VEL * LANDING_KICK * bounce,
    );
    // Post-landing unfurl: the fresh diagram opens out of the singularity on the remerged zone (the zoom
    // pivot), in view, at a smooth log-zoom rate; the swarm is carried with it (see "carry" flow).
    const expand =
      allowBounce && g <= 0.0 && beatsSinceLand < EXPAND_BEATS
        ? Math.exp(
            Math.log(EXPAND_FROM + (BANG_EXPAND_FROM - EXPAND_FROM) * this.bangOf(seg)) *
              (1.0 - ramp(beatsSinceLand, EXPAND_START, EXPAND_BEATS)),
          )
        : 1.0;
    // Chamber-space scene zoom: constant particle size on screen, higher real grid detail on zoom-in!
    const sceneZoom =
      expand *
      this.closeAt(t) *
      (restZoom +
        0.24 * focusPull +
        0.78 * camCoil +
        0.06 * lock * lock * (1 - g));
    // Post-swarm camera scale stays strictly 1.0 during rest & zoom-in (only brief spring catch & dive judder)
    const sc = (1.0 + jSc) * springScale;

    // Physical chamber-wall guard only (rarely fires inside the 2.0x overscan, even under roll;
    // guarantees zero black borders on any aspect ratio or extreme shock).
    const halfViewW =
      (0.5 * this.lay.aspect * Math.abs(Math.cos(rot)) +
        0.5 * Math.abs(Math.sin(rot))) /
      sc;
    const halfViewH =
      (0.5 * this.lay.aspect * Math.abs(Math.sin(rot)) +
        0.5 * Math.abs(Math.cos(rot))) /
      sc;
    const maxPanX = Math.max(
      0,
      0.5 * CHAMBER_OVERSCAN * this.lay.aspect - halfViewW - 0.005,
    );
    const maxPanY = Math.max(0, 0.5 * CHAMBER_OVERSCAN - halfViewH - 0.005);
    panOffX = Math.max(-maxPanX, Math.min(maxPanX, panOffX));
    panOffY = Math.max(-maxPanY, Math.min(maxPanY, panOffY));

    const cr = Math.cos(rot) * sc;
    const sr = Math.sin(rot) * sc;
    // Cancel focus's rotated+scaled screen offset so chamber center tracks focus 1:1
    const dx = -(cr * panOffX - sr * panOffY) + jx;
    const dy = -(sr * panOffX + cr * panOffY) + jy;
    const tx = cx + dx - (cr * cx - sr * cy);
    const ty = cy + dy - (sr * cx + cr * cy);
    return {
      cam: Xf.affine(cr, -sr, sr, cr, tx, ty),
      sceneZoom,
      zoomPivot: [cx + panOffX, cy + panOffY],
    };
  }

  /** How much segment `seg`'s landing is a big bang: the snow of the world it lands out of. */
  protected bangOf(seg: number): number {
    const n = SEG_BEATS.length;
    return envOf(this.worldZoneOfSeg((seg + n - 1) % n)).regime.snow;
  }

  /** The world's camera closeness (regime.close) at phase t, steered zones included. */
  protected closeAt(t: number): number {
    return regimeAt(t, (s) => this.worldZoneOfSeg(s)).close;
  }

  /** Chamber-space geometry transform (stage + pre-swarm scene zoom) at phase t, as buildFrame forms it. */
  private zoomStageAt(
    t: number,
    frameIdx: number,
    trackedCentroid?: Vec2,
  ): { xf: Xf; sceneZoom: number } {
    const d = this.descent(t);
    const stage = this.stagePose(d.seg, d.g);
    const { sceneZoom, zoomPivot } = this.camera(
      t,
      frameIdx,
      d.seg,
      d.u,
      d.pre,
      d.lock,
      d.target,
      d.g,
      stage.xf,
      true,
      trackedCentroid,
    );
    const xf =
      Math.abs(sceneZoom - 1.0) > 1e-6
        ? stage.xf.then(
            Xf.affine(
              sceneZoom,
              0,
              0,
              sceneZoom,
              zoomPivot[0] * (1 - sceneZoom),
              zoomPivot[1] * (1 - sceneZoom),
            ),
          )
        : stage.xf;
    return { xf, sceneZoom };
  }

  /** Chamber-space dive singularity at phase t (the target node during holds). */
  private diveCentre(
    t: number,
    frameIdx: number,
    trackedCentroid?: Vec2,
  ): Vec2 {
    const d = this.descent(t);
    const q =
      d.g > 0.0 ? this.zoom.params(d.g, d.target).q : this.lay.pos[d.target];
    return this.zoomStageAt(t, frameIdx, trackedCentroid).xf.pt(q);
  }

  buildFrame(
    tInput: number,
    frameIdx: number,
    aspect: number,
    loopCount = 0,
    coldBoot = false,
    relockSec?: number,
    relockNonce = 0,
    trackedCentroid?: Vec2,
  ): SceneFrame {
    this.live.clear(); // table rebuilds (ensureAspect) always follow the lore
    this.ensureAspect(aspect);
    const t = frac(tInput);
    if (this.itinerary && loopCount >= 0) {
      const nSeg = SEG_HOLDS.length;
      const seg0 = this.descent(t).seg;
      const w = loopCount * nSeg + seg0;
      const it = this.itinerary;
      this.live.set(seg0, { from: it.from(w), to: it.to(w), hand: it.handover(w) });
      this.live.set((seg0 + nSeg - 1) % nSeg, { from: it.from(w - 1), to: it.to(w - 1) });
    }
    const regime = regimeAt(t, (s) => this.worldZoneOfSeg(s)); // the steered zones live
    const elapsedSec = t * LOOP_SECONDS;
    const inColdBoot = coldBoot && loopCount === 0 && elapsedSec < BOOT_SECONDS - 1e-9;
    const inRelock = relockSec !== undefined && relockSec < SHOCK_SECONDS;
    const inBoot = inColdBoot || inRelock;
    const bootG = inRelock
      ? shockGain(
          relockSec,
          this.seed + relockNonce * 131,
          false,
          this.whiteFlash,
        )
      : inColdBoot
        ? bootGain(elapsedSec, this.seed, false, this.whiteFlash)
        : 1.0;
    const textGate =
      inRelock && relockSec < 0.42
        ? 0.0
        : inColdBoot && elapsedSec < 1 / FPS
          ? 0.0
          : inBoot
            ? ramp(bootG, 0.5, 0.85)
            : 1.0;
    const sproutBoot =
      coldBoot && loopCount === 0
        ? ramp(elapsedSec, BOOT_SECONDS + 0.8, BOOT_SECONDS + 2.4)
        : 1.0;
    // Phase particles in progressively across the cold-boot ramp (0 -> BOOT_SECONDS)
    const bootReveal =
      coldBoot && loopCount === 0 ? ramp(elapsedSec, 0, BOOT_SECONDS) : 1.0;

    const { seg, target, u, g, pre, lock, die } = this.descent(t);
    const worldZone = this.worldZoneOfSeg(seg);
    const blind = envOf(worldZone).blind ?? [];
    const blindAll = blind.includes("analysis");
    const domKey = syzygyKey(this.schedule.dominant);
    const domIdx = SYZYGIES.findIndex((s) => syzygyKey(s) === domKey);
    const phaseK = Math.floor(t * CROSSING_PHASES) % CROSSING_PHASES;
    const crossing = this.schedule.crossings[phaseK];
    const crossingEnv = phaseWindow(t, phaseK);
    const crossingLocal = phaseLocal(t, phaseK);
    const rawProg = Math.min(1, Math.max(0, (crossingLocal - 0.1) / 0.6));
    const crossingProg = rawProg * rawProg * (3 - 2 * rawProg);
    const stage = this.stagePose(seg, g);
    const allowBounce = !(coldBoot && loopCount === 0 && seg === 0);
    // A landing out of a snow world is a big bang (weighted by that world's snow)
    const bang = allowBounce && g <= 0.0 ? this.bangOf(seg) : 0.0;
    const insight = this.insightStages[seg] ?? 2;
    // Independent camera transform: post-swarm cam keeps scale = 1.0 (constant particle size!),
    // while sceneZoom magnifies the chamber-space geometry around zoomPivot (higher real resolution on zoom-in!).
    const { cam, sceneZoom, zoomPivot } = this.camera(
      t,
      frameIdx,
      seg,
      u,
      pre,
      lock,
      target,
      g,
      stage.xf,
      allowBounce,
      trackedCentroid,
    );
    const zoomStageXf =
      Math.abs(sceneZoom - 1.0) > 1e-6
        ? stage.xf.then(
            Xf.affine(
              sceneZoom,
              0,
              0,
              sceneZoom,
              zoomPivot[0] * (1 - sceneZoom),
              zoomPivot[1] * (1 - sceneZoom),
            ),
          )
        : stage.xf;
    const cameraOp = cam.ops[0] as AffineOp;
    const cameraInv = invertAffine(cameraOp);

    // Two-phase singularity transit during the 1-beat dive (Bar 8 Beat 4):
    // Phase A (g <= DIVE_PHASE_SPLIT, ~first 40% of the beat): short violent inward pinch (zoomRatio 0.76..0.84).
    // Phase B (g > DIVE_PHASE_SPLIT): camera punches THROUGH the singularity (zoomRatio 1.08..1.38) whipping outer
    // singularity streaks radially past the lens while keeping the dense inner core well inside the frame.
    let wormhole: WormholeFlow | null = null;
    let kalmanReset: Vec2 | null = null;
    const oneFrameBeats = LOOP_BEATS / (LOOP_SECONDS * 30);
    const front = this.acquireFront(seg, u, g, allowBounce);
    const remergeChamber = zoomStageXf.pt(this.lay.pos[this.remergeZone(seg)]);
    if (allowBounce && g <= 0.0 && u * SEG_BEATS[seg] < oneFrameBeats) {
      // Landing frame: carry the particle mass from the singularity onto the remerged zone
      const tPrevL = frac(t - 1 / (LOOP_SECONDS * 30));
      const [px0, py0] = this.diveCentre(tPrevL, frameIdx - 1, trackedCentroid);
      wormhole = {
        kind: "carry",
        x: remergeChamber[0],
        y: remergeChamber[1],
        prevX: px0,
        prevY: py0,
        zoomRatio: 1,
        rotDelta: 0,
      };
      kalmanReset = remergeChamber;
    } else if (allowBounce && g <= 0.0 && u * SEG_BEATS[seg] <= EXPAND_BEATS) {
      // Unfurl: carry the swarm rigidly with the opening diagram (exact frame-to-frame map, uniform
      // scale about the remerged zone), so the mass unfurls with it instead of flying out to find it.
      const tPrevU = frac(t - 1 / (LOOP_SECONDS * 30));
      const prevZ = this.zoomStageAt(tPrevU, frameIdx - 1, trackedCentroid);
      const [wx0, wy0] = prevZ.xf.pt(this.lay.pos[this.remergeZone(seg)]);
      wormhole = {
        kind: "carry",
        x: remergeChamber[0],
        y: remergeChamber[1],
        prevX: wx0,
        prevY: wy0,
        zoomRatio: sceneZoom / prevZ.sceneZoom,
        rotDelta: 0,
      };
    }
    const acquireScale = front
      ? zoomStageXf.scale(this.lay.pos[front.zone])
      : 1;
    const acquire = front
      ? {
          x: remergeChamber[0],
          y: remergeChamber[1],
          r: front.r * acquireScale,
          formed: front.formed * acquireScale,
          soft: front.soft * acquireScale,
          gain: front.gain,
          formedGain: front.formedGain,
        }
      : null;
    if (g > 0.0 && g < 1.0) {
      const dtStep = 1 / (LOOP_SECONDS * 30);
      const tPrev = frac(t - dtStep);
      const dPrev = this.descent(tPrev);
      if (dPrev.seg === seg) {
        const prevStage = this.stagePose(seg, dPrev.g);
        const pCur = this.zoom.params(g, target);
        const qWorld = zoomStageXf.pt(pCur.q);
        // The singularity sweeps tens of cells/frame through chamber space as the pan unwinds;
        // carrying prev -> current keeps the dense mass riding it (incl. the first dive frame).
        const qPrev = this.diveCentre(tPrev, frameIdx - 1, trackedCentroid);
        const zoomRatio =
          g <= DIVE_PHASE_SPLIT
            ? 0.9 + 0.05 * (g / DIVE_PHASE_SPLIT)
            : 1.08 +
              0.3 * Math.pow((g - DIVE_PHASE_SPLIT) / (1.0 - DIVE_PHASE_SPLIT), 1.3);
        const rotDelta =
          stage.theta +
          this.zoom.childAngle(g, target) -
          (prevStage.theta + this.zoom.childAngle(dPrev.g, target));
        wormhole = {
          kind: "dive",
          x: qWorld[0],
          y: qWorld[1],
          prevX: qPrev[0],
          prevY: qPrev[1],
          zoomRatio,
          rotDelta,
        };
      }
    }

    const dust: DustDot[] = this.dustSpecs.map((d) => ({
      x: d.x + 0.02 * Math.sin(2 * Math.PI * (d.cyc * t + d.off)),
      y: d.y + 0.015 * Math.cos(2 * Math.PI * (d.cyc * t + d.off)),
      alpha: d.alpha * (0.5 + 0.5 * wave(t, d.cyc + 2, d.off)),
    }));

    const sprouts = this.garden.sprouts(t);
    const budsMap = new Map<Sprout, Sprout[]>();
    for (const sp of sprouts) {
      budsMap.set(
        sp,
        sp.radius > 0.018 ? this.garden.buds(sp, this.stamp.pos, t) : [],
      );
    }

    const wholes: WholeDraw[] = [];
    const sproutDraws: SproutDraw[] = [];
    const zoneAnchors: ZoneAnchor[] = [];
    const sproutAnchors: SproutAnchor[] = [];
    const graphEdges: GraphEdgeOverlay[] = [];
    const texts: TextOp[] = [];
    let rite: SceneFrame["rite"] = null;
    // Early-onset monotonic peripheral tracking loss & inward suction into the active capsule:
    // 0 in Bar 1 -> already active on the furthest periphery in Bar 3 -> strong across Bars 5-7 -> 1.0 in Bar 8.
    const beatsToLaunch = (SEG_HOLDS[seg] - u) * SEG_BEATS[seg];
    const bar8Coil =
      g > 0.0
        ? 1.0
        : Math.pow(
            Math.min(1.0, Math.max(0.0, (3.5 - beatsToLaunch) / 3.5)),
            2.0,
          );
    // The regime softens the Bars 2-7 peel; the Bar 8 coil always restores full suction into the dive.
    const peelStrength =
      (regime.pull + (1 - regime.pull) * bar8Coil) *
      Math.min(1.0, Math.pow(pre, 0.72) * 0.78 + bar8Coil * 0.22);
    let targetPull: TargetPull | null = null;
    if (g <= 0.0 && peelStrength > 0.02) {
      // Suction centres on the crisis zone, gliding from the exit zone to the new target at the handover
      const xh = this.crisisX(seg, u, allowBounce);
      const [ax, ay] = zoomStageXf.pt(this.lay.pos[this.crisisFrom(seg)]);
      const [bx, by] = zoomStageXf.pt(this.lay.pos[target]);
      targetPull = {
        x: ax + (bx - ax) * xh,
        y: ay + (by - ay) * xh,
        strength: peelStrength,
      };
    } else if (g > 0.0 && g <= DIVE_PHASE_SPLIT) {
      // Keep the gravitational pinch locked at full strength through Phase A of the dive
      const [px, py] = zoomStageXf.pt(this.zoom.params(g, target).q);
      targetPull = { x: px, y: py, strength: 1.0 };
    }
    let copies = 0;

    const pushText = (
      text: string,
      x: number,
      y: number,
      size: number,
      alpha: number,
      anchor: TextAnchor = "left",
      halo = false,
      role?: TextRole,
    ): boolean => {
      const finalAlpha = alpha * textGate;
      if (finalAlpha <= 0.01 || size < 0.003) return false;
      let finalSize = TEXT_MEDIUM;
      if (role !== undefined) {
        if (size < (TEXT_MIN[role] ?? 0)) return false;
        finalSize = TEXT_SIZE[role];
      }
      texts.push({
        text,
        x,
        y,
        size: finalSize,
        alpha: finalAlpha,
        anchor,
        halo,
        role,
      });
      return true;
    };
    // Instrument HUD (beat counter, zone path): every frame, full strength, never gated with the analysis
    const pushHud = (text: string, x: number, y: number, anchor: TextAnchor, role: TextRole) => {
      texts.push({ text, x, y, size: TEXT_SIZE[role], alpha: 1, anchor, halo: true, role });
    };
    // A demon's epithet, one line under its label (labels keep a fixed screen size)
    const pushEpithet = (epithet: string, x: number, y: number, alpha: number, anchor: TextAnchor) => {
      pushText(segment(epithet), x, y + TEXT_SIZE.epithet * 1.5, TEXT_SIZE.epithet, alpha, anchor, true, "epithet");
    };

    // Crisis weights: the exit zone (or, after a late pick, the replaced target) hosts the crisis
    // until the handover crossfade, then the new target
    const exitZone = this.crisisFrom(seg);
    const crisisXh = g > 0.0 ? 1.0 : this.crisisX(seg, u, allowBounce);
    const crisisW = (z: number) =>
      (z === exitZone ? 1.0 - crisisXh : 0.0) + (z === target ? crisisXh : 0.0);
    const crisisZone = crisisXh < 0.5 ? exitZone : target;
    // The active zone (none during startup) follows the crisis as the overlay sees it: it moves to the new
    // target only once the crisis there has become visible (its level pre * x reaches ACTIVE_FOLLOW_LEVEL).
    // The dive target while diving; the target throughout without a landing (cold boot).
    const activeZone: number | null = inBoot
      ? null
      : g > 0.0 || !allowBounce || pre * crisisXh >= ACTIVE_FOLLOW_LEVEL
        ? target
        : exitZone;
    const flareCurIdx = SYZYGIES.findIndex((s) => current(s) === crisisZone);

    // During a dive the outer dive-target box carries the active reticle until it outgrows the screen
    // or the inset (same zone, next world) becomes legible: the usual zero-gap handoff.
    let outerDiveR: number | null = null;
    const emitWhole = (
      T: Xf,
      alpha: number,
      suppress: number | null,
      depth: number,
      crisisOn = false,
      currentFade = 0.0,
    ) => {
      const TScreen = T.then(cam);
      const sigma = TScreen.scale(this.lay.centre);
      if (sigma * this.zoom.R < 0.004 || alpha <= 0.01 || depth > 3) return;
      const detail = ramp(sigma, 0.3, 0.65);

      const wholeIndex = wholes.length;
      const dialSpins: number[] = new Array(10).fill(0);
      const zoneLums: number[] = new Array(10).fill(0);
      const zoneScreenR: number[] = new Array(10).fill(0);
      const flareEnv = crisisOn ? pre : 0.0;
      const cw = (z: number) => (crisisOn ? crisisW(z) : 0.0);

      for (const z of ZONES) {
        const p = this.lay.pos[z];
        const [a_, b_] = syzygy(z);
        const rs = this.zoom.lensR * TScreen.scale(p);
        zoneScreenR[z] = rs;
        const breathe = wave(t, 9, a_ / 10 + (z === b_ ? 0.5 : 0.0));
        const touched =
          z === crossing.pair[0] || z === crossing.pair[1] ? crossingEnv : 0.0;
        const inDom =
          z === this.schedule.dominant[0] || z === this.schedule.dominant[1];
        const flare = flareEnv * cw(z);
        const kickPulse = Math.pow(1.0 - ((t * LOOP_BEATS) % 1), 5);
        zoneLums[z] =
          0.55 +
          0.25 * breathe +
          0.3 * touched +
          (inDom ? 0.15 : 0.0) +
          0.16 * kickPulse +
          1.75 * flare;
        if (rs > 0.012) {
          dialSpins[z] =
            T.angle(p) +
            2 * Math.PI * (0.04 * osc(t, 1, z / 10) + 0.01 * osc(t, 9, z / 7)) +
            4.2 * flare;
        }
      }

      // WholeDraw.ops stays in camera-free chamber space; cameraOp projects it post-swarm
      wholes.push({
        ops: T.ops,
        alpha,
        sigma,
        detail,
        suppress,
        dominantIdx: domIdx,
        crossingIdx: phaseK,
        crossingEnv,
        crossingProg,
        crossingSyzygetic: crossing.syzygetic,
        crossingPair: crossing.pair,
        flareCurrentIdx: crisisOn ? flareCurIdx : -1,
        flareEnv,
        currentFlare: SYZYGIES.map((s) => cw(current(s))),
        currentFade,
        dialSpins,
        zoneLums,
        zoneScreenR,
      });

      if (detail > 0 && insight >= 2 && !blind.includes("gates")) {
        for (const [n, path] of this.lay.gates) {
          const [bx, by] = TScreen.pt(path.at(0.5));
          const br = this.lay.r * 0.42 * sigma;
          pushText(
            `Gt-${(n * (n + 1)) / 2}`,
            bx,
            by,
            br * 0.95,
            alpha * detail,
            "centre",
            false,
            "gate",
          );
        }
      }

      if (depth === 0 && detail > 0 && insight >= 2) {
        // Region names, at each region's zone centroid (Warp and Plex nudged outward from the centre)
        const [ccx, ccy] = this.lay.centre;
        for (const rg of ["WARP", "PLEX", "TORQUE"] as const satisfies readonly Region[]) {
          const zs = ZONES.filter((z) => region(z) === rg);
          let rx = zs.reduce((acc, z) => acc + this.lay.pos[z][0], 0) / zs.length;
          let ry = zs.reduce((acc, z) => acc + this.lay.pos[z][1], 0) / zs.length;
          const dx = rx - ccx;
          const dy = ry - ccy;
          const dn = Math.hypot(dx, dy);
          if (dn > 1e-6) {
            rx += (dx / dn) * this.lay.r * 1.6;
            ry += (dy / dn) * this.lay.r * 1.6;
          }
          const [sx, sy] = TScreen.pt([rx, ry]);
          pushText(rg, sx, sy, 0.03 * sigma, alpha * detail, "centre", true, "region");
        }
      }

      if (depth === 0 && insight >= 2 && detail > 0.5 && crossingEnv >= 0.5 && !blind.includes("rites")) {
        // The crossing demon's rite, performed over its window (one of its rites per crossing)
        const rites = DEMONS[crossing.mesh].rites;
        if (rites.length > 0) {
          const zones = rites[phaseK % rites.length];
          rite = { pts: ritePolyline(this.lay, zones).map((p) => TScreen.pt(p)), progress: crossingProg };
        }
      }

      if (detail > 0 && crossingEnv > 0 && insight >= 2) {
        const path = this.demonPaths[phaseK];
        const [mx, my] = TScreen.pt(path.at(0.5));
        if (crossing.syzygetic && crossing.name) {
          const [ax, ay] = TScreen.pt(this.lay.pos[crossing.pair[0]]);
          const [bx, by] = TScreen.pt(this.lay.pos[crossing.pair[1]]);
          let px = -(by - ay);
          let py = bx - ax;
          const pn = Math.hypot(px, py) || 1.0;
          px /= pn;
          py /= pn;
          const [cx, cy] = TScreen.pt(this.lay.centre);
          if (px * (mx - cx) + py * (my - cy) < 0) {
            px = -px;
            py = -py;
          }
          const off =
            this.zoom.lensR *
            TScreen.scale(this.lay.pos[crossing.pair[0]]) *
            2.2;
          const dA = alpha * crossingEnv * detail;
          if (
            pushText(crossing.name.toLowerCase(), mx + px * off, my + py * off, 0.034 * sigma, dA, "centre", true, "demon")
          ) {
            pushEpithet(crossing.epithet, mx + px * off, my + py * off, dA, "centre");
          }
        } else {
          const lab = `MESH-${String(crossing.mesh).padStart(2, "0")}  ${crossing.pair[0]}::${crossing.pair[1]} ${crossing.name.toLowerCase()}`;
          const mA = alpha * crossingEnv * detail;
          if (pushText(lab, mx, my - 0.012 * sigma, 0.015 * sigma, mA, "middle", true, "mesh")) {
            pushEpithet(crossing.epithet, mx, my - 0.012 * sigma, mA, "middle");
          }
        }
      }

      for (const z of ZONES) {
        const p = this.lay.pos[z];
        const rs = zoneScreenR[z];
        if (rs < 0.0015) continue;
        const [x, y] = TScreen.pt(p);
        const [chX, chY] = T.pt(p);
        const chR = this.zoom.lensR * T.scale(p);
        const isDiveTarget = depth === 0 && z === suppress;
        const isFlareTarget = depth === 0 && flareEnv * cw(z) > 0.01;
        const lockLevel = isDiveTarget
          ? 1.0
          : isFlareTarget && lock > 0.01
            ? lock
            : undefined;
        const isInset = g > 0.0 && !crisisOn;
        const isActiveZ =
          activeZone !== null &&
          depth === 0 &&
          z === activeZone &&
          (g > 0.0 || crisisOn) &&
          (!isInset || outerDiveR === null || outerDiveR > 0.95 || rs >= 0.022);
        if (isDiveTarget) outerDiveR = rs;
        if (
          depth === 0 &&
          (isDiveTarget || isActiveZ || (sigma > 0.3 && alpha > 0.3))
        ) {
          // Attenuate drained non-active zones during crisis so their reticles & numerals drop out cleanly at low local gain
          const acqVis = acquire
            ? acquire.formedGain *
              acquireMask(
                Math.hypot(chX - acquire.x, chY - acquire.y),
                acquire.formed,
                acquire.soft,
              )
            : 1.0;
          const zoneVisAlpha = isActiveZ
            ? 1.0
            : (isDiveTarget
                ? 1.0
                : alpha * (1.0 - 0.88 * flareEnv * (1.0 - cw(z)))) * acqVis;
          zoneAnchors.push({
            zone: z,
            x,
            y,
            r: rs,
            alpha: zoneVisAlpha,
            chamberX: chX,
            chamberY: chY,
            chamberR: chR,
            ...(isDiveTarget ? { diveTarget: true } : {}),
            ...(isActiveZ ? { active: true } : {}),
            ...(lockLevel !== undefined ? { lockLevel } : {}),
            ...(isFlareTarget ? { activeLevel: flareEnv * cw(z) } : {}),
          });
        }
        const onScreen =
          x + rs > -0.18 &&
          x - rs < aspect + 0.18 &&
          y + rs > -0.18 &&
          y - rs < 1.18;
        if (z !== suppress && rs > 0.014 && onScreen) {
          // As Bar 8 sucks sprouts & particles into the active capsule, the alternate universe
          // miniature inside that capsule ignites (0.24 -> 0.96) ready to pull the camera through!
          const mw = cw(z);
          const miniScale =
            mw * (0.24 + 0.72 * bar8Coil) +
            (1.0 - mw) * 0.24 * (1.0 - 0.82 * flareEnv);
          emitWhole(
            this.zoom.mini(z).then(T),
            miniScale * alpha * ramp(rs, 0.014, 0.032),
            null,
            depth + 1,
          );
        }
      }

      if (depth === 0 && sigma > 0.35 && alpha > 0.45 && textGate > 0.01 && insight >= 1) {
        const edgeAlpha = alpha * textGate;
        const trim = this.lay.r * 1.08;
        const chord = (a: number, b: number): Vec2[] => {
          const pa = this.lay.pos[a];
          const pb = this.lay.pos[b];
          const dx = pb[0] - pa[0];
          const dy = pb[1] - pa[1];
          const dist = Math.hypot(dx, dy) || 1;
          const tTrim = Math.min(0.42, trim / dist);
          const p0: Vec2 = [pa[0] + dx * tTrim, pa[1] + dy * tTrim];
          const p1: Vec2 = [pb[0] - dx * tTrim, pb[1] - dy * tTrim];
          return [TScreen.pt(p0), TScreen.pt(p1)];
        };
        if (insight === 1) {
          // The topology stage is confidently wrong once: it pairs to ten, not nine
          const wi = Math.floor(hnoise(this.seed, 913) * INSIGHT_WRONG_CHORDS.length) % INSIGHT_WRONG_CHORDS.length;
          const [wa, wb] = INSIGHT_WRONG_CHORDS[wi];
          graphEdges.push({
            kind: "syzygy",
            zones: [wa, wb],
            pts: chord(wa, wb),
            alpha: edgeAlpha,
            hypothesis: true,
          });
        }
        for (const s of SYZYGIES) {
          const [a, b] = s;
          graphEdges.push({
            kind: "syzygy",
            zones: [a, b],
            pts: chord(a, b),
            alpha: edgeAlpha,
          });

          const path = this.lay.currents.get(syzygyKey(s));
          if (path) {
            const steps = 24;
            const pts: Vec2[] = new Array(steps);
            for (let i = 0; i < steps; i++) {
              pts[i] = TScreen.pt(path.at(i / (steps - 1)));
            }
            graphEdges.push({
              kind: "current",
              zones: [a, b, current(s)],
              pts,
              alpha: edgeAlpha,
            });
          }
        }
      }

      if (depth === 0) {
        // Organic activation: post-dive settles with healthy whole-system sprouting; across Bars 2-8
        // non-active zones die away while the active node flourishes openly in undistorted 4-gen recursion;
        // GPU tracking loss & inward suction physically pull particles off distant parts and outer sprouts
        // into the igniting capsule without distorting or shrinking the geometry itself.
        const baseVis = 0.52 * alpha * sproutVisibility(sigma) * sproutBoot;
        if (baseVis > 0.005) {
          const crisisActive = flareEnv;
          const otherAlphaMult = 1.0 - 0.94 * crisisActive;
          const otherSizeMult = 1.0 - 0.58 * crisisActive;
          const targetAlphaMult = 1.0 + 2.15 * crisisActive;
          const absorbedFade = g > 0.0 ? 1.0 - ramp(g, 0.0, 0.18) : 1.0;

          const extra: Sprout[] = [];
          for (const cz of [exitZone, target]) {
            const lvl = crisisActive * cw(cz);
            if (lvl > 0.03)
              extra.push(...this.garden.crisisSprouts(cz, t, lvl));
          }
          const allSprouts =
            extra.length > 0 ? [...sprouts, ...extra] : sprouts;
          const sorted = allSprouts.slice().sort((a, b) => b.u - a.u);

          for (const sp of sorted) {
            // Crisis weight of this sprout's zone: crisis zones flourish, the rest atrophy (crossfaded)
            const sw = crisisActive > 0.01 ? cw(sp.zone) : 0.0;
            const isTarget = sw > 0.01;
            // Background non-crisis sprouts thin out or thicken deterministically per zone regime
            let regimeSproutVis = 1.0;
            let regimeSproutScale = 1.0;
            if (!isTarget && sp.abundance !== undefined) {
              regimeSproutVis =
                regime.sprouts >= 1.0
                  ? 1.0
                  : ramp(regime.sprouts, sp.abundance * 0.9, sp.abundance * 0.9 + 0.1);
              if (regimeSproutVis <= 0.005) continue;
              if (regime.sprouts > 1.0) {
                regimeSproutScale = 1.0 + 0.22 * (regime.sprouts - 1.0);
              }
            }
            const aMult =
              (otherAlphaMult +
                (targetAlphaMult * absorbedFade - otherAlphaMult) * sw) *
              regimeSproutVis;
            const sMult =
              (otherSizeMult + (1.0 - otherSizeMult) * sw) * regimeSproutScale;
            const crisisHere = crisisActive * sw;
            const vis = baseVis * aMult;
            if (vis <= 0.004) continue;

            const emitTarget = (
              s: Sprout,
              detail: boolean,
              v: number,
              rScale = 1.0,
            ) => {
              emitSprout(wholeIndex, TScreen, s, detail, v, rScale);
            };

            let spBuds: Sprout[];
            if (isTarget) {
              // Higher branching factor: branch cleanly from 6 peripheral vertices on coherent stems
              spBuds =
                sp.radius > 0.011
                  ? this.garden.buds(
                      sp,
                      this.stamp.pos,
                      t,
                      CRISIS_GEN2_CYCLES,
                      1.25 * regime.spread,
                      GEN2_BRANCH_ZONES,
                      0.44,
                    )
                  : [];
            } else if (otherAlphaMult < 0.28) {
              // Atrophying zones drop secondary branching first
              spBuds = [];
            } else {
              spBuds = budsMap.get(sp) ?? [];
            }

            for (const b of spBuds) {
              // Deeper recursion: Gen 3 branches appear as crisis rises, Gen 4 fine twigs near peak
              if (isTarget && crisisHere > 0.2 && b.radius > 0.009) {
                const gen3 = this.garden.buds(
                  b,
                  this.stamp.pos,
                  t,
                  CRISIS_GEN3_CYCLES,
                  1.32 * regime.spread,
                  GEN3_BRANCH_ZONES,
                  0.48,
                );
                for (const g3 of gen3) {
                  if (crisisHere > 0.48 && g3.radius > 0.0045) {
                    const gen4 = this.garden.buds(
                      g3,
                      this.stamp.pos,
                      t,
                      CRISIS_GEN4_CYCLES,
                      1.38 * regime.spread,
                      GEN4_BRANCH_ZONES,
                      0.52,
                    );
                    for (const g4 of gen4) {
                      emitTarget(g4, false, vis * 0.85, 1.0);
                    }
                    copies += gen4.length;
                  }
                  emitTarget(g3, false, vis * 0.92, 1.0);
                }
                copies += gen3.length;
              }
              emitTarget(b, false, vis, isTarget ? 1.0 : sMult);
            }
            emitTarget(sp, true, vis, sMult);
            copies += 1 + spBuds.length;
          }
        }
      }
    };

    const emitSprout = (
      wholeIndex: number,
      T: Xf,
      sp: Sprout,
      detail: boolean,
      mult: number,
      radiusScale = 1.0,
    ) => {
      const a = Math.min(1.0, sp.alpha * mult * (sp.rareEcho ? 0.58 : 1.0));
      const pop = 1.0 + 0.45 * (1 - ramp(sp.u, 0.0, 0.12));
      const [sx, sy] = T.pt(sp.centre);
      const effRadius = sp.radius * radiusScale;
      const screenR = effRadius * T.scale(sp.centre);
      if (detail && screenR > 0.02) {
        sproutAnchors.push({
          zone: sp.zone,
          x: sx,
          y: sy,
          r: screenR,
          alpha: a,
        });
      }
      sproutDraws.push({
        wholeIndex,
        zone: sp.zone,
        cx: sp.centre[0],
        cy: sp.centre[1],
        radius: effRadius,
        screenR,
        angle: sp.angle,
        alpha: a,
        pop,
        detail,
        stemOriginX: sp.origin[0],
        stemOriginY: sp.origin[1],
        stemCtrlX: sp.ctrl[0],
        stemCtrlY: sp.ctrl[1],
        stemEndX: sp.end[0],
        stemEndY: sp.end[1],
        stemGrow: sp.grow,
      });
    };

    // Thick current arrows fade up across each segment; a world arrives with them at zero.
    const currentFade = Math.pow(ramp(u, 0.0, SEG_HOLDS[seg]), 1.5);
    if (g <= 0.0) {
      emitWhole(zoomStageXf, 1.0, null, 0, true, currentFade);
    } else {
      const outerA = 1.0 - ramp(g, 0.35, 0.8);
      if (outerA > 0.01) {
        emitWhole(
          this.zoom.outer(g, target).then(zoomStageXf),
          outerA,
          target,
          0,
          true,
          currentFade,
        );
      } else if (g < 0.96) {
        // Keep the dive-portal anchor alive past outer fade until the inset matching zone takes over
        const outerChamber = this.zoom.outer(g, target).then(zoomStageXf);
        const outerScreen = outerChamber.then(cam);
        const p = this.lay.pos[target];
        const [x, y] = outerScreen.pt(p);
        const [chX, chY] = outerChamber.pt(p);
        const rs = this.zoom.lensR * outerScreen.scale(p);
        const chR = this.zoom.lensR * outerChamber.scale(p);
        zoneAnchors.push({
          zone: target,
          x,
          y,
          r: rs,
          alpha: 1.0,
          chamberX: chX,
          chamberY: chY,
          chamberR: chR,
          diveTarget: true,
          lockLevel: 1.0,
        });
      }
      const childA = 0.96 + 0.04 * ramp(g, 0.0, 0.15);
      emitWhole(
        this.zoom.child(g, target).then(zoomStageXf),
        childA,
        null,
        0,
        false,
      );
    }

    // Portal-driven timeloop log:
    // Nothing is shown before the first dive crosses zone 7's rim. Once g >= 0.45 enters a portal,
    // all prior segments are locked in by the journey (constant prefix & width); ONLY the final
    // bracketed slot varies via classification uncertainty ([_] / twin [9-z] / [z]) until g >= 0.85.
    const diveIdx = Math.max(0, loopCount) * SEG_HOLDS.length + seg;
    const prevDive = diveIdx - 1;
    const gb = frameIdx;
    const gh = (i: number) => hnoise(this.seed, 901, gb, i);

    const shownStep = g < 0.45 ? prevDive : diveIdx;
    let currentGlyph: string | null = null;
    if (shownStep >= 0) {
      const zCur = this.destOf(shownStep);
      if (g < 0.45 || g >= 0.85) {
        currentGlyph = String(zCur);
      } else {
        // Crossing the portal rim: uncertainty decays 1 -> 0 as g goes 0.45 -> 0.85
        const unc = 1.0 - (g - 0.45) / 0.4;
        const r = gh(0);
        if (r < unc * 0.55) {
          currentGlyph = "_"; // portal entered, classifier not yet locked
        } else if (r < unc * 0.85) {
          currentGlyph = String(9 - zCur); // syzygetic twin misread
        } else {
          currentGlyph = String(zCur);
        }
      }
    }

    let rawTimeloop: string | null = null;
    if (shownStep >= 0 && currentGlyph !== null) {
      const trailLen = Math.min(4, shownStep + 1);
      const trailStart = shownStep - trailLen + 1;
      const routeParts: string[] = [];
      for (let sIdx = trailStart; sIdx <= shownStep; sIdx++) {
        if (sIdx === shownStep) {
          routeParts.push(`[${currentGlyph}]`);
        } else {
          routeParts.push(String(this.destOf(sIdx)));
        }
      }
      rawTimeloop = routeParts.join(" > ");
    } else if (!coldBoot || elapsedSec >= 2.5) {
      rawTimeloop = "[?]";
    }

    const timeloopText = rawTimeloop && textGate >= 0.5 ? rawTimeloop : null;
    // The instrument's beat counter, in Tic Xenotation (beat 1 is the empty product)
    pushHud(tx(Math.floor(t * LOOP_BEATS) + 1), 0.04, 0.945, "left", "counter");
    if (rawTimeloop) pushHud(rawTimeloop, aspect - 0.04, 0.945, "right", "timeloop");

    // Everything crescendos monotonically across the section AND through the 1-beat dive right up to
    // Beat 1 of the next 32-beat segment, when all tension suddenly releases into the stiff spring catch.
    const crisis = g > 0.0 ? 1.0 + 0.35 * g : pre;
    const turbulence = crisis * crisis * (1.45 + 0.15 * (seg % ROUTE.length));
    const globalBeats = Math.max(0, loopCount) * LOOP_BEATS + t * LOOP_BEATS;
    const worldZ = this.worldZoneOfSeg(seg);
    const pump = this.gainFlicker
      ? kickPump(globalBeats, t * LOOP_BEATS, worldZ, regime.pump)
      : 1.0;
    const beatKick =
      this.gainFlicker && !inBoot && g <= 0.0
        ? kickImpulse(globalBeats, t * LOOP_BEATS, worldZ, regime.pump)
        : 0.0;
    // The big bang throws the swarm outward as it lands, flicker or not
    const sinceLand = u * SEG_BEATS[seg];
    const bangKick =
      bang > 0 && sinceLand < BANG_KICK_BEATS ? bang * BANG_KICK * (1 - sinceLand / BANG_KICK_BEATS) : 0.0;
    const kickImp = Math.max(beatKick, bangKick);
    // A straight exit fades to black over DEATH_FADE_BEATS, then holds pure black for DEATH_DARK_BEATS
    // up to the cut (the landing out of it is the bang); its overdrive is capped at 1 meanwhile
    const beatsToCut = (SEG_BOUNDS[seg + 1] - frac(t)) * LOOP_BEATS;
    const deathX = Math.min(1, Math.max(0, (beatsToCut - DEATH_DARK_BEATS) / DEATH_FADE_BEATS));
    const death = this.straightExit(seg) ? deathX * deathX * (3 - 2 * deathX) : 1;
    const climaxG = death < 1 ? death * Math.min(1, die > 0 ? 1 : climaxGain(beatsToLaunch, u * SEG_BEATS[seg], g, allowBounce, this.seed + seg * 131, false, this.whiteFlash)) : climaxGain(
      beatsToLaunch,
      u * SEG_BEATS[seg],
      g,
      allowBounce,
      this.seed + seg * 131,
      false,
      this.whiteFlash,
      2.0 + (BANG_BEATS - 2.0) * bang,
    );
    // Photosensitivity: the kick pump never pushes steady frames across the 2.0 white rail;
    // only explicit rail flashes (climaxG >= 3.0 when whiteFlash is on) hit white.
    const agcGained = Math.min(1.98, climaxG * pump);
    const signalGain = inBoot
      ? bootG
      : climaxG >= 3.0 || climaxG <= 0.0
        ? climaxG
        : agcGained;
    const rawFlicker = 1.0 + 0.025 * wave(t, 28);
    // Keep underlying priority field alive during boot/quench so particles stay structured on the
    // numogram instead of dispersing onto uniform random noise; signalGain gates display output.
    const flicker = rawFlicker * (inBoot ? 1.0 : Math.min(1.0, pump));

    return {
      t,
      frameIdx,
      aspect,
      flicker,
      signalGain,
      kickImpulse: kickImp,
      bootReveal,
      turbulence,
      regime,
      defocus: defocusAt(t, this.seed),
      // Darkens into the crisis, and stays dark through a bang landing as the snow crossfades out
      snowGround: SNOW_GROUND * (1 - SNOW_CRISIS_DARK * (bang > 0 ? 1 : Math.min(1, crisis))),
      roll: this.rollState(t),
      insight,
      inBoot,
      targetPull,
      wormhole,
      acquire,
      kalmanReset,
      fountain: acquire ? [acquire.x, acquire.y] : null,
      cameraOp,
      cameraInv,
      copies,
      dust,
      wholes,
      sprouts: sproutDraws,
      zoneAnchors,
      sproutAnchors,
      // A blind world: only its own current (its way out) survives, and no lore text at all
      graphEdges: blindAll ? graphEdges.filter((e) => e.kind === "current" && e.zones.includes(worldZone)) : graphEdges,
      timeloopText,
      rite,
      texts: blindAll ? texts.filter((op) => op.role === "counter" || op.role === "timeloop") : texts,
      sees: blindAll ? [worldZone] : null,
    };
  }
}
