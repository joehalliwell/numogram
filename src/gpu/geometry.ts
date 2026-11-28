/** Static 2D ribbon/disc/stamp mesh builders for WebGPU scene rendering. */

import type { Stamp } from "../core/bloom";
import type { Layout } from "../core/layout";
import { SYZYGIES, ZONES, syzygyKey } from "../core/model";
import type { Vec2 } from "../core/types";

/**
 * Packed vertex format (8 floats = 32 bytes per vertex):
 *  [0..1] pos (diagram or unit-disc coords)
 *  [2..3] normal/offset (extrusion dir in local coords, scaled by halfWidth in VS)
 *  [4]    u (0..1 along ribbon or radial distance 0..1 for discs)
 *  [5]    v (dash arc-length distance or flag)
 *  [6]    kind / colorGroup (encoded float)
 *  [7]    extra (sub-alpha or node zone id)
 */
export const VERTEX_FLOATS = 8;
export const VERTEX_STRIDE = VERTEX_FLOATS * 4;

export interface MeshRange {
  readonly offset: number; // vertex offset
  readonly count: number;  // vertex count
}

export class VertexBuilder {
  private data: number[] = [];

  get vertexCount(): number {
    return this.data.length / VERTEX_FLOATS;
  }

  pushVertex(
    x: number,
    y: number,
    nx: number,
    ny: number,
    u: number,
    v: number,
    group: number,
    extra: number,
  ): void {
    this.data.push(x, y, nx, ny, u, v, group, extra);
  }

  /** Appends a thickened polyline as triangles (quad per segment). */
  addPolyline(
    pts: readonly Vec2[],
    halfWidthScale: number,
    group: number,
    extra = 1.0,
    closed = false,
  ): void {
    const n = pts.length;
    if (n < 2) return;
    let cum = 0;
    const totalSegs = closed ? n : n - 1;
    for (let i = 0; i < totalSegs; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const len = Math.hypot(dx, dy);
      if (len < 1e-8) continue;
      const nx = (-dy / len) * halfWidthScale;
      const ny = (dx / len) * halfWidthScale;
      const u0 = i / totalSegs;
      const u1 = (i + 1) / totalSegs;
      const d0 = cum;
      const d1 = cum + len;
      cum = d1;

      // Two triangles forming the quad
      this.pushVertex(a[0], a[1], nx, ny, u0, d0, group, extra);
      this.pushVertex(a[0], a[1], -nx, -ny, u0, d0, group, extra);
      this.pushVertex(b[0], b[1], nx, ny, u1, d1, group, extra);

      this.pushVertex(b[0], b[1], nx, ny, u1, d1, group, extra);
      this.pushVertex(a[0], a[1], -nx, -ny, u0, d0, group, extra);
      this.pushVertex(b[0], b[1], -nx, -ny, u1, d1, group, extra);
    }
  }

  /** Appends a filled convex/star polygon around a centre point. */
  addFilledFan(
    centre: Vec2,
    ring: readonly Vec2[],
    group: number,
    extra = 1.0,
  ): void {
    const n = ring.length;
    for (let i = 0; i < n; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % n];
      this.pushVertex(centre[0], centre[1], 0, 0, 0, 0, group, extra);
      this.pushVertex(a[0], a[1], 0, 0, 1, 0, group, extra);
      this.pushVertex(b[0], b[1], 0, 0, 1, 0, group, extra);
    }
  }

  /** Appends a filled disc (u = 0 at centre, u = 1 at rim). */
  addDisc(
    cx: number,
    cy: number,
    r: number,
    segments: number,
    group: number,
    extra = 1.0,
  ): void {
    const ring: Vec2[] = new Array(segments);
    for (let i = 0; i < segments; i++) {
      const th = (i / segments) * Math.PI * 2;
      ring[i] = [cx + Math.cos(th) * r, cy + Math.sin(th) * r];
    }
    this.addFilledFan([cx, cy], ring, group, extra);
  }

  /** Appends a triangle arrowhead. */
  addArrow(
    tip: Vec2,
    tail: Vec2,
    length: number,
    halfW: number,
    group: number,
    extra = 1.0,
  ): void {
    const dx0 = tip[0] - tail[0];
    const dy0 = tip[1] - tail[1];
    const n = Math.hypot(dx0, dy0) || 1;
    const dx = dx0 / n;
    const dy = dy0 / n;
    const bx = tip[0] - dx * length;
    const by = tip[1] - dy * length;
    this.pushVertex(tip[0], tip[1], 0, 0, 1, 0, group, extra);
    this.pushVertex(bx - dy * halfW, by + dx * halfW, 0, 0, 1, 0, group, extra);
    this.pushVertex(bx + dy * halfW, by - dx * halfW, 0, 0, 1, 0, group, extra);
  }

  /** Appends a tapered strip (two opposing edges of equal length). */
  addStrip(
    left: readonly Vec2[],
    right: readonly Vec2[],
    group: number,
    extra = 1.0,
  ): void {
    const n = Math.min(left.length, right.length);
    for (let i = 0; i < n - 1; i++) {
      const u0 = i / (n - 1);
      const u1 = (i + 1) / (n - 1);
      const l0 = left[i];
      const r0 = right[i];
      const l1 = left[i + 1];
      const r1 = right[i + 1];
      this.pushVertex(l0[0], l0[1], 0, 0, u0, 0, group, extra);
      this.pushVertex(r0[0], r0[1], 0, 0, u0, 0, group, extra);
      this.pushVertex(l1[0], l1[1], 0, 0, u1, 0, group, extra);

      this.pushVertex(l1[0], l1[1], 0, 0, u1, 0, group, extra);
      this.pushVertex(r0[0], r0[1], 0, 0, u0, 0, group, extra);
      this.pushVertex(r1[0], r1[1], 0, 0, u1, 0, group, extra);
    }
  }

  toFloat32Array(): Float32Array {
    return new Float32Array(this.data);
  }
}

