import { describe, expect, it } from "vitest";
import { BloomScene } from "../src/core/bloom";
import step from "../src/gpu/shaders/swarm_step.wgsl?raw";
import engine from "../src/gpu/swarmEngine.ts?raw";
import { regimeAt } from "../src/core/regime";
import { ROUTE } from "../src/core/droste";
import type { Regime } from "../src/core/types";
import {
  LOOP_BEATS,
  REGIME_SETTLE_BEATS,
  SEG_BEATS,
  envOf,
  LOOP_FRAMES,
  SEG_BOUNDS,
  DIVE_BEATS,
} from "../src/config";

const KEYS: (keyof Regime)[] = ["whorl", "speed", "pull", "spread", "smear", "shot", "sprouts", "pump", "snow", "close"];
const beatT = (b: number) => b / LOOP_BEATS;
const FRAMES = LOOP_FRAMES;
// The lore's worlds: segment s lands in the zone the previous dive passed through
const REGIMES = SEG_BEATS.map((_, s) => envOf(ROUTE[(s + SEG_BEATS.length - 1) % SEG_BEATS.length]).regime);

describe("per-segment regimes: each world is made of a different material", () => {
  it("is held exactly through the body of each segment (Bars 2-7)", () => {
    SEG_BEATS.forEach((len, s) => {
      const start = SEG_BOUNDS[s] * LOOP_BEATS;
      for (const b of [REGIME_SETTLE_BEATS + 0.01, len / 2, len - DIVE_BEATS - 0.01]) {
        expect(regimeAt(beatT(start + b))).toEqual(REGIMES[s]);
      }
    });
  });

  it("differs between segments, including whorl handedness", () => {
    for (let a = 0; a < REGIMES.length; a++) {
      for (let b = a + 1; b < REGIMES.length; b++) {
        expect(KEYS.some((k) => REGIMES[a][k] !== REGIMES[b][k])).toBe(true);
      }
    }
    const signs = new Set(REGIMES.map((r) => Math.sign(r.whorl)));
    expect(signs.size).toBe(2);
  });

  it("is periodic and changes smoothly frame to frame, across every landing and the seam", () => {
    for (const k of KEYS) {
      const span = Math.max(...REGIMES.map((r) => r[k])) - Math.min(...REGIMES.map((r) => r[k]));
      // a smoothstep over SWOOP+SETTLE beats: peak slope 1.5 / window
      const frameBeats = LOOP_BEATS / FRAMES;
      const maxStep = (1.5 * span * frameBeats) / (DIVE_BEATS + REGIME_SETTLE_BEATS) + 1e-9;
      for (let f = 0; f < FRAMES; f++) {
        const a = regimeAt(f / FRAMES)[k];
        const b = regimeAt(((f + 1) % FRAMES) / FRAMES)[k];
        expect(Math.abs(b - a)).toBeLessThanOrEqual(maxStep);
      }
      expect(regimeAt(1)[k]).toBeCloseTo(regimeAt(0)[k], 12);
    }
  });

  it("keeps the crisis suction gentler than the tracking ceiling allows (pull <= 1)", () => {
    for (const r of REGIMES) expect(r.pull).toBeLessThanOrEqual(1);
  });

  it("travels with every scene frame, and scales the crisis suction", () => {
    const scene = new BloomScene(0);
    const ends = SEG_BOUNDS.slice(1).map((x) => x * LOOP_BEATS);
    for (let f = 0; f < FRAMES; f += 7) {
      const t = f / FRAMES;
      const frame = scene.buildFrame(t, f, 16 / 9, 1, false);
      expect(frame.regime).toEqual(regimeAt(t));
      // Bars 2-7 only: the Bar 8 coil (last 3.5 beats + the dive) always restores full suction
      const toEnd = Math.min(...ends.map((e) => e - t * LOOP_BEATS).filter((d) => d >= 0));
      if (frame.targetPull && frame.wormhole === null && toEnd > DIVE_BEATS + 3.5) {
        expect(frame.targetPull.strength).toBeLessThanOrEqual(frame.regime.pull + 1e-9);
      }
    }
  });
});

describe("regimes reach the GPU swarm", () => {
  it("swarm_step.wgsl scales stride by u.speedScale", () => {
    expect(step).toMatch(/speedScale:\s*f32/);
    expect(step).toMatch(/stride\s*\*\s*u\.speedScale/);
  });
  it("swarmEngine writes the regime's whorl, speed, smear and shot into the GPU uniforms", () => {
    expect(engine).toMatch(/f32\[10\]\s*=\s*this\.whorl\s*\*\s*\(options\?\.regime\?\.whorl\s*\?\?\s*1(\.0)?\)/);
    expect(engine).toMatch(/f32\[37\]\s*=\s*options\?\.regime\?\.speed\s*\?\?\s*1(\.0)?/);
    expect(engine).toMatch(/QUANTUM_SMEAR_CELLS\s*\*\s*\(options\?\.regime\?\.smear\s*\?\?\s*1(\.0)?\)/);
    expect(engine).toMatch(/QUANTUM_SHOT_PHOTONS\s*\*\s*\(options\?\.regime\?\.shot\s*\?\?\s*1(\.0)?\)/);
  });
});
