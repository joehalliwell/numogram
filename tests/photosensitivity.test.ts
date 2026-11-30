import { describe, expect, it } from "vitest";
import { BloomScene } from "../src/core/bloom";
import { Itinerary } from "../src/core/itinerary";
import { BOOT_SECONDS, FPS, LOOP_FRAMES, SHOCK_SECONDS } from "../src/config";
import type { Score } from "../src/core/score";
import { fixtureScore, type PartSketch } from "./support/fixtureScore";

/** A score pushing everything that brightens or cuts: heavy pump everywhere, snow on even zones, straight exits on odd. */
function adversarial(): Score {
  const sketches: Record<number, PartSketch> = {};
  for (let z = 0; z < 10; z++) {
    sketches[z] = z % 2 === 0 ? { regime: { pump: 3, snow: 1 } } : { regime: { pump: 3 }, straight: true };
  }
  return fixtureScore(sketches);
}

/** Peak signalGain over every cold-boot, steady-loop and shock-relock frame. */
function peakGain(score: Score, flicker: boolean, steered: boolean): number {
  const A = 16 / 9;
  const N = LOOP_FRAMES;
  const scene = new BloomScene(score, 0, flicker);
  if (steered) {
    const it = new Itinerary();
    for (let w = 0; w < 12; w++) it.pick(w, (w * 3 + 1) % 10, 10);
    scene.setItinerary(it);
  }
  let peak = 0;
  for (let k = 0; k < Math.min(N, Math.ceil(BOOT_SECONDS * FPS) + 5); k++) {
    peak = Math.max(peak, scene.buildFrame(k / N, k, A, 0, true).signalGain);
  }
  for (let k = 0; k < N; k++) peak = Math.max(peak, scene.buildFrame(k / N, k, A, 1, false).signalGain);
  for (let i = 0; i < Math.ceil(SHOCK_SECONDS * FPS) + 5; i++) {
    peak = Math.max(peak, scene.buildFrame(0.5, 720 + i, A, 2, true, i / FPS, 1).signalGain);
  }
  return peak;
}

// signalGain >= 2.0 is the preamp rail: swarm_display.wgsl washes the whole screen toward white
describe("photosensitivity: with FLASH off nothing reaches the white rail, whatever the score", () => {
  it("a plain score, with and without kick flicker", () => {
    for (const flicker of [false, true]) expect(peakGain(fixtureScore(), flicker, false)).toBeLessThan(2.0);
  }, 30_000);

  it("an adversarial score (heavy pump, snow, straight exits), steered through all of it", () => {
    expect(peakGain(adversarial(), true, true)).toBeLessThan(2.0);
  }, 30_000);
});