export interface StampGeometry {
  readonly vertices: Float32Array;
  readonly baseRange: MeshRange; // lens disc + rim (all sprouts & buds)
  readonly midRange: MeshRange;  // syzygy ligaments + currents + zone dials (screenR * h >= 5)
  readonly gateRange: MeshRange; // gates (detail && screenR * h > 40)
}

/**
 * Unit-disc Stamp geometry for GPU-instanced sprouts & buds, split into 3 LOD vertex ranges.
 * Color groups:
 *  0 = lens radial glass fill
 *  1 = lens rim (AMBER * pop)
 *  2 = syzygy ligaments (PALE)
 *  3 = currents (AMBER)
 *  4 = gates (AMBER, detail only)
 *  5 = zone disc fill (AMBER)
 *  6 = zone disc rim (PALE)
 */
export function buildStampGeometry(stamp: Stamp): StampGeometry {
  const vb = new VertexBuilder();
  const mark = (fn: () => void): MeshRange => {
    const offset = vb.vertexCount;
    fn();
    return { offset, count: vb.vertexCount - offset };
  };

  // LOD 0 (base): Lens dark glass fill + rim
  const baseRange = mark(() => {
    vb.addDisc(0, 0, 1.0, 24, 0, 0.9);
    const rimPts: Vec2[] = [];
    for (let i = 0; i < 24; i++) {
      const th = (i / 24) * Math.PI * 2;
      rimPts.push([Math.cos(th), Math.sin(th)]);
    }
    vb.addPolyline(rimPts, 0.022, 1, 0.9, true);
  });

  // LOD 1 (mid): Syzygy ligaments + currents + zone dials
  const midRange = mark(() => {
    for (const [p, q] of stamp.pairs) {
      vb.addPolyline([p, q], 0.018, 2, 0.6, false);
    }
    for (const c of stamp.currents) {
      vb.addPolyline(c, 0.022, 3, 0.7, false);
    }
    for (let z = 0; z < stamp.pos.length; z++) {
      const [zx, zy] = stamp.pos[z];
      const zr = stamp.nodeR[z];
      vb.addDisc(zx, zy, zr, 10, 5, z);
      const zRing: Vec2[] = [];
      for (let i = 0; i < 10; i++) {
        const th = (i / 10) * Math.PI * 2;
        zRing.push([zx + Math.cos(th) * zr, zy + Math.sin(th) * zr]);
      }
      vb.addPolyline(zRing, 0.012, 6, 0.8, true);
    }
  });

  // LOD 2 (gates): detail-only when large on screen
  const gateRange = mark(() => {
    for (const gp of stamp.gates) {
      vb.addPolyline(gp, 0.012, 4, 0.45, false);
    }
  });

  return {
    vertices: vb.toFloat32Array(),
    baseRange,
    midRange,
    gateRange,
  };
}

export interface WholeGeometry {
  readonly vertices: Float32Array;
  readonly capsuleFills: readonly MeshRange[];
  readonly capsuleRims: readonly MeshRange[];
  readonly gatePaths: readonly MeshRange[];
  readonly gateArrows: readonly MeshRange[];
  readonly gateBadgesFill: readonly MeshRange[];
  readonly gateBadgesRim: readonly MeshRange[];
  readonly currentBands: readonly MeshRange[];
  readonly currentArrows: readonly MeshRange[];
  readonly lensGlass: readonly MeshRange[];
  readonly lensRim: readonly MeshRange[];
  readonly lensPointers: readonly MeshRange[];
}

function buildCapsuleRing(a: Vec2, b: Vec2, R: number): Vec2[] {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const base = Math.atan2(ny, nx);
  const pts: Vec2[] = [];
  for (let i = 0; i < 32; i++) {
    const th = base + (i / 31) * Math.PI;
    pts.push([a[0] + R * Math.cos(th), a[1] + R * Math.sin(th)]);
  }
  for (let i = 0; i < 32; i++) {
    const th = base + Math.PI + (i / 31) * Math.PI;
    pts.push([b[0] + R * Math.cos(th), b[1] + R * Math.sin(th)]);
  }
  return pts;
}

