/** Bloom scene: every zone sprouts copies of the whole, which bud copies of their own. */

import {
  LOOP_SECONDS,
  PHASES,
  Schedule,
  SeededRng,
  hnoise,
  local as phaseLocal,
  osc,
  wave,
  window as phaseWindow,
} from "./anim";
import {
  ROLE_MIN,
  ROLE_SIZE,
  ROUTE,
  Xf,
  Zoom,
  diveAngleProgress,
  fishPt,
  ramp,
} from "./droste";
import { Layout, type Path } from "./layout";
import { SYZYGIES, ZONES, current, syzygy, syzygyKey } from "./model";
import type {
  AffineOp,
  DustDot,
  GraphEdgeOverlay,
  RGB,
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

export const HOLD = 0.15;
export const CHAMBER_OVERSCAN = 1.62;
export const DIVE_IMPACT_VEL = 0.36; // physical log-depth velocity at g = 1 impact (beats^-1)
export const SPRING_OMEGA_N = 8.4;   // heavy stiff damped detent natural frequency (rad / beat, ~3.1 Hz)
export const SPRING_ZETA = 0.30;     // underdamped mechanical spring ratio
export const PHRASE_BEATS = 32; // 8-bar 140 BPM macro cycle (~13.71 s)
export const SWOOP_BEATS = 1;   // Bar 8 Beat 4: snappy 1-beat wormhole dive (~0.43 s)
export const LOOP_BEATS = 112;  // 48.0 s = 1440 exact frames at 30 fps
// 3 dives (1 full Time-Circuit cycle 7->5->1) on 32-beat macro cycles:
// Dive 0 = 48 beats (16-beat cold-boot/recognition intro + 32-beat macro cycle); Dives 1..2 = 32 beats each.
// Inside every 32-beat (8-bar) cycle: Bar 1 elastic settle -> Bars 2-8 whole-section crisis -> Beat 3 lock -> Beat 4 dive.
export const SEG_BEATS = [48, 32, 32] as const;
export const SEG_BOUNDS = [
  0.0,
  48 / LOOP_BEATS,
  80 / LOOP_BEATS,
  1.0,
] as const;
export const SEG_HOLDS = [
  (48 - SWOOP_BEATS) / 48,
  (32 - SWOOP_BEATS) / 32,
  (32 - SWOOP_BEATS) / 32,
] as const;
// Resting stage orientations (radians) per macro cycle: canonical upright -> inverted cant -> diagonal cant -> canonical seam
export const STAGE_ANGLES = [0.0, 2.72, -0.4] as const;
export const BOOT_SECONDS = 4.5;
export const SLOT_CYCLES = [3, 4, 5] as const;
export const BUD_CYCLES = [5, 7] as const;
// Coherent, long-lived cadences for crisis recursion (no high-frequency strobing noise)
const CRISIS_SLOT_CYCLES = [4, 5, 6, 4, 5, 6, 7] as const;
const CRISIS_GEN2_CYCLES = [5, 7] as const;
const CRISIS_GEN3_CYCLES = [5, 7] as const;
const CRISIS_GEN4_CYCLES = [7] as const;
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

export const AMBER: RGB = [1.0, 0.64, 0.2];
export const PALE: RGB = [1.0, 0.88, 0.68];

/**
 * Physical rapid-accel / rapid-decel dive transit in log-magnification depth g in [0, 1]:
 * fierce initial thrust -> high peak plunge velocity (~2.7 / beat) -> hard braking deceleration
 * arriving at g = 1 with exact residual impact velocity DIVE_IMPACT_VEL into the stiff spring detent.
 */
export function diveCurve(u: number, hold: number): number {
  if (u <= hold) return 0.0;
  if (u >= 1.0) return 1.0;
  const s = (u - hold) / (1.0 - hold);
  const k = 6.2;
  const s0 = 0.44;
  const t0 = Math.tanh(-s0 * k);
  const t1 = Math.tanh((1.0 - s0) * k);
  const sig = (Math.tanh((s - s0) * k) - t0) / (t1 - t0);
  return 0.825 * sig + 0.175 * s * s;
}

/**
 * Exact unit-impulse response of the stiff damped harmonic oscillator (m*u'' + c*u' + k*u = 0,
 * u(0) = 0, u'(0) = 1) catching the dive's impact velocity at g = 1 with C1 velocity continuity:
 * u(b) = exp(-zeta * omega_n * b) * sin(omega_d * b) / omega_d, tapered cleanly to 0 by beat 2.6.
 */
export function landingBounce(beatsSinceLand: number): number {
  if (beatsSinceLand <= 0.0 || beatsSinceLand >= 2.6) return 0.0;
  const wd = SPRING_OMEGA_N * Math.sqrt(1.0 - SPRING_ZETA * SPRING_ZETA);
  const env =
    Math.exp(-SPRING_ZETA * SPRING_OMEGA_N * beatsSinceLand) *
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
  }

  get position(): Vec2 {
    return [this.x, this.y];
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
 * Whole-section sprout crisis envelope tied to the 32-beat (8-bar) macro cycle:
 * - Bar 1 (beats 0..4.5): calm post-dive settle with whole-system sprouting (0)
 * - Bars 2-8 Beat 2 (beats 4.5..29, 24.5 beats): atrophy elsewhere + compacting/intensifying flourish at target (0 -> 0.80)
 * - Bar 8 Beat 2->3 (beats 29..30): surges to peak compaction & intensity (0.80 -> 1.0)
 * - Bar 8 Beat 3 (beats 30..31): peak 1.0 + snappy 1-beat reticle lock
 * - Bar 8 Beat 4 (beats 31..32, g > 0): collapses rapidly as the 1-beat wormhole dive resolves it.
 */
export function precursorEnv(u: number, hold: number, g: number, segBeats = PHRASE_BEATS): number {
  if (g > 0.0) {
    return 1.0 - ramp(g, 0.0, 0.24);
  }
  const beatsBeforeLaunch = (hold - u) * segBeats;
  if (beatsBeforeLaunch >= 26.5) return 0.0; // Bar 1 (beats 0..4.5) + Dive 0 cold-boot intro completely clear
  if (beatsBeforeLaunch <= 1.0) return 1.0;  // Bar 8 Beat 3: peak crisis & lock
  if (beatsBeforeLaunch >= 2.0) {
    // Bars 2-8 Beat 2 (26.5 -> 2.0 beats before launch = beats 4.5..29): steady whole-section buildup
    const s = ramp(26.5 - beatsBeforeLaunch, 0.0, 24.5);
    return 0.8 * Math.pow(s, 1.35);
  }
  // Bar 8 Beat 2->3 (2.0 -> 1.0 beats before launch = beats 29..30): surges to fever pitch
  return 0.8 + 0.2 * ramp(2.0 - beatsBeforeLaunch, 0.0, 1.0);
}

/** Phase B (Bar 8 Beat 3 Lock *BAM*): 1-beat snappy bracket slam (beats 30..31) right into Bar 8 Beat 4 dive. */
export function lockEnv(u: number, hold: number, g: number, segBeats = PHRASE_BEATS): number {
  if (g > 0.0) return 1.0;
  const beatsBeforeLaunch = (hold - u) * segBeats;
  if (beatsBeforeLaunch >= 1.0) return 0.0;
  return ramp(1.0 - beatsBeforeLaunch, 0.0, 1.0);
}

function stutterRamp(sec: number, seed: number, stutter = true): number {
  const u = (sec - 0.65) / (BOOT_SECONDS - 0.65);
  const base = Math.pow(u, 0.55);
  if (!stutter) return base;
  // 140 BPM sixteenth-note quantized AGC hunting: dips + bright overshoots locked to the groove
  const bucket = Math.floor((sec * 140 * 4) / 60);
  const roll = hnoise(seed, 977, bucket);
  const dropStrength = (1 - u) * (1 - u);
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

/** Cold-boot rig lock-on envelope (live web pass 0 only): black -> 1-frame white rail flash -> quench -> ramp. */
export function bootGain(sec: number, seed: number, stutter = true): number {
  if (sec < 0.3) return 0.0;
  if (sec < 0.335) return 3.0; // 1-frame full-white preamp rail flash
  if (sec < 0.65) return 0.0;  // immediate quench
  if (sec >= BOOT_SECONDS) return 1.0;
  return stutterRamp(sec, seed, stutter);
}

/** Chamber shock re-lock envelope: 1-frame full-screen white flash -> immediate quench -> thermal blip -> ramp. */
export function shockGain(sec: number, seed: number, stutter = true): number {
  if (sec < 0.033) return 3.0; // exact 1 frame at 30 Hz: full-screen white overload flash
  if (sec < 0.38) return 0.0;  // immediate quench blackout
  if (sec < 0.65) {
    const p = (sec - 0.38) / 0.27;
    return 0.32 * Math.sin(Math.PI * p);
  }
  if (sec >= BOOT_SECONDS) return 1.0;
  return stutterRamp(sec, seed, stutter);
}

/** Drama-only AGC gain stabilization: clean 1.0 in steady state, reserved for crisis, fever pitch, lock & dive launch. */
function agcGain(
  t: number,
  turbulence: number,
  crisis: number,
  lockPulse: boolean,
  seed: number,
): number {
  if (lockPulse) return 1.55;
  const stress = Math.min(1, turbulence * 0.8 + crisis * 0.9);
  if (stress <= 0.2) {
    return 1.0;
  }
  // Quantized to 140 BPM 16th-note grid (448 steps per 48 s loop) so fever-pitch AGC spikes crackle on the groove
  const buckets = LOOP_BEATS * 4;
  const bucket = Math.floor(t * buckets) % buckets;
  const r = hnoise(seed, 983, bucket);
  const amp = 0.5 + 0.5 * hnoise(seed, 984, bucket);
  if (r < 0.26 * stress) {
    return Math.max(0.42, 1.0 - (0.32 + 0.26 * stress) * amp);
  }
  if (r > 1.0 - 0.22 * stress) {
    return Math.min(1.88, 1.0 + (0.36 + 0.48 * stress) * amp);
  }
  return 1.0;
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
}

export function sproutVisibility(sigma: number): number {
  return ramp(sigma, 0.2, 0.6);
}

function quadPt(a: Vec2, c: Vec2, b: Vec2, s: number): Vec2 {
  const u = 1 - s;
  const w0 = u * u;
  const w1 = 2 * u * s;
  const w2 = s * s;
  return [
    w0 * a[0] + w1 * c[0] + w2 * b[0],
    w0 * a[1] + w1 * c[1] + w2 * b[1],
  ];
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
      ...this.emit(origin, [ox, oy], u, h, rareEcho ? 0.4 : 0.23, rareEcho ? 0.105 : 0.044),
      rareEcho,
    };
  }

  sprouts(t: number): Sprout[] {
    const out: Sprout[] = [];
    for (const z of ZONES) {
      for (let j = 0; j < SLOT_CYCLES.length; j++) {
        const c = SLOT_CYCLES[j];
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
      const baseAng = (j / CRISIS_SLOT_CYCLES.length) * Math.PI * 2 + (h(0) - 0.5) * 0.55;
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
    cycles: readonly number[] = BUD_CYCLES,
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
      const outVec: Vec2 = [origin[0] - parent.centre[0], origin[1] - parent.centre[1]];
      for (let j = 0; j < cycles.length; j++) {
        const c = cycles[j];
        const x = c * t + hnoise(this.seed, parent.zone, z, j, 77 + pSalt);
        const fx = Math.floor(x);
        const k = ((fx % c) + c) % c;
        const u = x - fx;
        const h = (i: number) => hnoise(this.seed, parent.zone, z, j, k, i, 5 + pSalt);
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

  private cachedAspect = -1;
  private lay!: Layout;
  private zoom!: Zoom;
  private garden!: Garden;
  private stamp!: Stamp;
  private demonPaths: Path[] = [];
  private dustSpecs: DustSpec[] = [];
  private kalmanTrack: Vec2[] = [];

  constructor(seed = 0, gainFlicker = false) {
    this.seed = seed;
    this.gainFlicker = gainFlicker;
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
  }

  /** Instantaneous intensity-weighted (prio^2) chamber-space particle center of mass. */
  private measureMassCentroid(t: number): Vec2 {
    const { seg, target, g, pre } = this.descent(t);
    const stage = this.stagePose(seg, g);
    const [cx, cy] = this.lay.centre;
    if (g > 0.0) {
      return stage.xf.pt(this.zoom.params(g, target).q);
    }
    // Mirrors sceneRenderer's chamberDrain (1 - 0.88 * flareEnv) + prio^2 weighting in swarm_step.wgsl
    const drain = 1.0 - 0.88 * pre;
    let wSum = 10.0 * drain * drain;
    let xSum = cx * wSum;
    let ySum = cy * wSum;

    const targetPos = this.lay.pos[target];
    const [tx, ty] = stage.xf.pt(targetPos);
    // Active zone + flaring current carry full un-drained priority during crisis
    const activeNodeW = (1.0 + 5.5 * pre) * (1.0 + 1.2 * pre);
    wSum += activeNodeW;
    xSum += tx * activeNodeW;
    ySum += ty * activeNodeW;

    const otherAlpha = 1.0 - 0.94 * pre;
    const targetAlpha = 1.0 + 1.65 * pre;
    const baseSprouts = this.garden.sprouts(t);
    const extra = pre > 0.03 ? this.garden.crisisSprouts(target, t, pre) : [];
    const reachMult = 1.0 - 0.36 * pre;

    for (const sp of baseSprouts) {
      const isTarget = sp.zone === target && pre > 0.01;
      const a = Math.min(1.0, sp.alpha * (isTarget ? targetAlpha : otherAlpha));
      const w = a * a * (isTarget ? 2.4 : 0.65);
      if (w <= 0.002) continue;
      const pt: Vec2 = isTarget
        ? [
            targetPos[0] + (sp.centre[0] - targetPos[0]) * reachMult,
            targetPos[1] + (sp.centre[1] - targetPos[1]) * reachMult,
          ]
        : sp.centre;
      const [wx, wy] = stage.xf.pt(pt);
      wSum += w;
      xSum += wx * w;
      ySum += wy * w;
    }
    for (const sp of extra) {
      const a = Math.min(1.0, sp.alpha * targetAlpha);
      const w = a * a * 2.8;
      if (w <= 0.002) continue;
      const [wx, wy] = stage.xf.pt(sp.centre);
      wSum += w;
      xSum += wx * w;
      ySum += wy * w;
    }
    return [xSum / wSum, ySum / wSum];
  }

  /** Precomputes a periodic 2D Kalman trajectory over the full loop (machine-exact t=0 == t=1). */
  private buildKalmanTrack(): void {
    const N = 224; // 2 samples per beat
    const dt = LOOP_SECONDS / N;
    const [cx, cy] = this.lay.centre;
    const kf = new KalmanTracker2D(cx, cy, 0.42, 0.12);
    const raw: Vec2[] = new Array(N);
    for (let i = 0; i < N; i++) {
      raw[i] = this.measureMassCentroid(i / N);
    }
    // 2 warm-up laps so steady-state velocity & position close seamlessly across t=0 / t=1
    for (let lap = 0; lap < 2; lap++) {
      for (let i = 0; i < N; i++) {
        kf.update(raw[i][0], raw[i][1], dt);
      }
    }
    const track: Vec2[] = new Array(N);
    for (let i = 0; i < N; i++) {
      track[i] = kf.update(raw[i][0], raw[i][1], dt);
    }
    this.kalmanTrack = track;
  }

  private sampleKalmanTrack(t: number): Vec2 {
    const N = this.kalmanTrack.length;
    if (N === 0) return [this.lay.centre[0], this.lay.centre[1]];
    const u = (((t % 1) + 1) % 1) * N;
    const i0 = Math.floor(u) % N;
    const i1 = (i0 + 1) % N;
    const f = u - Math.floor(u);
    const s = f * f * (3 - 2 * f);
    const a = this.kalmanTrack[i0];
    const b = this.kalmanTrack[i1];
    return [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s];
  }

  private descent(t: number): {
    seg: number;
    target: number;
    u: number;
    g: number;
    pre: number;
    lock: number;
  } {
    const wrapped = ((t % 1) + 1) % 1;
    let seg = SEG_HOLDS.length - 1;
    for (let i = 0; i < SEG_HOLDS.length; i++) {
      if (wrapped < SEG_BOUNDS[i + 1]) {
        seg = i;
        break;
      }
    }
    const start = SEG_BOUNDS[seg];
    const span = SEG_BOUNDS[seg + 1] - start;
    const u = (wrapped - start) / span;
    const segBeats = SEG_BEATS[seg];
    const g = diveCurve(u, SEG_HOLDS[seg]);
    const pre = precursorEnv(u, SEG_HOLDS[seg], g, segBeats);
    const lock = lockEnv(u, SEG_HOLDS[seg], g, segBeats);
    return { seg, target: ROUTE[seg % ROUTE.length], u, g, pre, lock };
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
    const mx = this.lay.portrait ? Math.min(0.06, this.lay.aspect * 0.06) : 0.06;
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
    return Xf.affine(c, -s, s, c, cx - (c * cx - s * cy), cy - (s * cx + c * cy));
  }

  private stagePose(seg: number, g: number): { theta: number; scale: number; xf: Xf } {
    const n = STAGE_ANGLES.length;
    const theta0 = STAGE_ANGLES[seg % n];
    const theta1 = STAGE_ANGLES[(seg + 1) % n];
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

  cameraAngle(t: number): number {
    if (t <= 0.0 || t >= 1.0) return 0.0;
    // Slow whole-cycle camera twist even at rest (zero at t=0/t=1 loop seam, zero judder)
    const restTwist = 0.068 * osc(t, 2) + 0.028 * osc(t, 3);
    const d = this.descent(t);
    if (d.g <= 0.0 || d.g >= 1.0) return restTwist;
    // Slight plunge torque aligned with the dive's twist, rebounding cleanly back to restTwist at landing
    const n = STAGE_ANGLES.length;
    const twist = STAGE_ANGLES[(d.seg + 1) % n] - STAGE_ANGLES[d.seg % n] - this.zoom.zoneAngle(d.target);
    const sign = twist >= 0 ? 1 : -1;
    const env = Math.sin(Math.PI * d.g);
    const plungeTwist = 0.2 * env * env * (1.0 - 0.55 * d.g);
    const catchRebound = -0.055 * Math.sin(Math.PI * ramp(d.g, 0.58, 1.0)) * d.g;
    return restTwist + sign * (plungeTwist + catchRebound);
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
  ): Xf {
    const [cx, cy] = this.lay.centre;
    const plunge = g > 0.0 && g < 1.0 ? Math.sin(Math.PI * g) : 0.0;
    const judder = plunge * plunge;
    // Microscopic-scale mechanical stage judder during high-velocity portal plunge (zero at holds/seams)
    const jx = judder > 0 ? (hnoise(this.seed, frameIdx, 941) - 0.5) * 2 * 0.016 * judder : 0;
    const jy = judder > 0 ? (hnoise(this.seed, frameIdx, 942) - 0.5) * 2 * 0.016 * judder : 0;
    const jRot = judder > 0 ? (hnoise(this.seed, frameIdx, 943) - 0.5) * 2 * 0.022 * judder : 0;
    const jSc = judder > 0 ? (hnoise(this.seed, frameIdx, 944) - 0.5) * 2 * 0.028 * judder : 0;

    // Exact C1 stiff damped spring catch on Bar 1 Beat 1 driven by incoming log-scale & angular velocity
    const beatsSinceLand = u * SEG_BEATS[seg];
    const bounce = allowBounce && g <= 0.0 ? landingBounce(beatsSinceLand) : 0.0;
    const nStage = STAGE_ANGLES.length;
    const prevSeg = (seg + nStage - 1) % nStage;
    const prevTarget = ROUTE[prevSeg % ROUTE.length];
    const prevTwist =
      STAGE_ANGLES[seg % nStage] - STAGE_ANGLES[prevSeg] - this.zoom.zoneAngle(prevTarget);
    const prevSign = prevTwist >= 0 ? 1 : -1;

    const rot = this.cameraAngle(t) + 0.78 * prevSign * bounce + jRot;
    // Slow whole-cycle camera zoom breathe even in rest
    const restZoom = 1.025 + 0.045 * osc(t, 2) + 0.018 * osc(t, 3);

    // Pure 1:1 Kalman tracking of the intensity-weighted particle center of mass (zero fake gain
    // multiplier or partial pan cap). During the 1-beat dive, rides Zoom's q(g) 1:1 back to centre.
    const kfPt = trackedCentroid ?? this.sampleKalmanTrack(t);
    let panOffX = 0;
    let panOffY = 0;
    let focusPull = 0;
    if (g > 0.0) {
      const qWorld = stageXf.pt(this.zoom.params(g, target).q);
      // Seamless C0 handoff from live Kalman position onto the portal path over the first 12% of the dive
      const portalHand = ramp(g, 0.0, 0.12);
      const px = kfPt[0] + (qWorld[0] - kfPt[0]) * portalHand;
      const py = kfPt[1] + (qWorld[1] - kfPt[1]) * portalHand;
      panOffX = px - cx;
      panOffY = py - cy;
      focusPull = 1.0 - ramp(g, 0.2, 0.92);
    } else {
      // Smoothly engage Kalman tracking after the stiff landing spring rings (exact 0 at b=0 -> seamless seam)
      const landTrackBlend = ramp(beatsSinceLand, 0.35, 1.8);
      panOffX = (kfPt[0] - cx) * landTrackBlend;
      panOffY = (kfPt[1] - cy) * landTrackBlend;
      focusPull = Math.min(1.0, Math.hypot(panOffX, panOffY) / 0.28 + 0.25 * pre);
    }

    const size0 = this.zoom.k * this.zoom.lamRest * Math.tanh(this.zoom.R / this.zoom.lamRest);
    const logZoomSpan = Math.log(this.zoom.R / size0);
    const springScale = Math.exp(logZoomSpan * DIVE_IMPACT_VEL * bounce);
    const sc =
      (restZoom + 0.24 * focusPull + 0.03 * lock * lock * (1 - g) + jSc) * springScale;

    // Physical chamber-wall guard only (never fires on 16:9 ROUTE nodes inside 1.62x overscan,
    // guarantees zero black borders on any aspect ratio or extreme shock).
    const halfViewW = (0.5 * this.lay.aspect * Math.abs(Math.cos(rot)) + 0.5 * Math.abs(Math.sin(rot))) / sc;
    const halfViewH = (0.5 * this.lay.aspect * Math.abs(Math.sin(rot)) + 0.5 * Math.abs(Math.cos(rot))) / sc;
    const maxPanX = Math.max(0, 0.5 * CHAMBER_OVERSCAN * this.lay.aspect - halfViewW - 0.005);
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
    return Xf.affine(cr, -sr, sr, cr, tx, ty);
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
    this.ensureAspect(aspect);
    const t = ((tInput % 1) + 1) % 1;
    const elapsedSec = t * LOOP_SECONDS;
    const inColdBoot = coldBoot && loopCount === 0 && elapsedSec < BOOT_SECONDS;
    const inRelock = relockSec !== undefined && relockSec < BOOT_SECONDS;
    const inBoot = inColdBoot || inRelock;
    const bootG = inRelock
      ? shockGain(relockSec, this.seed + relockNonce * 131, this.gainFlicker)
      : inColdBoot
        ? bootGain(elapsedSec, this.seed, this.gainFlicker)
        : 1.0;
    const textGate =
      inRelock && relockSec < 0.42
        ? 0.0
        : inColdBoot && elapsedSec < 0.65
          ? 0.0
          : inBoot
            ? ramp(bootG, 0.5, 0.85)
            : 1.0;
    const sproutBoot =
      coldBoot && loopCount === 0 ? ramp(elapsedSec, 5.8, 8.2) : 1.0;
    // Phase particles in progressively after the startup rail-flash + quench (0.60s -> 2.60s)
    const bootReveal =
      coldBoot && loopCount === 0 ? ramp(elapsedSec, 0.6, 2.6) : 1.0;

    const { seg, target, u, g, pre, lock } = this.descent(t);
    const domKey = syzygyKey(this.schedule.dominant);
    const domIdx = SYZYGIES.findIndex((s) => syzygyKey(s) === domKey);
    const phaseK = Math.floor(t * PHASES) % PHASES;
    const crossing = this.schedule.crossings[phaseK];
    const crossingEnv = phaseWindow(t, phaseK);
    const crossingLocal = phaseLocal(t, phaseK);
    const rawProg = Math.min(1, Math.max(0, (crossingLocal - 0.1) / 0.6));
    const crossingProg = rawProg * rawProg * (3 - 2 * rawProg);
    const stage = this.stagePose(seg, g);
    const allowBounce = !(coldBoot && loopCount === 0 && seg === 0);
    // Independent camera transform: Kalman-tracks particle mass in rest/crisis, locks on Beat 3, elastic catch on Bar 1
    const cam = this.camera(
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
    const cameraOp = cam.ops[0] as AffineOp;
    const cameraInv = invertAffine(cameraOp);

    // Wormhole radial + angular flow for chamber-space particle advection during the 1-beat dive
    let wormhole: WormholeFlow | null = null;
    if (g > 0.0 && g < 1.0) {
      const dtStep = 1 / (LOOP_SECONDS * 30);
      const tPrev = (((t - dtStep) % 1) + 1) % 1;
      const dPrev = this.descent(tPrev);
      if (dPrev.seg === seg && dPrev.g > 0.0) {
        const prevStage = this.stagePose(seg, dPrev.g);
        const pCur = this.zoom.params(g, target);
        const pPrev = this.zoom.params(dPrev.g, target);
        const qWorld = stage.xf.pt(pCur.q);
        const zoomRatio = Math.max(
          1.0,
          Math.min(1.68, (pCur.z * stage.scale) / Math.max(1e-6, pPrev.z * prevStage.scale)),
        );
        const rotDelta =
          stage.theta +
          this.zoom.childAngle(g, target) -
          (prevStage.theta + this.zoom.childAngle(dPrev.g, target));
        wormhole = {
          x: qWorld[0],
          y: qWorld[1],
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
    const targetPull: TargetPull | null = null;
    let copies = 0;

    const pushText = (
      text: string,
      x: number,
      y: number,
      size: number,
      rgb: RGB,
      alpha: number,
      bold = false,
      anchor: TextAnchor = "left",
      halo = false,
      role?: TextRole,
    ) => {
      const finalAlpha = alpha * textGate;
      if (finalAlpha <= 0.01 || size < 0.003) return;
      let finalSize = size;
      if (role !== undefined) {
        if (size < ROLE_MIN[role]) return;
        if (role === "tiny") return;
        finalSize = ROLE_SIZE[role];
      }
      texts.push({
        text,
        x,
        y,
        size: finalSize,
        rgb,
        alpha: finalAlpha,
        bold,
        anchor,
        halo,
      });
    };

    const flareCurIdx = SYZYGIES.findIndex((s) => current(s) === target);

    const emitWhole = (
      T: Xf,
      alpha: number,
      suppress: number | null,
      depth: number,
      flareTarget: number | null = null,
    ) => {
      const TScreen = T.then(cam);
      const sigma = TScreen.scale(this.lay.centre);
      if (sigma * this.zoom.R < 0.004 || alpha <= 0.01 || depth > 3) return;
      const detail = ramp(sigma, 0.3, 0.65);

      const wholeIndex = wholes.length;
      const dialSpins: number[] = new Array(10).fill(0);
      const zoneLums: number[] = new Array(10).fill(0);
      const zoneScreenR: number[] = new Array(10).fill(0);
      const flareEnv = flareTarget !== null ? pre : 0.0;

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
        const flare = z === flareTarget ? flareEnv : 0.0;
        const kickPulse = Math.pow(1.0 - ((t * LOOP_BEATS) % 1), 5);
        zoneLums[z] =
          0.55 +
          0.25 * breathe +
          0.3 * touched +
          (inDom ? 0.15 : 0.0) +
          0.16 * kickPulse +
          1.25 * flare;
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
        flareCurrentIdx: flareTarget !== null ? flareCurIdx : -1,
        flareEnv,
        dialSpins,
        zoneLums,
        zoneScreenR,
      });

      if (detail > 0) {
        for (const [n, path] of this.lay.gates) {
          const [bx, by] = TScreen.pt(path.at(0.5));
          const br = this.lay.r * 0.42 * sigma;
          pushText(
            String((n * (n + 1)) / 2),
            bx,
            by,
            br * 0.95,
            AMBER,
            alpha * detail,
            true,
            "centre",
            false,
            "gate",
          );
        }
      }

      if (detail > 0 && crossingEnv > 0) {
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
            this.zoom.lensR * TScreen.scale(this.lay.pos[crossing.pair[0]]) * 2.2;
          pushText(
            crossing.name.toLowerCase(),
            mx + px * off,
            my + py * off,
            0.034 * sigma,
            PALE,
            alpha * crossingEnv * detail,
            true,
            "centre",
            true,
            "demon",
          );
        } else {
          const lab = `MESH-${String(crossing.mesh).padStart(2, "0")}  ${crossing.pair[0]}::${crossing.pair[1]}`;
          pushText(
            lab,
            mx,
            my - 0.012 * sigma,
            0.015 * sigma,
            PALE,
            alpha * crossingEnv * detail,
            false,
            "middle",
            true,
            "mesh",
          );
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
        const isFlareTarget = depth === 0 && z === flareTarget && flareEnv > 0.01;
        const lockLevel = isDiveTarget
          ? 1.0
          : isFlareTarget && lock > 0.01
            ? lock
            : undefined;
        if (depth === 0 && (isDiveTarget || (sigma > 0.3 && alpha > 0.3))) {
          zoneAnchors.push({
            zone: z,
            x,
            y,
            r: rs,
            alpha: isDiveTarget ? 1.0 : alpha,
            chamberX: chX,
            chamberY: chY,
            chamberR: chR,
            ...(isDiveTarget ? { diveTarget: true } : {}),
            ...(lockLevel !== undefined ? { lockLevel } : {}),
          });
        }
        const onScreen =
          x + rs > -0.18 && x - rs < aspect + 0.18 && y + rs > -0.18 && y - rs < 1.18;
        if (z !== suppress && rs > 0.014 && onScreen) {
          emitWhole(
            this.zoom.mini(z).then(T),
            0.24 * alpha * ramp(rs, 0.014, 0.032),
            null,
            depth + 1,
          );
        }
      }

      if (depth === 0 && sigma > 0.35 && alpha > 0.45 && textGate > 0.01) {
        const edgeAlpha = alpha * textGate;
        const trim = this.lay.r * 1.08;
        for (const s of SYZYGIES) {
          const [a, b] = s;
          const pa = this.lay.pos[a];
          const pb = this.lay.pos[b];
          const dx = pb[0] - pa[0];
          const dy = pb[1] - pa[1];
          const dist = Math.hypot(dx, dy) || 1;
          const tTrim = Math.min(0.42, trim / dist);
          const p0: Vec2 = [pa[0] + dx * tTrim, pa[1] + dy * tTrim];
          const p1: Vec2 = [pb[0] - dx * tTrim, pb[1] - dy * tTrim];
          graphEdges.push({
            kind: "syzygy",
            zones: [a, b],
            pts: [TScreen.pt(p0), TScreen.pt(p1)],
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
        // Organic activation: post-dive settles with healthy whole-system sprouting; across Bars 2-7
        // non-active zones die away while the active node flourishes openly (Gen 1 -> Gen 4 recursion);
        // on the final crisis beat (lock), the entire fractal crown pulls tightly inward around the
        // active node so the 1-beat dive launches out of that coiled core like an explosion.
        const baseVis = 0.52 * alpha * sproutVisibility(sigma) * sproutBoot;
        if (baseVis > 0.005) {
          const crisisActive = flareTarget !== null ? flareEnv * (1.0 - g) : 0.0;
          const otherAlphaMult = 1.0 - 0.94 * crisisActive;
          const otherSizeMult = 1.0 - 0.58 * crisisActive;
          const targetAlphaMult = 1.0 + 1.65 * crisisActive;
          const targetOrigin = flareTarget !== null ? this.lay.pos[flareTarget] : null;
          // Smooth 4-beat pre-dive coil across Bar 8 (beatsBeforeLaunch 4.0 -> 0.0):
          // stays well below TRACK_R (~1.2 cells/frame) so settled particles glide inward smoothly
          // with zero jerky re-matching, then stays coiled as outer explodes on dive.
          const beatsBeforeLaunch = (SEG_HOLDS[seg] - u) * SEG_BEATS[seg];
          const coil =
            flareTarget !== null
              ? g > 0.0
                ? 1.0
                : Math.pow(ramp(4.0 - beatsBeforeLaunch, 0.0, 4.0), 1.4)
              : 0.0;
          const coilReach = 1.0 - 0.36 * coil;
          const coilRad = 1.0 - 0.16 * coil;

          const extra =
            flareTarget !== null && crisisActive > 0.03
              ? this.garden.crisisSprouts(flareTarget, t, crisisActive)
              : [];
          const allSprouts = extra.length > 0 ? [...sprouts, ...extra] : sprouts;
          const sorted = allSprouts.slice().sort((a, b) => b.u - a.u);

          const pullPt = (p: Vec2, o: Vec2, k: number): Vec2 => [
            o[0] + (p[0] - o[0]) * k,
            o[1] + (p[1] - o[1]) * k,
          ];
          const contractSprout = (sp: Sprout, o: Vec2, k: number, rk: number): Sprout => ({
            ...sp,
            origin: pullPt(sp.origin, o, k),
            ctrl: pullPt(sp.ctrl, o, k),
            end: pullPt(sp.end, o, k),
            centre: pullPt(sp.centre, o, k),
            radius: sp.radius * rk,
          });

          for (const sp of sorted) {
            const isTarget = flareTarget !== null && sp.zone === flareTarget && crisisActive > 0.01;
            const aMult = isTarget ? targetAlphaMult * (1.0 + 0.25 * coil) : otherAlphaMult;
            const sMult = isTarget ? 1.0 : otherSizeMult;
            const vis = baseVis * aMult;
            if (vis <= 0.004) continue;

            const emitTarget = (s: Sprout, detail: boolean, v: number, rScale = 1.0) => {
              const outSp =
                isTarget && targetOrigin !== null && coil > 0.001
                  ? contractSprout(s, targetOrigin, coilReach, coilRad * rScale)
                  : rScale === 1.0
                    ? s
                    : { ...s, radius: s.radius * rScale };
              emitSprout(wholeIndex, TScreen, outSp, detail, v, 1.0);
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
                      1.25,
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
              if (isTarget && crisisActive > 0.2 && b.radius > 0.009) {
                const gen3 = this.garden.buds(
                  b,
                  this.stamp.pos,
                  t,
                  CRISIS_GEN3_CYCLES,
                  1.32,
                  GEN3_BRANCH_ZONES,
                  0.48,
                );
                for (const g3 of gen3) {
                  if (crisisActive > 0.48 && g3.radius > 0.0045) {
                    const gen4 = this.garden.buds(
                      g3,
                      this.stamp.pos,
                      t,
                      CRISIS_GEN4_CYCLES,
                      1.38,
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
        sproutAnchors.push({ zone: sp.zone, x: sx, y: sy, r: screenR, alpha: a });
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

    if (g <= 0.0) {
      emitWhole(stage.xf, 1.0, null, 0, target);
    } else {
      const outerA = 1.0 - ramp(g, 0.35, 0.8);
      if (outerA > 0.01) {
        emitWhole(this.zoom.outer(g, target).then(stage.xf), outerA, target, 0, target);
      } else if (g < 0.96) {
        // Keep the dive-portal anchor alive past outer fade until the inset matching zone takes over
        const outerChamber = this.zoom.outer(g, target).then(stage.xf);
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
      const childA = 0.24 + 0.76 * ramp(g, 0.0, 0.25);
      emitWhole(this.zoom.child(g, target).then(stage.xf), childA, null, 0, null);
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
      const zCur = ROUTE[shownStep % ROUTE.length];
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
          routeParts.push(String(ROUTE[sIdx % ROUTE.length]));
        }
      }
      rawTimeloop = routeParts.join(" > ");
    } else if (!coldBoot || elapsedSec >= 2.5) {
      rawTimeloop = "[?]";
    }

    const timeloopText = rawTimeloop && textGate >= 0.5 ? rawTimeloop : null;
    if (rawTimeloop) {
      pushText(
        rawTimeloop,
        aspect - 0.04,
        0.945,
        0.016,
        AMBER,
        1.0,
        true,
        "right",
        true,
      );
    }

    // Crisis peaks at fever pitch right at lock (g = 0), then the 2-beat dive RESOLVES it cleanly into Beat 1 static hold
    const crisis = pre * (1.0 - g);
    const launchWake = g > 0.0 ? (1.0 - ramp(g, 0.0, 0.32)) * 0.55 : 0.0;
    const turbulence = Math.max(
      crisis * crisis * (1.45 + 0.15 * (seg % ROUTE.length)),
      launchWake,
    );
    const lockPulse = lock >= 0.95 && g < 0.04;
    const agc = this.gainFlicker ? agcGain(t, turbulence, crisis, lockPulse, this.seed) : 1.0;
    const signalGain = inBoot ? bootG : agc;
    const rawFlicker =
      1.0 +
      0.025 * wave(t, 28) -
      (this.gainFlicker && turbulence > 0.2 && hnoise(this.seed, frameIdx, 3) > 0.96 ? 0.04 : 0.0);
    // Keep underlying priority field alive during boot/quench so particles stay structured on the
    // numogram instead of dispersing onto uniform random noise; signalGain gates display output.
    const flicker = rawFlicker * (inBoot ? 1.0 : Math.min(1.0, agc));

    return {
      t,
      frameIdx,
      aspect,
      flicker,
      signalGain,
      bootReveal,
      turbulence,
      inBoot,
      targetPull,
      wormhole,
      cameraOp,
      cameraInv,
      copies,
      dust,
      wholes,
      sprouts: sproutDraws,
      zoneAnchors,
      sproutAnchors,
      graphEdges,
      timeloopText,
      texts,
    };
  }
}
