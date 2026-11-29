import { describe, expect, it } from "vitest";
import { Itinerary } from "../src/core/itinerary";
import { DEATH_DARK_BEATS, DEATH_FADE_BEATS, LOOP_BEATS, LOOP_FRAMES, SEG_BOUNDS, SEG_BEATS, SEG_HOLDS } from "../src/config";
import { BloomScene, wrapPi } from "../src/core/bloom";

/** World 1 steered into a straight-exit world (zone 0); it leaves by its one way out in segment 1's dive. */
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

describe("a straight-exit world's dive does not spin", () => {
  it("no wormhole: the world holds still through the dive beat and dies to black", () => {
    const scene = viaConfined();
    const frames = [];
    for (let t = launch(1) + 0.5 / LOOP_FRAMES; t < SEG_BOUNDS[2]; t += 1 / LOOP_FRAMES) {
      const k = Math.round(t * LOOP_FRAMES);
      frames.push(scene.buildFrame(k / LOOP_FRAMES, k, 16 / 9, 0, false));
    }
    expect(frames.length).toBeGreaterThan(3);
    let prev = Infinity;
    for (const f of frames) {
      expect(f.wormhole?.kind).not.toBe("dive");
      expect(f.signalGain).toBeLessThanOrEqual(1.0);
      expect(f.signalGain).toBeLessThanOrEqual(prev + 1e-12);
      prev = f.signalGain;
    }
    expect(frames[frames.length - 1].signalGain).toBeLessThan(0.1);
    // ...and the landing out of the black is the bang
    const k = Math.round(SEG_BOUNDS[2] * LOOP_FRAMES);
    expect(scene.buildFrame(k / LOOP_FRAMES, k, 16 / 9, 0, false).signalGain).toBeGreaterThan(1.5);
  });

  it("the coil grows smoothly and eases to a stop through the death beat: no stall, no shrink", () => {
    const scene = viaConfined();
    const zoom = (t: number) => {
      const k = Math.round(t * LOOP_FRAMES);
      scene.buildFrame(k / LOOP_FRAMES, k, 16 / 9, 0, false);
      return scene["zoomStageAt"](k / LOOP_FRAMES, k).sceneZoom as number;
    };
    const t0 = launch(1) - 3 / LOOP_BEATS;
    const zs: number[] = [];
    for (let t = t0; t < SEG_BOUNDS[2] - 0.5 / LOOP_FRAMES; t += 1 / LOOP_FRAMES) zs.push(zoom(t));
    for (let i = 1; i < zs.length; i++) expect(zs[i]).toBeGreaterThanOrEqual(zs[i - 1] - 1e-9);
    // eases out: the last steps into the cut are the smallest of the death beat
    const n = zs.length;
    expect(zs[n - 1] - zs[n - 2]).toBeLessThan(0.25 * Math.max(...zs.slice(1).map((z, i) => z - zs[i])));
  });

  it("the world's material holds through the death beat and hands over at the cut", () => {
    const scene = viaConfined();
    const at = (t: number) => {
      const k = Math.round(t * LOOP_FRAMES);
      return scene.buildFrame(k / LOOP_FRAMES, k, 16 / 9, 0, false).regime;
    };
    const before = at(launch(1) - 0.1 / LOOP_BEATS).close;
    expect(at(SEG_BOUNDS[2] - 1 / LOOP_FRAMES).close).toBe(before);
    expect(at(SEG_BOUNDS[2] + 1 / LOOP_FRAMES).close).toBe(at(SEG_BOUNDS[2] + 8 / LOOP_BEATS).close);
  });

  it("dies over DEATH_FADE_BEATS, then holds pure black for DEATH_DARK_BEATS before the cut", () => {
    const scene = viaConfined();
    const gainAt = (beatsBeforeCut: number) => {
      const k = Math.round((SEG_BOUNDS[2] - beatsBeforeCut / LOOP_BEATS) * LOOP_FRAMES);
      return scene.buildFrame(k / LOOP_FRAMES, k, 16 / 9, 0, false).signalGain;
    };
    const darkFrom = DEATH_DARK_BEATS;
    const fadeFrom = DEATH_DARK_BEATS + DEATH_FADE_BEATS;
    for (let b = 0.05; b < darkFrom - 0.05; b += 0.1) expect(gainAt(b)).toBe(0);
    let prev = 0;
    for (let b = darkFrom + 0.05; b < fadeFrom; b += 0.1) {
      const g = gainAt(b);
      expect(g).toBeGreaterThanOrEqual(prev); // brighter the further from the cut
      prev = g;
    }
    expect(gainAt(fadeFrom + 0.5)).toBeGreaterThan(0.9);
  });

  it("an ordinary exit still dives", () => {
    const plain = new BloomScene(0);
    const t = launch(1) + 0.5 / LOOP_BEATS;
    const k = Math.round(t * LOOP_FRAMES);
    expect(plain.buildFrame(k / LOOP_FRAMES, k, 16 / 9, 0, false).wormhole?.kind).toBe("dive");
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
