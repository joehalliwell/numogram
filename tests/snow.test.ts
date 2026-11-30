import { describe, expect, it } from "vitest";
import { BloomScene } from "../src/core/bloom";
import { Itinerary } from "../src/core/itinerary";
import { regimeAt } from "../src/core/regime";
import { LOOP_BEATS, LOOP_FRAMES, SEG_BEATS, SEG_BOUNDS, SNOW_CRISIS_DARK, SNOW_GROUND, SNOW_RELEASE_BEATS } from "../src/config";
import display from "../src/gpu/shaders/swarm_display.wgsl?raw";
import engine from "../src/gpu/swarmEngine.ts?raw";
import exporter from "../src/export/exporter.ts?raw";
import mainSrc from "../src/main.ts?raw";
import { fixtureScore } from "./support/fixtureScore";

// Zone 3 is a snow world; zone 6 a snow world with straight exits; zone 5 plain
const SNOW = 3;
const STRAIGHT_SNOW = 6;
const PLAIN = 5;
const SCORE = fixtureScore({ [SNOW]: { regime: { snow: 1 } }, [STRAIGHT_SNOW]: { regime: { snow: 1 }, straight: true } });

/** World 1 (segment 1) steered into the snow world; it leaves unsteered. */
function viaSnow(flash = false) {
  const scene = new BloomScene(SCORE, 0, false, flash);
  const it = new Itinerary();
  it.pick(0, SNOW, 10);
  scene.setItinerary(it);
  return scene;
}
const at = (scene: BloomScene, seg: number, beat: number) => {
  const k = Math.round(((SEG_BOUNDS[seg] * LOOP_BEATS + beat) / LOOP_BEATS) * LOOP_FRAMES) % LOOP_FRAMES;
  return scene.buildFrame(k / LOOP_FRAMES, k, 16 / 9, 0, false);
};

describe("a snow world darkens into its crisis", () => {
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

describe("snow and the cut", () => {
  const beatT = (b: number) => b / LOOP_BEATS;
  const land = SEG_BOUNDS[2] * LOOP_BEATS;
  it("out of a straight snow world: held to the cut, gone on the cut itself", () => {
    const zoneOf = (s: number) => (s === 1 ? STRAIGHT_SNOW : PLAIN);
    for (const b of [land - 2, land - 0.5, land - 0.01]) expect(regimeAt(beatT(b), SCORE, zoneOf).snow).toBe(1);
    expect(regimeAt(beatT(land), SCORE, zoneOf).snow).toBe(0);
  });

  it("into a snow world: none before the landing, in within SNOW_RELEASE_BEATS, continuously", () => {
    const zoneOf = (s: number) => (s === 2 ? SNOW : PLAIN);
    expect(regimeAt(beatT(land - 0.01), SCORE, zoneOf).snow).toBe(0);
    expect(regimeAt(beatT(land + SNOW_RELEASE_BEATS), SCORE, zoneOf).snow).toBe(1);
    let prev = 0;
    for (let b = land; b <= land + SNOW_RELEASE_BEATS; b += SNOW_RELEASE_BEATS / 20) {
      const x = regimeAt(beatT(b), SCORE, zoneOf).snow;
      expect(x).toBeGreaterThanOrEqual(prev - 1e-12);
      prev = x;
    }
  });
});
