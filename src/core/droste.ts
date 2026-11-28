/** Recursive Droste zoom transforms (CPU + GPU-serializable XfOp stacks). */

import { Layout } from "./layout";
import { currentCycle } from "./model";
import type { TextRole, Vec2, XfOp } from "./types";

export const ROUTE: readonly number[] = currentCycle(7); // [7, 5, 1]

/** The overlay uses exactly two label sizes (viewport heights): large zone numerals, medium for the rest. */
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

export function ramp(x: number, a: number, b: number): number {
  if (x <= a) return 0.0;
  if (x >= b) return 1.0;
  const u = (x - a) / (b - a);
  return u * u * (3 - 2 * u);
}

export function fishPt(vx: number, vy: number, lam: number): Vec2 {
  if (!Number.isFinite(lam)) return [vx, vy];
  const r = Math.hypot(vx, vy);
  if (r <= 1e-12) return [vx, vy];
  const factor = (lam * Math.tanh(r / lam)) / r;
  return [vx * factor, vy * factor];
}

export function applyXfOp(op: XfOp, x: number, y: number): Vec2 {
  if (op.kind === "affine") {
    return [op.m00 * x + op.m01 * y + op.tx, op.m10 * x + op.m11 * y + op.ty];
  }
  const [fx, fy] = fishPt(x - op.cx, y - op.cy, op.lam);
  return [op.qx + op.s * fx, op.qy + op.s * fy];
}

export class Xf {
  public readonly ops: readonly XfOp[];

  constructor(ops: readonly XfOp[]) {
    this.ops = ops;
  }

  static affine(
    m00: number,
    m01: number,
    m10: number,
    m11: number,
    tx: number,
    ty: number,
  ): Xf {
    return new Xf([{ kind: "affine", m00, m01, m10, m11, tx, ty }]);
  }

  static rotAround(cx: number, cy: number, theta: number): Xf {
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    return Xf.affine(
      c,
      -s,
      s,
      c,
      cx - (c * cx - s * cy),
      cy - (s * cx + c * cy),
    );
  }

  static fish(
    cx: number,
    cy: number,
    qx: number,
    qy: number,
    s: number,
    lam: number,
  ): Xf {
    return new Xf([{ kind: "fish", cx, cy, qx, qy, s, lam }]);
  }

  then(other: Xf): Xf {
    // Collapse adjacent affine transforms into a single op so GPU WholeXf stays strictly <= 4 ops
    const merged: XfOp[] = [...this.ops];
    for (const op of other.ops) {
      const prev = merged[merged.length - 1];
      if (prev && prev.kind === "affine" && op.kind === "affine") {
        merged[merged.length - 1] = {
          kind: "affine",
          m00: op.m00 * prev.m00 + op.m01 * prev.m10,
          m01: op.m00 * prev.m01 + op.m01 * prev.m11,
          tx: op.m00 * prev.tx + op.m01 * prev.ty + op.tx,
          m10: op.m10 * prev.m00 + op.m11 * prev.m10,
          m11: op.m10 * prev.m01 + op.m11 * prev.m11,
          ty: op.m10 * prev.tx + op.m11 * prev.ty + op.ty,
        };
      } else {
        merged.push(op);
      }
    }
    return new Xf(merged);
  }

  pt(p: Vec2): Vec2 {
    let x = p[0];
    let y = p[1];
    for (let i = 0; i < this.ops.length; i++) {
      const next = applyXfOp(this.ops[i], x, y);
      x = next[0];
      y = next[1];
    }
    return [x, y];
  }

  angle(p: Vec2, eps = 1e-4): number {
    const q0 = this.pt(p);
    const q1 = this.pt([p[0] + eps, p[1]]);
    return Math.atan2(q1[1] - q0[1], q1[0] - q0[0]);
  }

  scale(p: Vec2, eps = 1e-4): number {
    const q0 = this.pt(p);
    const qx = this.pt([p[0] + eps, p[1]]);
    const qy = this.pt([p[0], p[1] + eps]);
    const sx = Math.hypot(qx[0] - q0[0], qx[1] - q0[1]);
    const sy = Math.hypot(qy[0] - q0[0], qy[1] - q0[1]);
    return (sx + sy) / (2 * eps);
  }
}

export interface ZoomParams {
  readonly q: Vec2;
  readonly s: number;
  readonly lam: number;
  readonly z: number;
}

// Natural resting cant angles (radians) for the Droste miniature inside each zone (0..9).
// ROUTE zones (7, 5, 1) sit ~36 deg shy of the next segment's stage orientation so each dive
// delivers genuine orientation variety with a crisp, consistent slight twist (~0.62 rad).
const ZONE_CANT_ANGLES: readonly number[] = [
  0.62,  // 0
  1.02,  // 1 (ROUTE: seg 2 -> 0, twist -0.62 rad)
  -0.68, // 2
  0.56,  // 3
  -0.74, // 4
  -2.48, // 5 (ROUTE: seg 1 -> 2, twist -0.64 rad)
  0.64,  // 6
  2.10,  // 7 (ROUTE: seg 0 -> 1, twist +0.62 rad)
  -0.60, // 8
  0.52,  // 9
];

