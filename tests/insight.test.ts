import { describe, expect, it } from "vitest";
import { SCORE } from "../src/score";
import { BloomScene } from "../src/core/bloom";
import type { SceneFrame } from "../src/core/types";
import { INSIGHT_STAGES, LOOP_BEATS, SEG_BEATS, SEG_BOUNDS, LOOP_FRAMES } from "../src/config";

const FRAMES = LOOP_FRAMES;
const LORE = new Set(["gate", "demon", "mesh"]);

/** Frames across the settled body of segment s (Bar 1 emergence done, before the Bar 8 coil). */
function body(scene: BloomScene, s: number): SceneFrame[] {
  const out: SceneFrame[] = [];
  const start = SEG_BOUNDS[s] * LOOP_BEATS;
  for (let b = start + 6; b < start + SEG_BEATS[s] - 6; b += 0.5) {
    const k = Math.round((b / LOOP_BEATS) * FRAMES);
    out.push(scene.buildFrame(k / FRAMES, k, 16 / 9, 2, false));
  }
  return out;
}
const lore = (f: SceneFrame) => f.texts.filter((op) => op.role && LORE.has(op.role));
const segOf = (stage: number) => INSIGHT_STAGES.indexOf(stage as 0 | 1 | 2);

describe("the analysis builds its hypothesis across the loop", () => {
  const scene = new BloomScene(SCORE, 0);

  it("stages detect -> topology -> lore, one per segment, and only resets at the seam", () => {
    expect([...INSIGHT_STAGES]).toEqual([0, 1, 2]);
    let prev = -1;
    for (let k = 0; k < FRAMES; k += 5) {
      const f = scene.buildFrame(k / FRAMES, k, 16 / 9, 2, false);
      expect(f.insight).toBeGreaterThanOrEqual(prev);
      prev = f.insight;
    }
    SEG_BEATS.forEach((_, s) => {
      for (const f of body(scene, s)) expect(f.insight).toBe(INSIGHT_STAGES[s]);
    });
  });

  it("detect: reticles only, no topology and no lore", () => {
    for (const f of body(scene, segOf(0))) {
      expect(f.graphEdges).toHaveLength(0);
      expect(lore(f)).toHaveLength(0);
      expect(f.zoneAnchors.length).toBeGreaterThan(0);
    }
  });

  it("topology: true syzygies and currents, plus one confident wrong chord (sums to 10), no lore", () => {
    let sawEdges = false;
    for (const f of body(scene, segOf(1))) {
      expect(lore(f)).toHaveLength(0);
      if (f.graphEdges.length === 0) continue;
      sawEdges = true;
      const syz = f.graphEdges.filter((e) => e.kind === "syzygy");
      const wrong = syz.filter((e) => e.hypothesis);
      expect(wrong).toHaveLength(1);
      expect(wrong[0].zones[0] + wrong[0].zones[1]).toBe(10);
      for (const e of syz.filter((e) => !e.hypothesis)) expect(e.zones[0] + e.zones[1]).toBe(9);
      expect(f.graphEdges.filter((e) => e.kind === "current")).toHaveLength(5);
    }
    expect(sawEdges).toBe(true);
  });

  it("lore: gates, demons and mesh crossings appear; the wrong chord is withdrawn", () => {
    const frames = body(scene, segOf(2));
    expect(frames.some((f) => lore(f).some((op) => op.role === "gate"))).toBe(true);
    expect(frames.some((f) => f.graphEdges.length >= 10)).toBe(true);
    for (const f of frames) expect(f.graphEdges.some((e) => e.hypothesis)).toBe(false);
  });
});
