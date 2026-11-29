import { describe, expect, it } from "vitest";
import { BloomScene } from "../src/core/bloom";
import { linkedZones, pickAllowed } from "../src/core/itinerary";
import { regimeAt } from "../src/core/regime";
import { LOOP_BEATS, LOOP_FRAMES, SEG_BOUNDS, envOf } from "../src/config";

describe("a confined world has only its numogram links as ways out (ZoneEnv.confined)", () => {
  for (let landed = 0; landed < 10; landed++) {
    it(`zone ${landed}`, () => {
      for (let zone = 0; zone < 10; zone++) {
        const want = envOf(landed).confined ? linkedZones(landed).includes(zone) : true;
        expect(pickAllowed(landed, zone)).toBe(want);
      }
    });
  }
  it("zone 0 is confined, with exactly one way out", () => {
    expect(envOf(0).confined).toBe(true);
    expect(linkedZones(0)).toHaveLength(1);
  });
});

describe("a world can press the camera in (regime.close)", () => {
  it("close multiplies the chamber-space scene zoom", () => {
    class Closer extends BloomScene {
      protected override closeAt(): number {
        return 1.5;
      }
    }
    const a = new BloomScene(0);
    const b = new Closer(0);
    const t = SEG_BOUNDS[1] + 12 / LOOP_BEATS;
    const k = Math.round(t * LOOP_FRAMES);
    const za = a["zoomStageAt"](t, k).sceneZoom as number;
    const zb = b["zoomStageAt"](t, k).sceneZoom as number;
    expect(zb / za).toBeCloseTo(1.5 / a["closeAt"](t), 9);
  });
  it("close is a regime field, so it crossfades over the dive", () => {
    for (let f = 0; f < 100; f++) expect(regimeAt(f / 100).close).toBeGreaterThan(0);
  });
});