/** Shared orientation-slew curve with damped catch rebound (0 at g=0, 1 at g=1). */
export function diveAngleProgress(g: number): number {
  if (g <= 0.0) return 0.0;
  if (g >= 1.0) return 1.0;
  const corr = ramp(g, 0.28, 0.84);
  const rebound = -0.11 * Math.sin(Math.PI * ramp(g, 0.66, 1.0));
  return corr - rebound;
}

export class Zoom {
  public readonly lay: Layout;
  public readonly c: Vec2;
  public readonly lensR: number;
  public readonly R: number;
  public readonly lamRest: number;
  public readonly k: number;

  constructor(lay: Layout) {
    this.lay = lay;
    this.c = [lay.centre[0], lay.centre[1]];
    this.lensR = lay.r * 0.92;
    let maxDist = 0;
    for (const p of lay.pos) {
      maxDist = Math.max(maxDist, Math.hypot(p[0] - this.c[0], p[1] - this.c[1]));
    }
    for (const path of [...lay.currents.values(), ...lay.gates.values()]) {
      for (const p of path.pts) {
        maxDist = Math.max(maxDist, Math.hypot(p[0] - this.c[0], p[1] - this.c[1]));
      }
    }
    this.R = maxDist + lay.r;
    this.lamRest = this.R / 2;
    this.k = this.lensR / this.lamRest;
  }

  zoneAngle(n: number): number {
    return ZONE_CANT_ANGLES[n] ?? 0.55;
  }

  /** Remaining cant angle of the emerging Droste: holds canted early, then slews briskly to 0 with damped rebound. */
  childAngle(g: number, n: number): number {
    const rest = this.zoneAngle(n);
    if (g <= 0.0) return rest;
    if (g >= 1.0) return 0.0;
    return rest * (1.0 - diveAngleProgress(g));
  }

  mini(n: number): Xf {
    const pos = this.lay.pos[n];
    const base = Xf.fish(this.c[0], this.c[1], pos[0], pos[1], this.k, this.lamRest);
    return base.then(Xf.rotAround(pos[0], pos[1], this.zoneAngle(n)));
  }

  params(g: number, n: number): ZoomParams {
    const pos = this.lay.pos[n];
    if (g >= 1.0) {
      return { q: this.c, s: 1.0, lam: Infinity, z: Infinity };
    }
    const size0 = this.k * this.lamRest * Math.tanh(this.R / this.lamRest);
    const size = size0 * Math.pow(this.R / size0, g);
    const lam = this.lamRest / (1.0 - g);
    const s = size / (lam * Math.tanh(this.R / lam));
    // Curved banking swoop: pan leads zoom along a sweeping lateral arc coupled to the Droste's cant
    // (exact endpoints: q(0) = pos, q(1) = centre; portal seal unaffected by q).
    const panBase = 1.0 - Math.pow(1.0 - g, 2.2);
    const overshoot = 0.025 * Math.sin(Math.PI * ramp(g, 0.5, 1.0));
    const frac = panBase + overshoot;
    const dx = this.c[0] - pos[0];
    const dy = this.c[1] - pos[1];
    const arcSign = this.zoneAngle(n) >= 0 ? 1 : -1;
    const arc = 0.34 * Math.sin(Math.PI * Math.min(1, panBase)) * arcSign;
    const q: Vec2 = [
      pos[0] + dx * frac - dy * arc,
      pos[1] + dy * frac + dx * arc,
    ];
    return { q, s, lam, z: size / size0 };
  }

  child(g: number, n: number): Xf {
    const { q, s, lam } = this.params(g, n);
    const base = Xf.fish(this.c[0], this.c[1], q[0], q[1], s, lam);
    const ang = this.childAngle(g, n);
    return Math.abs(ang) > 1e-9 ? base.then(Xf.rotAround(q[0], q[1], ang)) : base;
  }

  outer(g: number, n: number): Xf {
    const { q, z } = this.params(g, n);
    const pos = this.lay.pos[n];
    const scaleXf = Xf.affine(z, 0, 0, z, q[0] - z * pos[0], q[1] - z * pos[1]);
    // Rotate outer rigidly alongside the Droste as the camera corrects orientation
    const corrDelta = this.childAngle(g, n) - this.zoneAngle(n);
    return Math.abs(corrDelta) > 1e-9
      ? scaleXf.then(Xf.rotAround(q[0], q[1], corrDelta))
      : scaleXf;
  }
}
