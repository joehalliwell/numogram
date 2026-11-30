import { describe, expect, it } from "vitest";
import { SCORE } from "../src/score";
import { BloomScene } from "../src/core/bloom";
import { Layout } from "../src/core/layout";
import { DEMONS, GATES, current, syzygy } from "../src/core/model";
import { hopKind, ritePolyline } from "../src/core/rites";
import type { SceneFrame } from "../src/core/types";
import { riteDots, riteHead } from "../src/overlay/overlayRenderer";
import { RITE_DOT_PX } from "../src/config";

describe("rites: the Pandemonium Matrix's rite paths", () => {
  const all = DEMONS.flatMap((d) => d.rites.map((r) => ({ d, r })));

  it("has all 75 rites; eight demons have none", () => {
    expect(all).toHaveLength(75);
    expect(DEMONS.filter((d) => d.rites.length === 0).map((d) => d.name)).toEqual([
      "IXIX", "TCHU", "DJYNXX", "ODDUBB", "MURRUMUR", "UTTUNUL", "UNUNUTTIX", "UNNUTCHI",
    ]);
  });

  it("every rite runs between its demon's two zones", () => {
    for (const { d, r } of all) {
      expect(new Set([r[0], r[r.length - 1]])).toEqual(new Set(d.pair));
    }
  });

  it("every hop is one of the numogram's own edges: syzygy, current or gate", () => {
    const counts = { syzygy: 0, current: 0, gate: 0 };
    for (const { r } of all) {
      for (let i = 1; i < r.length; i++) {
        const k = hopKind(r[i - 1], r[i]);
        expect(k).not.toBeNull();
        counts[k!]++;
        if (k === "syzygy") expect(r[i - 1] + r[i]).toBe(9);
        if (k === "current") expect(r[i]).toBe(current(syzygy(r[i - 1])));
        if (k === "gate") expect(r[i]).toBe(GATES[r[i - 1]]);
      }
    }
    expect(counts).toEqual({ syzygy: 145, current: 85, gate: 51 });
  });

  it("traces along the diagram: from the first zone's centre to the last's, through every zone", () => {
    const lay = new Layout(16 / 9);
    for (const { r } of all) {
      const pts = ritePolyline(lay, r);
      expect(pts[0]).toEqual(lay.pos[r[0]]);
      expect(pts[pts.length - 1]).toEqual(lay.pos[r[r.length - 1]]);
      for (const z of r) expect(pts.some((p) => p[0] === lay.pos[z][0] && p[1] === lay.pos[z][1])).toBe(true);
      expect(pts.length).toBeGreaterThanOrEqual(r.length);
    }
  });
});

describe("rites on screen", () => {
  const scene = new BloomScene(SCORE, 0); // full insight by default in the app; staged here to check gating
  const frames: SceneFrame[] = [];
  for (let k = 0; k < 1440; k += 3) frames.push(scene.buildFrame(k / 1440, k, 16 / 9, 2, false));

  it("shows only in the lore stage, for a crossing demon that has rites, progressing over its window", () => {
    let shown = 0;
    let prev: { idx: number; progress: number } | null = null;
    for (const f of frames) {
      if (!f.rite) continue;
      shown++;
      expect(f.insight).toBe(2);
      expect(f.rite.pts.length).toBeGreaterThan(1);
      expect(f.rite.progress).toBeGreaterThanOrEqual(0);
      expect(f.rite.progress).toBeLessThanOrEqual(1);
      const idx = Math.floor(f.t * 9);
      if (prev && prev.idx === idx) expect(f.rite.progress).toBeGreaterThanOrEqual(prev.progress);
      prev = { idx, progress: f.rite.progress };
    }
    expect(shown).toBeGreaterThan(0);
    for (const f of frames) if (f.insight < 2) expect(f.rite).toBeNull();
  });

  it("draws as 1px dots every RITE_DOT_PX up to the progress, ending at the head", () => {
    const pts: [number, number][] = [
      [0, 0],
      [0.1, 0],
    ];
    const h = 1000; // 0.1 -> 100 px
    const full = riteDots(pts, 1, h);
    expect(full.length).toBe(Math.floor(100 / RITE_DOT_PX) + 1);
    const half = riteDots(pts, 0.5, h);
    expect(half.length).toBe(Math.floor(50 / RITE_DOT_PX) + 1);
    expect(half[half.length - 1][0]).toBeGreaterThan(50 - RITE_DOT_PX);
    expect(riteDots(pts, 0, h).length).toBeLessThanOrEqual(1);
    // the head (the rite being performed) sits exactly at the progress point
    expect(riteHead(pts, 0.5)[0]).toBeCloseTo(0.05, 12);
    expect(riteHead(pts, 1)).toEqual([0.1, 0]);
  });
});
