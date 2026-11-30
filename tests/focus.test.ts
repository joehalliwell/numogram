import { describe, expect, it } from "vitest";
import { SCORE } from "../src/score";
import { BloomScene } from "../src/core/bloom";
import { defocusAt, focusHunts } from "../src/core/focus";
import { regimeAt } from "../src/core/regime";
import display from "../src/gpu/shaders/swarm_display.wgsl?raw";
import engine from "../src/gpu/swarmEngine.ts?raw";
import exporter from "../src/export/exporter.ts?raw";
import mainSrc from "../src/main.ts?raw";
import {
  DIVE_BEATS,
  FOCUS_HUNTS,
  FOCUS_HUNT_BEATS,
  FOCUS_HUNT_CELLS,
  LOOP_BEATS,
  LOOP_FRAMES,
  SEG_BEATS,
  SEG_BOUNDS,
} from "../src/config";

const segOf = (t: number) => SEG_BOUNDS.findIndex((b, i) => t >= b && t < SEG_BOUNDS[i + 1]);

describe("focus hunting: the optics lose focus and hunt back", () => {
  for (const seed of [0, 1, 7, 42]) {
    it(`seed ${seed}: the configured number of hunts, one per segment, in Bars 2-7`, () => {
      const hs = focusHunts(seed);
      expect(hs).toHaveLength(FOCUS_HUNTS);
      expect(new Set(hs.map((h) => segOf(h.start))).size).toBe(hs.length);
      for (const h of hs) {
        const s = segOf(h.start);
        expect(h.end - h.start).toBeCloseTo(FOCUS_HUNT_BEATS / LOOP_BEATS, 12);
        expect((h.start - SEG_BOUNDS[s]) * LOOP_BEATS).toBeGreaterThanOrEqual(4);
        expect((h.end - SEG_BOUNDS[s]) * LOOP_BEATS).toBeLessThanOrEqual(SEG_BEATS[s] - 4 - DIVE_BEATS + 1e-9);
      }
    });
  }

  it("is sharp outside a hunt, blurred inside, bounded, continuous and periodic", () => {
    const seed = 0;
    const [h] = focusHunts(seed);
    expect(defocusAt(h.start - 1e-6, seed)).toBe(0);
    expect(defocusAt(h.end + 1e-6, seed)).toBe(0);
    expect(defocusAt(0.5 * (h.start + h.end), seed)).toBeGreaterThan(0);
    expect(defocusAt(0.5 * (h.start + h.end) + 1, seed)).toBe(defocusAt(0.5 * (h.start + h.end), seed));
    let prev = defocusAt(0, seed);
    let peak = 0;
    for (let f = 1; f <= LOOP_FRAMES; f++) {
      const d = defocusAt(f / LOOP_FRAMES, seed);
      expect(d).toBeGreaterThanOrEqual(0);
      expect(Math.abs(d - prev)).toBeLessThan(0.25 * FOCUS_HUNT_CELLS); // a rack, not a cut
      peak = Math.max(peak, d);
      prev = d;
    }
    expect(peak).toBeLessThanOrEqual(FOCUS_HUNT_CELLS + 1e-9);
    expect(peak).toBeGreaterThan(0);
  });

  it("the shader's blur window holds the Gaussian out to 3 sigma at the peak", () => {
    const m = display.match(/const\s+DEFOCUS_WINDOW_CELLS\s*:\s*i32\s*=\s*(\d+)/);
    expect(m).not.toBeNull();
    expect(Number(m![1])).toBeGreaterThanOrEqual(Math.ceil(3 * FOCUS_HUNT_CELLS));
  });

  it("rides the scene frame, so live and export blur alike", () => {
    const scene = new BloomScene(SCORE, 0);
    const [h] = focusHunts(0);
    const t = 0.5 * (h.start + h.end);
    expect(scene.buildFrame(t, Math.round(t * LOOP_FRAMES), 16 / 9, 0, false).defocus).toBe(defocusAt(t, 0));
    expect(engine).toMatch(/options\?\.defocus/);
    expect(exporter.match(/defocus:\s*frame\.defocus/g)?.length).toBe(2);
    expect(mainSrc).toMatch(/defocus:\s*lastFrame\.defocus/);
  });
});

describe("black snow: a world can absorb light instead of emitting it", () => {
  it("snow is a regime field, crossfaded with the rest", () => {
    for (let f = 0; f < 200; f++) expect(typeof regimeAt(f / 200, SCORE).snow).toBe("number");
    expect(engine).toMatch(/options\?\.regime\?\.snow/);
    expect(display).toMatch(/mix\(\s*lvl \* g\s*,/);
  });
});
