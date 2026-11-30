import { describe, expect, it } from "vitest";
import { BloomScene } from "../src/core/bloom";
import { Itinerary } from "../src/core/itinerary";
import { renderOverlay } from "../src/overlay/overlayRenderer";
import { LOOP_BEATS, LOOP_FRAMES, SEG_BEATS, SEG_BOUNDS } from "../src/config";
import { fixtureScore } from "./support/fixtureScore";

// Zone 4 hides gate labels and rite traces; zone 2 hides the whole analysis; zone 5 sees everything
const SCORE = fixtureScore({ 4: { blind: ["gates", "rites"] }, 2: { blind: ["analysis"] } });

/** Settled body frames of every world, with every world steered into `zone` and full insight. */
function steeredInto(zone: number) {
  const scene = new BloomScene(SCORE, 0);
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
  for (const [zone, hidden] of [[4, true], [5, false]] as const) {
    it(`zone ${zone}: gates and rites ${hidden ? "hidden" : "shown"}`, () => {
      const frames = steeredInto(zone);
      expect(frames.some((f) => f.texts.some((op) => op.role === "gate"))).toBe(!hidden);
      expect(frames.some((f) => f.rite !== null)).toBe(!hidden);
    });
  }
});

describe("a world can blind the whole analysis (blind: analysis)", () => {
  const isHudRole = (r?: string) => r === "counter";
  it("only its own current and its own reticle, never the next zone's; no lore text, no stray detections", () => {
    (globalThis as Record<string, unknown>).Path2D ??= class {
      moveTo() {}
      lineTo() {}
    };
    const zone = 2;
    // One world steered in; it leaves unsteered
    const scene = new BloomScene(SCORE, 0);
    scene.insightStages = [2, 2, 2];
    const itn = new Itinerary();
    itn.pick(0, zone, 10);
    scene.setItinerary(itn);
    const frames = [];
    const start = SEG_BOUNDS[1] * LOOP_BEATS;
    for (let b = start + 6; b < start + SEG_BEATS[1] - 6; b += 0.25) {
      const k = Math.round((b / LOOP_BEATS) * LOOP_FRAMES);
      // The offline camera track follows the lore route: track the live mass (on the active zone) instead
      const a = scene.buildFrame(k / LOOP_FRAMES, k, 16 / 9, 0, false).zoneAnchors.find((z) => z.active)!;
      const mass: [number, number] = [a.chamberX!, a.chamberY!];
      frames.push(scene.buildFrame(k / LOOP_FRAMES, k, 16 / 9, 0, false, undefined, 0, mass));
    }
    let drawn = 0;
    let handedOver = 0;
    for (const f of frames) {
      expect(f.sees).toEqual([zone]);
      for (const e of f.graphEdges) {
        expect(e.kind).toBe("current");
        expect(e.zones).toContain(zone);
      }
      for (const op of f.texts) expect(isHudRole(op.role)).toBe(true);
      const telemetry = {
        total: 0,
        zones: f.zoneAnchors.map((anchor) => ({ anchor, resolved: 400, coverage: 0.9, flying: 0 })),
      } as unknown as Parameters<typeof renderOverlay>[4];
      if (f.zoneAnchors.some((a) => a.active && a.zone !== zone)) handedOver++;
      const observed = renderOverlay(nullCtx(), 1600, 900, f, telemetry, 0, true);
      for (const a of observed) expect(a.zone).toBe(zone); // the next zone's reticle is never drawn
      drawn += observed.length;
    }
    expect(drawn).toBeGreaterThan(0);
    expect(handedOver).toBeGreaterThan(0); // the crisis did hand over: there was a next-zone reticle to hide
  });

  it("other worlds see everything", () => {
    for (const f of steeredInto(5).slice(0, 5)) expect(f.sees).toBeNull();
  });
});

function nullCtx(): CanvasRenderingContext2D {
  return new Proxy({} as Record<string, unknown>, {
    get: (t, k) => (k in t ? t[k as string] : () => undefined),
    set: (t, k, v) => ((t[k as string] = v), true),
  }) as unknown as CanvasRenderingContext2D;
}
