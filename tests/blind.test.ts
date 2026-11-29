import { describe, expect, it } from "vitest";
import { BloomScene } from "../src/core/bloom";
import { Itinerary } from "../src/core/itinerary";
import { LOOP_BEATS, LOOP_FRAMES, SEG_BEATS, SEG_BOUNDS, envOf } from "../src/config";

/** Settled body frames of every world, with every world steered into `zone` and full insight. */
function steeredInto(zone: number) {
  const scene = new BloomScene(0);
  scene.insightStages = [2, 2, 2];
  const it = new Itinerary();
  for (let w = 0; w < 12; w++) it.pick(w, zone, 10);
  scene.setItinerary(it);
  const frames = [];
  for (let s = 0; s < SEG_BEATS.length; s++) {
    const start = SEG_BOUNDS[s] * LOOP_BEATS;
    for (let b = start + 6; b < start + SEG_BEATS[s] - 6; b += 0.25) {
      const k = Math.round((b / LOOP_BEATS) * LOOP_FRAMES);
      frames.push(scene.buildFrame(k / LOOP_FRAMES, k, 16 / 9, 2, false));
    }
  }
  return frames;
}

describe("a world can blind the analysis to parts of the lore (ZoneEnv.blind)", () => {
  for (let zone = 0; zone < 10; zone++) {
    const blind = envOf(zone).blind ?? [];
    it(`zone ${zone}: gates ${blind.includes("gates") ? "hidden" : "shown"}, rites ${blind.includes("rites") ? "hidden" : "shown"}`, () => {
      const frames = steeredInto(zone);
      const gates = frames.some((f) => f.texts.some((op) => op.role === "gate"));
      const rites = frames.some((f) => f.rite !== null);
      expect(gates).toBe(!blind.includes("gates"));
      expect(rites).toBe(!blind.includes("rites"));
    });
  }

  it("zone 0 has something to be blind to", () => {
    expect(envOf(0).blind?.length ?? 0).toBeGreaterThan(0);
  });
});
