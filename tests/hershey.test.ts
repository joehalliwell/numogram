import { describe, expect, it } from "vitest";
import { SCORE } from "../src/score";
import { HERSHEY_CAP, SIMPLEX } from "../src/overlay/hershey";
import { HERSHEY_CAP_EM, layoutHershey } from "../src/overlay/hersheyText";
import { HERSHEY_MONO_ADVANCE } from "../src/config";
import { BloomScene } from "../src/core/bloom";
import { computeReticle } from "../src/overlay/glitch";
import {
  TEXT_SIZE,
  TEXT_LARGE,
  TEXT_MEDIUM,
} from "../src/config";

const bounds = (strokes: readonly (readonly number[])[]) => {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const s of strokes) {
    for (let i = 0; i < s.length; i += 2) {
      x0 = Math.min(x0, s[i]); x1 = Math.max(x1, s[i]);
      y0 = Math.min(y0, s[i + 1]); y1 = Math.max(y1, s[i + 1]);
    }
  }
  return { x0, x1, y0, y1 };
};

describe("Hershey Simplex labels", () => {
  it("covers printable ASCII with well-formed glyphs", () => {
    expect(SIMPLEX).toHaveLength(95);
    for (const [adv, strokes] of SIMPLEX) {
      expect(adv).toBeGreaterThan(0);
      for (const s of strokes) expect(s.length % 2).toBe(0);
    }
    expect(SIMPLEX[0][1]).toHaveLength(0); // space draws nothing
  });

  it("sits capitals on the baseline at the requested cap height, y down", () => {
    const px = 20;
    const { strokes, width } = layoutHershey("E", px, "left", false);
    const b = bounds(strokes);
    const cap = HERSHEY_CAP_EM * px;
    expect(b.y1).toBeCloseTo(0, 6); // baseline
    expect(b.y0).toBeCloseTo(-cap, 6); // cap top above it
    expect(width).toBeCloseTo((SIMPLEX["E".charCodeAt(0) - 32][0] * cap) / HERSHEY_CAP, 6); // proportional: its own advance
    // descenders drop below the baseline
    expect(bounds(layoutHershey("g", px, "left").strokes).y1).toBeGreaterThan(0);
  });

  it("monospaced (the toggle): every character advances one cell and draws inside it", () => {
    const px = 20;
    const k = (HERSHEY_CAP_EM * px) / HERSHEY_CAP;
    const cell = HERSHEY_MONO_ADVANCE * k;
    for (let code = 33; code < 127; code++) {
      const ch = String.fromCharCode(code);
      const { strokes, width } = layoutHershey(ch, px, "left", true);
      expect(width).toBeCloseTo(cell, 9);
      if (strokes.length === 0) continue;
      const b = bounds(strokes);
      expect(b.x0).toBeGreaterThanOrEqual(-1e-9);
      expect(b.x1).toBeLessThanOrEqual(cell + 1e-9);
    }
    expect(layoutHershey("mil 0123", px, "left", true).width).toBeCloseTo(8 * cell, 9);
    expect(layoutHershey("mil", px, "left", false).width).not.toBeCloseTo(3 * cell, 3); // proportional differs
  });

  it("anchors left, middle, right and centre around the given point", () => {
    const px = 16;
    const left = layoutHershey("MESH-36", px, "left");
    const right = layoutHershey("MESH-36", px, "right");
    const mid = layoutHershey("MESH-36", px, "middle");
    const centre = layoutHershey("MESH-36", px, "centre");
    expect(right.width).toBeCloseTo(left.width, 6);
    expect(bounds(right.strokes).x0).toBeCloseTo(bounds(left.strokes).x0 - left.width, 6);
    expect(bounds(mid.strokes).x0).toBeCloseTo(bounds(left.strokes).x0 - left.width / 2, 6);
    const cb = bounds(centre.strokes);
    expect(cb.y0 + cb.y1).toBeCloseTo(0, 6); // capitals/digits vertically centred on the point
  });

  it("advances unknown characters like a space instead of failing", () => {
    const px = 16;
    const a = layoutHershey("7 5", px, "left");
    const b = layoutHershey("7→5", px, "left");
    expect(b.width).toBeCloseTo(a.width, 6);
    expect(b.strokes.length).toBe(a.strokes.length);
  });
  it("uses only two label sizes: large for zone numerals, medium for everything else", () => {
    expect(TEXT_LARGE).toBeGreaterThan(TEXT_MEDIUM);
    expect(TEXT_SIZE.zone).toBe(TEXT_LARGE);
    for (const role of ["gate", "demon", "mesh"] as const) expect(TEXT_SIZE[role]).toBe(TEXT_MEDIUM);
    const ret = computeReticle(
      { zone: 7, x: 0.88, y: 0.5, r: 0.1, alpha: 1.0 },
      16 / 9,
      { conf: 0.95, dropped: false, label: 7, dx: 0, dy: 0, ds: 0, jit: 0 },
    );
    expect(ret!.zoneLabelSize).toBe(TEXT_LARGE);
    const scene = new BloomScene(SCORE, 0);
    const sizes = new Set<number>();
    for (let k = 0; k < 1440; k += 7) {
      for (const op of scene.buildFrame(k / 1440, k, 16 / 9, 1, false).texts) sizes.add(op.size);
    }
    expect(sizes.size).toBeGreaterThan(0);
    for (const sz of sizes) expect([TEXT_LARGE, TEXT_MEDIUM, TEXT_SIZE.counter]).toContain(sz); // the log is the one exception
  });
});
