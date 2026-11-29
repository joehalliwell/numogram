import { describe, expect, it } from "vitest";
import { BloomScene } from "../src/core/bloom";
import { Itinerary } from "../src/core/itinerary";
import { regimeAt } from "../src/core/regime";
import { envOf } from "../src/config";
import { BANG_BEATS, BANG_EXPAND_FROM, EXPAND_FROM, SNOW_RELEASE_BEATS, LOOP_BEATS, LOOP_FRAMES, SEG_BEATS, SEG_BOUNDS, SNOW_CRISIS_DARK, SNOW_GROUND } from "../src/config";
import display from "../src/gpu/shaders/swarm_display.wgsl?raw";
import engine from "../src/gpu/swarmEngine.ts?raw";
import exporter from "../src/export/exporter.ts?raw";
import mainSrc from "../src/main.ts?raw";
import { zoneWhere } from "./zoneFlags";

const SNOW = zoneWhere((e) => e.regime.snow > 0);
const PLAIN = zoneWhere((e) => e.regime.snow === 0 && !e.straight)!;

/** World 1 (segment 1) steered into a snow world; it leaves unsteered. */
function viaSnow(flash = false) {
  const scene = new BloomScene(0, false, flash);
  const it = new Itinerary();
  it.pick(0, SNOW!, 10);
  scene.setItinerary(it);
  return scene;
}
const at = (scene: BloomScene, seg: number, beat: number) => {
  const k = Math.round(((SEG_BOUNDS[seg] * LOOP_BEATS + beat) / LOOP_BEATS) * LOOP_FRAMES) % LOOP_FRAMES;
  return scene.buildFrame(k / LOOP_FRAMES, k, 16 / 9, 0, false);
};

describe.skipIf(SNOW === undefined)("a snow world darkens into its crisis", () => {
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

describe.skipIf(SNOW === undefined)("leaving a snow world is a big bang", () => {
  it("the landing out of darkness releases its overdrive over BANG_BEATS", () => {
    const bang = viaSnow();
    expect(at(bang, 2, 0.5 * BANG_BEATS).signalGain).toBeGreaterThan(1.0);
    expect(at(bang, 2, BANG_BEATS + 0.1).signalGain).toBeCloseTo(1.0, 9);
  });

  it("throws the swarm outward even with FLICKER off, only on the bang landing", () => {
    const bang = viaSnow();
    const plain = new BloomScene(0);
    expect(at(bang, 2, 0.05).kickImpulse).toBeGreaterThan(0);
    expect(at(plain, 2, 0.05).kickImpulse).toBe(0);
  });

  it("a bang bursts the diagram from BANG_EXPAND_FROM instead of EXPAND_FROM", () => {
    class Bang extends BloomScene {
      protected override bangOf(): number {
        return 1;
      }
    }
    class NoBang extends BloomScene {
      protected override bangOf(): number {
        return 0;
      }
    }
    const k = Math.round(SEG_BOUNDS[2] * LOOP_FRAMES) + 1;
    const zb = new Bang(0)["zoomStageAt"](k / LOOP_FRAMES, k).sceneZoom as number;
    const zp = new NoBang(0)["zoomStageAt"](k / LOOP_FRAMES, k).sceneZoom as number;
    expect(zb / zp).toBeCloseTo(BANG_EXPAND_FROM / EXPAND_FROM, 9);
  });

  it("photosensitivity: with FLASH off the bang never reaches the white rail", () => {
    const scene = viaSnow(false);
    for (let k = 0; k < LOOP_FRAMES; k++) {
      expect(scene.buildFrame(k / LOOP_FRAMES, k, 16 / 9, 0, false).signalGain).toBeLessThan(2.0);
    }
  });
});

const STRAIGHT_SNOW = zoneWhere((e) => e.regime.snow > 0 && e.straight === true);

describe("snow and the cut", () => {
  const beatT = (b: number) => b / LOOP_BEATS;
  const land = SEG_BOUNDS[2] * LOOP_BEATS;
  it.skipIf(STRAIGHT_SNOW === undefined)("out of a straight snow world: held to the cut, gone on the cut itself", () => {
    const zoneOf = (s: number) => (s === 1 ? STRAIGHT_SNOW! : PLAIN);
    const snow = envOf(STRAIGHT_SNOW!).regime.snow;
    for (const b of [land - 2, land - 0.5, land - 0.01]) expect(regimeAt(beatT(b), zoneOf).snow).toBe(snow);
    expect(regimeAt(beatT(land), zoneOf).snow).toBe(0);
  });
  it.skipIf(SNOW === undefined)("into a snow world: none before the landing, in within SNOW_RELEASE_BEATS, continuously", () => {
    const zoneOf = (s: number) => (s === 2 ? SNOW! : PLAIN);
    const snow = envOf(SNOW!).regime.snow;
    expect(regimeAt(beatT(land - 0.01), zoneOf).snow).toBe(0);
    expect(regimeAt(beatT(land + SNOW_RELEASE_BEATS), zoneOf).snow).toBe(snow);
    let prev = 0;
    for (let b = land; b <= land + SNOW_RELEASE_BEATS; b += SNOW_RELEASE_BEATS / 20) {
      const x = regimeAt(beatT(b), zoneOf).snow;
      expect(x).toBeGreaterThanOrEqual(prev - 1e-12);
      prev = x;
    }
  });
});
