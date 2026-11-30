import { describe, expect, it } from "vitest";
import { BloomScene } from "../src/core/bloom";
import type { SceneFrame } from "../src/core/types";
import { overlayLocked } from "../src/overlay/glitch";
import { isHud, renderOverlay } from "../src/overlay/overlayRenderer";
import { trackerGeometry } from "../src/overlay/tracker";
import { ACCENT, LOOP_FRAMES } from "../src/config";
import { fixtureScore, type PartSketch } from "./support/fixtureScore";

/** Worlds that take away all they can from the analysis: blind to everything, snowed in or cut straight. */
const sketches: Record<number, PartSketch> = {};
for (let z = 0; z < 10; z++) {
  sketches[z] = { blind: ["gates", "rites", "analysis"], ...(z % 2 === 0 ? { regime: { snow: 1 } } : { straight: true }) };
}

const FRAMES = LOOP_FRAMES;
const scene = new BloomScene(fixtureScore(sketches), 0);
const frames: SceneFrame[] = [];
for (let k = 0; k < FRAMES; k += 2) frames.push(scene.buildFrame(k / FRAMES, k, 16 / 9, 2, false));
const hud = (f: SceneFrame, role: string) => f.texts.filter((op) => op.role === role);

describe("HUD: beat counter and kf crosshair never drop out", () => {
  it("sample covers frames where the analysis has lost lock", () => {
    expect(frames.some((f) => !overlayLocked(f))).toBe(true);
  });

  it("emits the beat counter on every frame, at full strength", () => {
    for (const f of frames) {
      expect(hud(f, "counter")).toHaveLength(1);
      for (const op of hud(f, "counter")) expect(op.alpha).toBe(1);
    }
  });

  it("keeps it through a shock quench and a cold boot", () => {
    const quench = scene.buildFrame(0.5, 720, 16 / 9, 2, true, 0.04, 1);
    expect(quench.texts.every(isHud)).toBe(true);
    expect(hud(quench, "counter")).toHaveLength(1);
    const boot = scene.buildFrame(1.0 / 48, 30, 16 / 9, 0, true);
    expect(hud(boot, "counter")).toHaveLength(1);
  });

  it("keeps the kf crosshair while the analysis has no lock", () => {
    const readout = { pos: [0.8, 0.5] as [number, number], vel: [0, 0] as [number, number], residual: 0.01 };
    for (const f of frames.filter((x) => !overlayLocked(x))) {
      expect(trackerGeometry(f, readout, [])).not.toBeNull();
    }
    expect(trackerGeometry({ ...frames[0], inBoot: true }, readout, [])).not.toBeNull();
  });

  it("draws the HUD text even when the overlay is unlocked", () => {
    (globalThis as Record<string, unknown>).Path2D ??= class {
      moveTo() {}
      lineTo() {}
    };
    const strokes = (f: SceneFrame): number => {
      let n = 0;
      const st: Record<string, unknown> = { strokeStyle: "#000000" };
      const ctx = new Proxy(st, {
        get(t, k) {
          if (k === "stroke") return () => void (t.strokeStyle === ACCENT && n++);
          if (k in t) return t[k as string];
          return () => undefined;
        },
        set(t, k, v) {
          t[k as string] = v;
          return true;
        },
      }) as unknown as CanvasRenderingContext2D;
      renderOverlay(ctx, 1600, 900, f, null, 0, true, null, log);
      return n;
    };
    let log = true;
    const unlocked = frames.find((f) => !overlayLocked(f) && hud(f, "counter")[0]?.text)!;
    const without = { ...unlocked, texts: unlocked.texts.filter((op) => !isHud(op)) };
    expect(strokes(unlocked)).toBeGreaterThan(strokes(without));
    // With the LOG display off, the beat count is not drawn at all
    log = false;
    expect(strokes(unlocked)).toBe(strokes(without));
  });
});
