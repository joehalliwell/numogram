import { describe, expect, it } from "vitest";
import { Layout } from "../src/core/layout";
import { GATES, SYZYGIES, ZONES, current } from "../src/core/model";

const ASPECTS = [16 / 9, 16 / 10, 21 / 9];

function dist(a: readonly [number, number], b: readonly [number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

function nearest(lay: Layout, p: readonly [number, number], k = 1): number[] {
  return [...ZONES]
    .sort((a, b) => dist(p, lay.pos[a]) - dist(p, lay.pos[b]))
    .slice(0, k);
}

describe("layout geometry", () => {
  it.each(ASPECTS)("fits all zones inside frame with margin at aspect %s", (aspect) => {
    const lay = new Layout(aspect);
    for (const z of ZONES) {
      const [x, y] = lay.pos[z];
      expect(x).toBeGreaterThan(lay.r);
      expect(x).toBeLessThan(aspect - lay.r);
      expect(y - lay.r).toBeGreaterThan(0.08);
      expect(y + lay.r).toBeLessThan(0.92);
    }
  });

  it("rotates canonical topology CCW in landscape (Warp left, Plex right)", () => {
    const lay = new Layout(16 / 9);
    const x = (z: number) => lay.pos[z][0];
    expect(Math.max(x(3), x(6))).toBeLessThan(
      Math.min(...[1, 2, 4, 5, 7, 8].map(x)),
    );
    expect(Math.max(...[1, 2, 4, 5, 7, 8].map(x))).toBeLessThan(
      Math.min(x(9), x(0)),
    );
    expect(x(9)).toBeLessThan(x(0));
  });

  it("keeps upright portrait orientation when aspect < 1 and fits inside frame", () => {
    const aspect = 9 / 16;
    const lay = new Layout(aspect);
    expect(lay.portrait).toBe(true);
    for (const z of ZONES) {
      const [x, y] = lay.pos[z];
      expect(x - lay.r).toBeGreaterThan(0.03);
      expect(x + lay.r).toBeLessThan(aspect - 0.03);
      expect(y - lay.r).toBeGreaterThan(0.04);
      expect(y + lay.r).toBeLessThan(0.96);
    }
    // Upright: Warp (3, 6) near top (small y), Plex (9, 0) near bottom (large y).
    expect(Math.max(lay.pos[3][1], lay.pos[6][1])).toBeLessThan(
      Math.min(lay.pos[9][1], lay.pos[0][1]),
    );
  });

  it.each(SYZYGIES)("current %j flows from its syzygy to the zone it names", (a, b) => {
    const s = [a, b] as const;
    const lay = new Layout(16 / 9);
    const path = lay.currents.get(`${a}:${b}`)!;
    expect(new Set(nearest(lay, path.at(0), 2))).toEqual(new Set([a, b]));
    const target = current(s);
    const end = path.at(1);
    expect(nearest(lay, end)).toEqual([target]);
    expect(dist(end, lay.pos[target])).toBeCloseTo(lay.r, 1);
  });

  it.each([1, 2, 3, 4, 5, 6, 7, 8, 9])(
    "gate %i runs from zone to its cumulation",
    (n) => {
      const lay = new Layout(16 / 9);
      const path = lay.gates.get(n)!;
      expect(nearest(lay, path.at(0))).toEqual([n]);
      expect(nearest(lay, path.at(1))).toEqual([GATES[n]]);
      expect(dist(path.at(1), lay.pos[GATES[n]])).toBeCloseTo(lay.r, 1);
    },
  );

  it("omits gate 0", () => {
    expect(new Layout(16 / 9).gates.has(0)).toBe(false);
  });
});
