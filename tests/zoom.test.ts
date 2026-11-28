import { describe, expect, it } from "vitest";
import { ROUTE, Xf, Zoom } from "../src/core/droste";
import { Layout } from "../src/core/layout";
import { currentCycle } from "../src/core/model";

const PTS: [number, number][] = [
  [0.3, 0.2],
  [0.9, 0.5],
  [1.5, 0.8],
  [0.88, 0.47],
];

describe("recursive zoom", () => {
  const lay = new Layout(16 / 9);
  const zoom = new Zoom(lay);

  it("follows the Time-Circuit current cycle [7, 5, 1]", () => {
    expect(ROUTE).toEqual(currentCycle(7));
    expect(ROUTE).toEqual([7, 5, 1]);
  });

  it.each(ROUTE)("starts as the resting miniature for zone %i", (n) => {
    const ch = zoom.child(0, n);
    const mini = zoom.mini(n);
    for (const p of PTS) {
      const a = ch.pt(p);
      const b = mini.pt(p);
      expect(a[0]).toBeCloseTo(b[0], 6);
      expect(a[1]).toBeCloseTo(b[1], 6);
    }
  });

  it.each(ROUTE)("ends at the identity for zone %i", (n) => {
    const almost = zoom.child(1 - 1e-9, n);
    const exact = zoom.child(1.0, n);
    for (const p of PTS) {
      expect(almost.pt(p)[0]).toBeCloseTo(p[0], 3);
      expect(almost.pt(p)[1]).toBeCloseTo(p[1], 3);
      expect(exact.pt(p)[0]).toBeCloseTo(p[0], 10);
      expect(exact.pt(p)[1]).toBeCloseTo(p[1], 10);
    }
  });

  it.each([0.0, 0.2, 0.5, 0.8, 0.95])("keeps portal sealed at g = %s", (g) => {
    const n = 5;
    const { q, z } = zoom.params(g, n);
    const ch = zoom.child(g, n);
    let reach = 0;
    for (const path of [...lay.currents.values(), ...lay.gates.values()]) {
      for (const p of path.pts) {
        const tp = ch.pt(p);
        reach = Math.max(reach, Math.hypot(tp[0] - q[0], tp[1] - q[1]));
      }
    }
    for (const p of lay.pos) {
      const tp = ch.pt(p);
      reach = Math.max(
        reach,
        Math.hypot(tp[0] - q[0], tp[1] - q[1]) + zoom.lensR * ch.scale(p),
      );
    }
    expect(reach).toBeLessThanOrEqual(z * zoom.lensR * 1.001);
  });

  it("grows monotonically in scale", () => {
    let prev = 0;
    for (let i = 0; i < 50; i++) {
      const g = (i / 49) * 0.999;
      const sc = zoom.child(g, 7).scale(lay.centre);
      if (i > 0) expect(sc).toBeGreaterThan(prev);
      prev = sc;
    }
  });

  it("reports local rotation accurately via Xf.angle", () => {
    const th = 0.7;
    const rot = Xf.affine(Math.cos(th), -Math.sin(th), Math.sin(th), Math.cos(th), 0, 0);
    expect(rot.angle([0.3, 0.4])).toBeCloseTo(th, 5);
  });

  it("leads zoom with reactive centering while preserving exact endpoints", () => {
    for (const n of ROUTE) {
      const pos = lay.pos[n];
      const totalDist = Math.hypot(zoom.c[0] - pos[0], zoom.c[1] - pos[1]);
      if (totalDist < 1e-4) continue;

      const p0 = zoom.params(0, n);
      expect(p0.q[0]).toBeCloseTo(pos[0], 6);
      expect(p0.q[1]).toBeCloseTo(pos[1], 6);

      const pEarly = zoom.params(0.25, n);
      const moved = Math.hypot(pEarly.q[0] - pos[0], pEarly.q[1] - pos[1]) / totalDist;
      expect(moved).toBeGreaterThan(0.4);
      expect(pEarly.s).toBeLessThan(0.35);

      const p1 = zoom.params(1, n);
      expect(p1.q[0]).toBeCloseTo(zoom.c[0], 6);
      expect(p1.q[1]).toBeCloseTo(zoom.c[1], 6);

      // Curved swoop arc: midpoint q bows laterally off the straight chord from pos to centre
      const pMid = zoom.params(0.35, n);
      const ux = (zoom.c[0] - pos[0]) / totalDist;
      const uy = (zoom.c[1] - pos[1]) / totalDist;
      const vx = pMid.q[0] - pos[0];
      const vy = pMid.q[1] - pos[1];
      const lateral = Math.abs(vx * -uy + vy * ux);
      expect(lateral).toBeGreaterThan(0.015);
    }
  });

  it("cants resting miniatures and rotates to correct orientation as the Droste appears", () => {
    for (const n of ROUTE) {
      const restAngle = zoom.zoneAngle(n);
      expect(Math.abs(restAngle)).toBeGreaterThan(0.35);
      // At g=0, Droste starts at full canted orientation; at g=1, it lands upright (0)
      expect(zoom.childAngle(0, n)).toBeCloseTo(restAngle, 6);
      expect(zoom.childAngle(1, n)).toBeCloseTo(0, 6);
      // Still canted early as the Droste emerges, then actively rotates back through 0 with a damped rebound
      expect(Math.abs(zoom.childAngle(0.3, n))).toBeGreaterThan(Math.abs(restAngle) * 0.5);
      const angles = Array.from({ length: 50 }, (_, i) =>
        zoom.childAngle(0.5 + (i / 49) * 0.5, n),
      );
      const hasOppositeRebound = angles.some((a) => a * restAngle < -0.005);
      expect(hasOppositeRebound).toBe(true);
    }
  });
});
