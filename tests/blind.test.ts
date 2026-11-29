import { describe, expect, it } from "vitest";
import { BloomScene } from "../src/core/bloom";
import { Itinerary } from "../src/core/itinerary";
import { renderOverlay } from "../src/overlay/overlayRenderer";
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

describe("a world can blind the whole analysis (blind: analysis)", () => {
  const isHudRole = (r?: string) => r === "counter" || r === "timeloop";
  it("only its own current and its own reticle, never the next zone's; no lore text, no stray detections", () => {
    (globalThis as Record<string, unknown>).Path2D ??= class {
      moveTo() {}
      lineTo() {}
    };
    const zone = [...Array(10).keys()].find((z) => envOf(z).blind?.includes("analysis"));
    expect(zone).toBeDefined();
    // One world steered in; it leaves by its one way out (unsteered)
    const scene = new BloomScene(0);
    scene.insightStages = [2, 2, 2];
    const itn = new Itinerary();
    itn.pick(0, zone!, 10);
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
    const zone = [...Array(10).keys()].find((z) => !envOf(z).blind?.includes("analysis"))!;
    for (const f of steeredInto(zone).slice(0, 5)) expect(f.sees).toBeNull();
  });
});

function nullCtx(): CanvasRenderingContext2D {
  return new Proxy({} as Record<string, unknown>, {
    get: (t, k) => (k in t ? t[k as string] : () => undefined),
    set: (t, k, v) => ((t[k as string] = v), true),
  }) as unknown as CanvasRenderingContext2D;
}
