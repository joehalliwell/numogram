import { describe, expect, it } from "vitest";
import { SCORE } from "../src/score";
import { BloomScene } from "../src/core/bloom";
import { activeZoneLore, overlayCase, renderOverlay, reticleLore } from "../src/overlay/overlayRenderer";
import { ACCENT, LOOP_FRAMES } from "../src/config";
import { segment } from "../src/core/text";

/** A canvas stand-in that records the line width of every orange stroke. */
function recordingCtx(): { ctx: CanvasRenderingContext2D; widths: number[] } {
  const widths: number[] = [];
  const state: Record<string, unknown> = { lineWidth: 1, strokeStyle: "#000000" };
  const ctx = new Proxy(state, {
    get(target, key) {
      if (key === "stroke" || key === "strokeRect") {
        return () => {
          if (target.strokeStyle === ACCENT) widths.push(target.lineWidth as number);
        };
      }
      if (key in target) return target[key as string];
      return () => undefined;
    },
    set(target, key, value) {
      target[key as string] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, widths };
}

describe("overlay text case", () => {
  it("lower-cases, turns word hyphens into underscores, and keeps spaces between fields", () => {
    for (const [raw, shown] of [
      ["MESH-30  8::2 nammamad", "mesh_30 8::2 nammamad"],
      ["TIME-CIRCUIT", "time_circuit"],
      ["Gt-36", "gt_36"],
      ["z_7 0.95", "z_7 0.95"],
      ["copy.Z7 0.33", "copy.z7 0.33"],
      ["7 > 5 > [1]", "7 > 5 > [1]"],
      ["rl -12.3 > -4.0", "rl -12.3 > -4.0"],
      ["kf 0.031", "kf 0.031"],
      ["::(:)", "::(:)"],
    ] as const) {
      expect(overlayCase(raw)).toBe(shown);
    }
  });
  it("joins a multi-word field into one segment", () => {
    expect(segment("BLAH blah")).toBe("blah_blah");
    expect(segment("Tentacle Face (Fishy-princess)")).toBe("tentacle_face_(fishy_princess)");
    expect(overlayCase(`MESH-30 8::2 ${segment("BLAH blah")}`)).toBe("mesh_30 8::2 blah_blah");
  });
});

describe("overlay line weight", () => {
  it("draws every orange stroke, text included, as a hairline", () => {
    (globalThis as Record<string, unknown>).Path2D ??= class {
      moveTo() {}
      lineTo() {}
    };
    const scene = new BloomScene(SCORE, 0);
    scene.insightStages = [2, 2, 2]; // lore text on screen too
    const { ctx, widths } = recordingCtx();
    for (const k of [300, 900, 1300]) {
      const frame = scene.buildFrame(k / LOOP_FRAMES, k, 16 / 9, 2, false);
      const telemetry = {
        total: 0,
        zones: frame.zoneAnchors.map((anchor) => ({ anchor, resolved: 400, coverage: 0.9, flying: 0 })),
      } as unknown as Parameters<typeof renderOverlay>[4];
      renderOverlay(ctx, 1600, 900, frame, telemetry, 0, true);
    }
    expect(widths.length).toBeGreaterThan(20);
    expect(new Set(widths)).toEqual(new Set([1]));
  });

  it("shows zone lore only on the active (double-bordered) reticle in the lore insight stage", () => {
    (globalThis as Record<string, unknown>).Path2D ??= class {
      moveTo() {}
      lineTo() {}
    };
    expect(reticleLore(7, true, 2)).toBe(activeZoneLore(7));
    expect(reticleLore(0, true, 2)).toBe(activeZoneLore(0));
    expect(reticleLore(7, false, 2)).toBeNull(); // non-active single-bordered reticle
    expect(reticleLore(7, true, 1)).toBeNull(); // topology stage (not yet lore)
    expect(reticleLore(7, true, 0)).toBeNull(); // detect stage

    // Render pass: active reticle draws extra orange strokes when insight === 2 vs insight === 1
    const scene = new BloomScene(SCORE, 0);
    scene.insightStages = [2, 2, 2];
    const base = scene.buildFrame(0.3, Math.round(0.3 * LOOP_FRAMES), 16 / 9, 2, false);
    const activeOnly = {
      ...base,
      graphEdges: [],
      texts: [],
      rite: null,
      sproutAnchors: [],
      zoneAnchors: base.zoneAnchors.filter((a) => a.active),
    };
    const telem = {
      total: 0,
      zones: activeOnly.zoneAnchors.map((anchor) => ({ anchor, resolved: 400, coverage: 0.9, flying: 0 })),
    } as unknown as Parameters<typeof renderOverlay>[4];
    const rec1 = recordingCtx();
    renderOverlay(rec1.ctx, 1600, 900, { ...activeOnly, insight: 1 }, telem, 0, true);
    const rec2 = recordingCtx();
    renderOverlay(rec2.ctx, 1600, 900, { ...activeOnly, insight: 2 }, telem, 0, true);
    expect(rec2.widths.length).toBeGreaterThan(rec1.widths.length);
  });
});