export function buildWholeGeometry(lay: Layout, lensR: number): WholeGeometry {
  const vb = new VertexBuilder();
  const mark = (fn: () => void): MeshRange => {
    const offset = vb.vertexCount;
    fn();
    return { offset, count: vb.vertexCount - offset };
  };

  // Syzygy capsules
  const capsuleFills: MeshRange[] = [];
  const capsuleRims: MeshRange[] = [];
  for (const [za, zb] of SYZYGIES) {
    const a = lay.pos[za];
    const b = lay.pos[zb];
    const ring = buildCapsuleRing(a, b, lay.r * 1.22);
    const mid: Vec2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    capsuleFills.push(mark(() => vb.addFilledFan(mid, ring, 0, 1.0)));
    capsuleRims.push(mark(() => vb.addPolyline(ring, 0.0015, 1, 1.0, true)));
  }

  // Gates (1..9)
  const gatePaths: MeshRange[] = [];
  const gateArrows: MeshRange[] = [];
  const gateBadgesFill: MeshRange[] = [];
  const gateBadgesRim: MeshRange[] = [];
  for (let n = 1; n <= 9; n++) {
    const path = lay.gates.get(n)!;
    gatePaths.push(mark(() => vb.addPolyline(path.pts, 0.0014, 2, 1.0, false)));
    const tip = path.pts[path.pts.length - 1];
    const tail = path.pts[Math.max(0, path.pts.length - 4)];
    gateArrows.push(
      mark(() => vb.addArrow(tip, tail, lay.r * 0.35, lay.r * 0.2, 0, 1.0)),
    );
    const [bx, by] = path.at(0.5);
    const br = lay.r * 0.42;
    gateBadgesFill.push(mark(() => vb.addDisc(bx, by, br, 20, 0, 1.0)));
    const bRing: Vec2[] = Array.from({ length: 20 }, (_, i) => {
      const th = (i / 20) * Math.PI * 2;
      return [bx + Math.cos(th) * br, by + Math.sin(th) * br];
    });
    gateBadgesRim.push(mark(() => vb.addPolyline(bRing, 0.0009, 1, 1.0, true)));
  }

  // Currents (5 syzygies)
  const currentBands: MeshRange[] = [];
  const currentArrows: MeshRange[] = [];
  for (const s of SYZYGIES) {
    const path = lay.currents.get(syzygyKey(s))!;
    const head = Math.min(0.45, (lay.r * 0.6) / path.length);
    const steps = 48;
    const left: Vec2[] = [];
    const right: Vec2[] = [];
    for (let i = 0; i < steps; i++) {
      const ss = (i / (steps - 1)) * (1 - head);
      const [px, py] = path.at(ss);
      const [tx, ty] = path.tangent(ss);
      const nx = -ty;
      const ny = tx;
      const hw = (lay.r * (0.5 - 0.2 * ss)) / 2;
      left.push([px + nx * hw, py + ny * hw]);
      right.push([px - nx * hw, py - ny * hw]);
    }
    currentBands.push(mark(() => vb.addStrip(left, right, 3, 1.0)));
    currentArrows.push(
      mark(() =>
        vb.addArrow(
          path.at(1),
          path.at(1 - head),
          lay.r * 0.6,
          lay.r * 0.42,
          0,
          1.0,
        ),
      ),
    );
  }

  // Zone lenses (0..9)
  const lensGlass: MeshRange[] = [];
  const lensRim: MeshRange[] = [];
  const lensPointers: MeshRange[] = [];
  for (const z of ZONES) {
    const [zx, zy] = lay.pos[z];
    lensGlass.push(mark(() => vb.addDisc(zx, zy, lensR, 36, 4, 1.0)));
    const ring: Vec2[] = Array.from({ length: 36 }, (_, i) => {
      const th = (i / 36) * Math.PI * 2;
      return [zx + Math.cos(th) * lensR, zy + Math.sin(th) * lensR];
    });
    lensRim.push(mark(() => vb.addPolyline(ring, 0.0013, 1, 1.0, true)));
    const [ux, uy] = lay.towardsPartner(z);
    const tip: Vec2 = [zx + ux * lensR, zy + uy * lensR];
    lensPointers.push(
      mark(() =>
        vb.addArrow(tip, [zx, zy], lensR * 0.28, lensR * 0.15, 0, 1.0),
      ),
    );
  }

  return {
    vertices: vb.toFloat32Array(),
    capsuleFills,
    capsuleRims,
    gatePaths,
    gateArrows,
    gateBadgesFill,
    gateBadgesRim,
    currentBands,
    currentArrows,
    lensGlass,
    lensRim,
    lensPointers,
  };
}

/** Unit quad strip for instanced quadratic Bezier stems (13 segments = 78 verts). */
export function buildStemTemplate(segments = 13): {
  vertices: Float32Array;
  vertexCount: number;
} {
  const data: number[] = [];
  for (let i = 0; i < segments; i++) {
    const u0 = i / segments;
    const u1 = (i + 1) / segments;
    // (u, side) pairs for 2 triangles
    data.push(u0, -1, u0, 1, u1, -1);
    data.push(u1, -1, u0, 1, u1, 1);
  }
  return {
    vertices: new Float32Array(data),
    vertexCount: segments * 6,
  };
}
