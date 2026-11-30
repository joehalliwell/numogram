import { describe, expect, it } from "vitest";
import { SCORE } from "../src/score";
import { BloomScene } from "../src/core/bloom";
import { regimeAt } from "../src/core/regime";
import { LOOP_BEATS, LOOP_FRAMES, SEG_BOUNDS } from "../src/config";

describe("a world can press the camera in (regime.close)", () => {
  it("close multiplies the chamber-space scene zoom", () => {
    class Closer extends BloomScene {
      protected override closeAt(): number {
        return 1.5;
      }
    }
    const a = new BloomScene(SCORE, 0);
    const b = new Closer(SCORE, 0);
    const t = SEG_BOUNDS[1] + 12 / LOOP_BEATS;
    const k = Math.round(t * LOOP_FRAMES);
    const za = a["zoomStageAt"](t, k).sceneZoom as number;
    const zb = b["zoomStageAt"](t, k).sceneZoom as number;
    expect(zb / za).toBeCloseTo(1.5 / a["closeAt"](t), 9);
  });
  it("close is a regime field, so it crossfades over the dive", () => {
    for (let f = 0; f < 100; f++) expect(regimeAt(f / 100, SCORE).close).toBeGreaterThan(0);
  });
});
