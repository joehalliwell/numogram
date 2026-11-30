import { describe, expect, it } from "vitest";
import { Itinerary } from "../src/core/itinerary";
import { DEATH_DARK_BEATS, DEATH_FADE_BEATS, DIVE_BEATS, LOOP_BEATS, LOOP_FRAMES, SEG_BOUNDS, SEG_BEATS, SEG_HOLDS } from "../src/config";
import { BloomScene, wrapPi } from "../src/core/bloom";
import { EXITS, exitOf } from "../src/core/exit";
import { fixtureScore } from "./support/fixtureScore";

// Zone 4's world leaves by a drop; every other world by the dive
const DROP = 4;
const SCORE = fixtureScore({ [DROP]: { exit: "drop" } });

/** World 1 steered into a zone (the drop one by default); it leaves unsteered in segment 1's dive. */
function viaConfined(zone = DROP) {
  const scene = new BloomScene(SCORE, 0);
  const it = new Itinerary();
  it.pick(0, zone, 10);
  scene.setItinerary(it);
  // Live frames register the steered worlds
  for (const s of [0, 1, 2]) {
    const k = Math.round((SEG_BOUNDS[s] + 8 / LOOP_BEATS) * LOOP_FRAMES);
    scene.buildFrame(k / LOOP_FRAMES, k, 16 / 9, 0, false);
  }
  return scene;
}
const launch = (s: number) => SEG_BOUNDS[s] + (SEG_HOLDS[s] * SEG_BEATS[s]) / LOOP_BEATS;

describe("the drop: the world dies, dives unseen in the black without spin, then cuts", () => {
  it("dives like any exit (the swarm goes through the singularity), black through the whole dive", () => {
    const scene = viaConfined();
    const frames = [];
    for (let t = launch(1) + 0.5 / LOOP_FRAMES; t < SEG_BOUNDS[2]; t += 1 / LOOP_FRAMES) {
      const k = Math.round(t * LOOP_FRAMES);
      frames.push(scene.buildFrame(k / LOOP_FRAMES, k, 16 / 9, 0, false));
    }
    expect(frames.length).toBeGreaterThan(3);
    for (const f of frames) {
      expect(f.wormhole?.kind).toBe("dive");
      expect(f.signalGain).toBe(0);
    }
    // ...and the next world lights up at the cut
    const k = Math.round(SEG_BOUNDS[2] * LOOP_FRAMES);
    expect(scene.buildFrame(k / LOOP_FRAMES, k, 16 / 9, 0, false).signalGain).toBeGreaterThan(0);
  });

  it("dies over DEATH_FADE_BEATS, then holds pure black for DEATH_DARK_BEATS before the cut", () => {
    const scene = viaConfined();
    const gainAt = (beatsBeforeCut: number) => {
      const k = Math.round((SEG_BOUNDS[2] - beatsBeforeCut / LOOP_BEATS) * LOOP_FRAMES);
      return scene.buildFrame(k / LOOP_FRAMES, k, 16 / 9, 0, false).signalGain;
    };
    const darkFrom = Math.max(DEATH_DARK_BEATS, DIVE_BEATS); // the black always covers the dive
    const fadeFrom = darkFrom + DEATH_FADE_BEATS;
    for (let b = 0.05; b < darkFrom - 0.05; b += 0.1) expect(gainAt(b)).toBe(0);
    let prev = 0;
    for (let b = darkFrom + 0.05; b < fadeFrom; b += 0.1) {
      const g = gainAt(b);
      expect(g).toBeGreaterThanOrEqual(prev); // brighter the further from the cut
      prev = g;
    }
    expect(gainAt(fadeFrom + 0.5)).toBeGreaterThan(gainAt(darkFrom + 0.5 * DEATH_FADE_BEATS)); // the fade starts at fadeFrom
  });

  it("the dive pumps no spin into the camera roll: it barely moves through the dive and after", () => {
    const scene = viaConfined();
    const plain = new BloomScene(SCORE, 0);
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

describe("exits: a world leaves by the exit its part declares, the dive by default", () => {
  it("gives a part with no exit the dive, and a part that names one that exit", () => {
    expect(exitOf(SCORE.part(5))).toBe(EXITS.dive);
    expect(exitOf(SCORE.part(DROP))).toBe(EXITS.drop);
  });

  it("the dive keeps the world alive to the cut", () => {
    for (let b = 0; b < 40; b += 0.25) expect(EXITS.dive.level(b)).toBe(1);
  });
});
