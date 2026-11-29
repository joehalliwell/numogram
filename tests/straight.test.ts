import { describe, expect, it } from "vitest";
import { Itinerary } from "../src/core/itinerary";
import { LOOP_BEATS, LOOP_FRAMES, SEG_BOUNDS, SEG_BEATS, SEG_HOLDS } from "../src/config";
import { BloomScene, wrapPi } from "../src/core/bloom";

/** World 1 steered into a confined world (zone 0); it leaves by its one way out in segment 1's dive. */
function viaConfined() {
  const scene = new BloomScene(0);
  const it = new Itinerary();
  it.pick(0, 0, 10);
  scene.setItinerary(it);
  // Live frames register the steered worlds
  for (const s of [0, 1, 2]) {
    const k = Math.round((SEG_BOUNDS[s] + 8 / LOOP_BEATS) * LOOP_FRAMES);
    scene.buildFrame(k / LOOP_FRAMES, k, 16 / 9, 0, false);
  }
  return scene;
}
const launch = (s: number) => SEG_BOUNDS[s] + (SEG_HOLDS[s] * SEG_BEATS[s]) / LOOP_BEATS;

describe("a confined world's one exit is straight: no spin", () => {
  it("no net twist across the dive out of it", () => {
    const scene = viaConfined();
    expect(scene["twistOf"](1) as number).toBeCloseTo(0, 12);
    expect(Math.abs(new BloomScene(0)["twistOf"](1) as number)).toBeGreaterThan(1e-3);
  });

  it("the dive pumps no spin into the camera roll: it barely moves through the dive and after", () => {
    const scene = viaConfined();
    const plain = new BloomScene(0);
    const sweep = (sc: BloomScene) => {
      let travel = 0;
      const t0 = launch(1) - 1 / LOOP_BEATS;
      const t1 = launch(1) + 8 / LOOP_BEATS;
      let prev = sc.rollState(t0).angle;
      for (let t = t0; t <= t1; t += 1 / LOOP_FRAMES) {
        const a = sc.rollState(t).angle;
        travel += Math.abs(wrapPi(a - prev));
        prev = a;
      }
      return travel;
    };
    expect(sweep(scene)).toBeLessThan(0.1 * sweep(plain));
  });

  it("the calm roll rejoins the normal roll before the next dive without a jump", () => {
    const scene = viaConfined();
    for (let t = launch(1); t < launch(2) + 2 / LOOP_FRAMES; t += 1 / LOOP_FRAMES) {
      const step = Math.abs(wrapPi(scene.rollState(t + 1 / LOOP_FRAMES).angle - scene.rollState(t).angle));
      expect(step).toBeLessThan(0.05);
    }
  });
});
