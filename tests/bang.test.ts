import { describe, expect, it } from "vitest";
import { BloomScene } from "../src/core/bloom";
import { Itinerary } from "../src/core/itinerary";
import { BANG_BEATS, LOOP_BEATS, LOOP_FRAMES, SEG_BEATS, SEG_BOUNDS, SNOW_CRISIS_DARK, SNOW_GROUND } from "../src/config";
import display from "../src/gpu/shaders/swarm_display.wgsl?raw";
import engine from "../src/gpu/swarmEngine.ts?raw";
import exporter from "../src/export/exporter.ts?raw";
import mainSrc from "../src/main.ts?raw";

/** World 1 (segment 1) steered into the snow world (zone 0); it leaves by its one way out. */
function viaSnow(flash = false) {
  const scene = new BloomScene(0, false, flash);
  const it = new Itinerary();
  it.pick(0, 0, 10);
  scene.setItinerary(it);
  return scene;
}
const at = (scene: BloomScene, seg: number, beat: number) => {
  const k = Math.round(((SEG_BOUNDS[seg] * LOOP_BEATS + beat) / LOOP_BEATS) * LOOP_FRAMES) % LOOP_FRAMES;
  return scene.buildFrame(k / LOOP_FRAMES, k, 16 / 9, 0, false);
};

describe("the snow world darkens into its crisis", () => {
  it("the ground fades as the crisis grows, by SNOW_CRISIS_DARK at full crisis", () => {
    const scene = viaSnow();
    const early = at(scene, 1, 6).snowGround;
    const late = at(scene, 1, SEG_BEATS[1] - 1.5).snowGround;
    expect(early).toBeGreaterThan(late);
    expect(early).toBeLessThanOrEqual(SNOW_GROUND + 1e-9);
    expect(late).toBeGreaterThanOrEqual(SNOW_GROUND * (1 - SNOW_CRISIS_DARK) - 1e-9);
  });

  it("overdrive does not brighten the snow ground, but blackout still darkens it", () => {
    expect(display).toMatch(/min\(\s*g\s*,\s*1\.0\s*\)/);
    expect(engine).toMatch(/options\?\.snowGround/);
    expect(exporter.match(/snowGround:\s*frame\.snowGround/g)?.length).toBe(2);
    expect(mainSrc).toMatch(/snowGround:\s*lastFrame\.snowGround/);
  });
});

describe("leaving the snow world is a big bang", () => {
  it("the landing out of darkness holds its overdrive longer than a normal landing", () => {
    const bang = viaSnow();
    const plain = new BloomScene(0);
    const b = 0.5 * (2 + BANG_BEATS);
    expect(at(bang, 2, b).signalGain).toBeGreaterThan(at(plain, 2, b).signalGain);
  });

  it("throws the swarm outward even with FLICKER off, only on the bang landing", () => {
    const bang = viaSnow();
    const plain = new BloomScene(0);
    expect(at(bang, 2, 0.05).kickImpulse).toBeGreaterThan(0);
    expect(at(plain, 2, 0.05).kickImpulse).toBe(0);
  });

  it("bursts the diagram from smaller than a normal landing", () => {
    const bang = viaSnow();
    const plain = new BloomScene(0);
    const k = Math.round(SEG_BOUNDS[2] * LOOP_FRAMES) + 1;
    bang.buildFrame(k / LOOP_FRAMES, k, 16 / 9, 0, false); // fills in the steered worlds
    const zb = bang["zoomStageAt"](k / LOOP_FRAMES, k).sceneZoom as number;
    const zp = plain["zoomStageAt"](k / LOOP_FRAMES, k).sceneZoom as number;
    expect(zb).toBeLessThan(zp);
  });

  it("photosensitivity: with FLASH off the bang never reaches the white rail", () => {
    const scene = viaSnow(false);
    for (let k = 0; k < LOOP_FRAMES; k++) {
      expect(scene.buildFrame(k / LOOP_FRAMES, k, 16 / 9, 0, false).signalGain).toBeLessThan(2.0);
    }
  });
});
