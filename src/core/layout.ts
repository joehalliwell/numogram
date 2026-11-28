/** Canonical numogram geometry, supporting both landscape (90 deg CCW) and upright portrait. */

import { GATES, SYZYGIES, ZONES, current, syzygy, syzygyKey } from "./model";
import type { Vec2 } from "./types";

const REF: readonly Vec2[] = [
  [422, 1417], // 0
  [415, 912],  // 1
  [622, 427],  // 2
  [290, 230],  // 3
  [118, 667],  // 4
  [195, 552],  // 5
  [455, 220],  // 6
  [710, 545],  // 7
  [427, 1085], // 8
  [418, 1252], // 9
];

const REF_R = 60;
const REF_W = 824;

// Landscape-space bounds (after 90 deg CCW rotation: X = y, Y = REF_W - x).
const LAND_BOUNDS_X: Vec2 = [30, 1477];
const LAND_BOUNDS_Y: Vec2 = [54, 766];

// Upright portrait-space bounds (exact transpose of landscape bounds).
const PORT_BOUNDS_X: Vec2 = [58, 770];
const PORT_BOUNDS_Y: Vec2 = [30, 1477];

const CURRENTS_REF: Record<string, Vec2[][]> = {
  "7:2": [[[666, 486], [520, 560], [380, 555], REF[5]]],
  "5:4": [[[157, 610], [230, 700], [300, 800], REF[1]]],
  "8:1": [[[421, 998], [640, 1000], [730, 800], REF[7]]],
  "6:3": [[[372, 225], [480, 400], [300, 470], REF[3]]],
  "9:0": [[[420, 1335], [560, 1330], [560, 1220], REF[9]]],
};

const GATES_REF: Record<number, Vec2[][]> = {
  1: [[REF[1], [500, 720], [340, 720], REF[1]]],
  2: [[REF[2], [380, 450], [270, 420], REF[3]]],
  3: [[REF[3], [310, 100], [440, 90], REF[6]]],
  4: [[REF[4], [170, 880], [260, 920], REF[1]]],
  5: [
    [REF[5], [110, 250], [150, 30], [400, 45]],
    [[400, 45], [490, 50], [500, 120], REF[6]],
  ],
  6: [[REF[6], [450, 390], [360, 370], REF[3]]],
  7: [[REF[7], [640, 700], [560, 800], REF[1]]],
  8: [[REF[8], [520, 1130], [520, 1200], REF[9]]],
  9: [[REF[9], [330, 1320], [280, 1180], REF[9]]],
};

export function bezier(pts: readonly Vec2[], n = 120): Vec2[] {
  const out: Vec2[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const s = n === 1 ? 0 : i / (n - 1);
    const u = 1 - s;
    if (pts.length === 3) {
      const w0 = u * u;
      const w1 = 2 * u * s;
      const w2 = s * s;
      out[i] = [
        w0 * pts[0][0] + w1 * pts[1][0] + w2 * pts[2][0],
        w0 * pts[0][1] + w1 * pts[1][1] + w2 * pts[2][1],
      ];
    } else {
      const w0 = u * u * u;
      const w1 = 3 * u * u * s;
      const w2 = 3 * u * s * s;
      const w3 = s * s * s;
      out[i] = [
        w0 * pts[0][0] + w1 * pts[1][0] + w2 * pts[2][0] + w3 * pts[3][0],
        w0 * pts[0][1] + w1 * pts[1][1] + w2 * pts[2][1] + w3 * pts[3][1],
      ];
    }
  }
  return out;
}

function trimStart(path: Vec2[], centre: Vec2, r: number): Vec2[] {
  for (let i = 0; i < path.length; i++) {
    if (Math.hypot(path[i][0] - centre[0], path[i][1] - centre[1]) >= r) {
      return path.slice(i);
    }
  }
  return path;
}

function trimEnd(path: Vec2[], centre: Vec2, r: number): Vec2[] {
  let left = -1;
  for (let i = 0; i < path.length; i++) {
    if (Math.hypot(path[i][0] - centre[0], path[i][1] - centre[1]) >= r) {
      left = i;
      break;
    }
  }
  if (left < 0) return path;
  for (let i = left; i < path.length; i++) {
    if (Math.hypot(path[i][0] - centre[0], path[i][1] - centre[1]) < r) {
      return path.slice(0, i);
    }
  }
  return path;
}

export class Path {
  public readonly pts: readonly Vec2[];
  public readonly cum: Float64Array;
  public readonly length: number;

  constructor(pts: readonly Vec2[]) {
    this.pts = pts;
    const cum = new Float64Array(pts.length);
    for (let i = 1; i < pts.length; i++) {
      cum[i] =
        cum[i - 1] +
        Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    }
    this.cum = cum;
    this.length = cum[cum.length - 1] ?? 0;
  }

  at(s: number): Vec2 {
    const d = Math.max(0, Math.min(1, s)) * this.length;
    const cum = this.cum;
    const n = cum.length;
    if (n === 0) return [0, 0];
    if (d <= cum[0]) return [this.pts[0][0], this.pts[0][1]];
    if (d >= cum[n - 1]) return [this.pts[n - 1][0], this.pts[n - 1][1]];
    let lo = 0;
    let hi = n - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] <= d) lo = mid;
      else hi = mid;
    }
    const span = cum[hi] - cum[lo] || 1;
    const f = (d - cum[lo]) / span;
    const a = this.pts[lo];
    const b = this.pts[hi];
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  }

  tangent(s: number): Vec2 {
    const e = 1e-3;
    const a = this.at(Math.max(0, s - e));
    const b = this.at(Math.min(1, s + e));
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const n = Math.hypot(dx, dy) || 1.0;
    return [dx / n, dy / n];
  }

  upto(s: number): Vec2[] {
    const d = Math.max(0, Math.min(1, s)) * this.length;
    const out: Vec2[] = [];
    for (let i = 0; i < this.cum.length && this.cum[i] < d; i++) {
      out.push(this.pts[i]);
    }
    out.push(this.at(s));
    return out;
  }
}

export class Layout {
  public readonly aspect: number;
  public readonly portrait: boolean;
  public readonly s: number;
  public readonly r: number;
  public readonly pos: readonly Vec2[];
  public readonly centre: Vec2;
  public readonly currents = new Map<string, Path>();
  public readonly gates = new Map<number, Path>();
  private readonly refCentre: Vec2;

  constructor(aspect: number, marginX = 0.1, marginY = 0.11) {
    this.aspect = aspect;
    this.portrait = aspect < 1.0;
    const bx = this.portrait ? PORT_BOUNDS_X : LAND_BOUNDS_X;
    const by = this.portrait ? PORT_BOUNDS_Y : LAND_BOUNDS_Y;
    const mx = this.portrait ? Math.min(marginX, aspect * 0.08) : marginX;
    const my = this.portrait ? 0.06 : marginY;
    const spanX = bx[1] - bx[0];
    const spanY = by[1] - by[0];
    this.s = Math.min((aspect - 2 * mx) / spanX, (1 - 2 * my) / spanY);
    this.refCentre = [(bx[0] + bx[1]) / 2, (by[0] + by[1]) / 2];
    this.r = REF_R * this.s * 0.92;
    this.pos = ZONES.map((z) => this.map(REF[z]));
    this.centre = [aspect / 2, 0.5];

    for (const s of SYZYGIES) {
      const key = syzygyKey(s);
      const pts = this.buildSegments(CURRENTS_REF[key]);
      this.currents.set(
        key,
        new Path(trimEnd(pts, this.pos[current(s)], this.r * 1.02)),
      );
    }

    for (let n = 1; n <= 9; n++) {
      const pts = trimStart(this.buildSegments(GATES_REF[n]), this.pos[n], this.r * 1.02);
      this.gates.set(n, new Path(trimEnd(pts, this.pos[GATES[n]], this.r * 1.06)));
    }
  }

  map(p: Vec2): Vec2 {
    const X = this.portrait ? p[0] : p[1];
    const Y = this.portrait ? p[1] : REF_W - p[0];
    return [
      this.aspect / 2 + this.s * (X - this.refCentre[0]),
      0.5 + this.s * (Y - this.refCentre[1]),
    ];
  }

  private buildSegments(segs: Vec2[][]): Vec2[] {
    const out: Vec2[] = [];
    for (const seg of segs) {
      const mapped = seg.map((q) => this.map(q));
      const sampled = bezier(mapped, 160);
      for (const pt of sampled) out.push(pt);
    }
    return out;
  }

  demonPath(pair: readonly [number, number], mesh: number): Path {
    const a = this.pos[pair[0]];
    const b = this.pos[pair[1]];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const nx = -dy;
    const ny = dx;
    const bulge = (0.15 + (0.12 * ((mesh * 7) % 5)) / 4) * (mesh % 2 ? 1 : -1);
    const ctrl: Vec2 = [
      (a[0] + b[0]) / 2 + bulge * nx,
      (a[1] + b[1]) / 2 + bulge * ny,
    ];
    let pts = bezier([a, ctrl, b], 120);
    pts = trimEnd(trimStart(pts, a, this.r * 0.6), b, this.r * 0.6);
    return new Path(pts);
  }

  towardsPartner(z: number): Vec2 {
    const [a, b] = syzygy(z);
    const p = this.pos[z === a ? b : a];
    const dx = p[0] - this.pos[z][0];
    const dy = p[1] - this.pos[z][1];
    const n = Math.hypot(dx, dy) || 1;
    return [dx / n, dy / n];
  }
}
