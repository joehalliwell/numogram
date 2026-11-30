import { describe, expect, it } from "vitest";
import { ZONES, envOf, scoreAcousticOf } from "../src/config";
import { regimeAt } from "../src/core/regime";
import { ROUTE } from "../src/core/droste";
import { SEG_BEATS, LOOP_BEATS, DIVE_BEATS, REGIME_SETTLE_BEATS } from "../src/config";
import {
  entryVoice,
  scoreAcoustic,
  worldAcoustic,
  worldZone,
} from "../src/audio/pattern";

const starts = SEG_BEATS.reduce<number[]>((a, b) => [...a, a[a.length - 1] + b], [0]);
const loreZone = (seg: number) => ROUTE[(seg + SEG_BEATS.length - 1) % SEG_BEATS.length];

describe("zone environments: keyed by the zone a world lands in", () => {
  it("gives every zone 0-9 its own environment with valid optical material bounds", () => {
    for (let z = 0; z < 10; z++) {
      expect(ZONES[z]).toBeDefined();
      expect(envOf(z)).toBe(ZONES[z]);
      expect(ZONES[z].regime.smear).toBeGreaterThan(0);
      expect(ZONES[z].regime.shot).toBeGreaterThan(0);
      expect(ZONES[z].regime.sprouts).toBeGreaterThanOrEqual(0);
      expect(ZONES[z].regime.pump).toBeGreaterThanOrEqual(0);
    }
  });

  it("keeps every environment's echo and room stable and its air band ordered", () => {
    for (let z = 0; z < 10; z++) {
      const a = envOf(z).acoustic;
      expect(a.echoFeedback).toBeGreaterThanOrEqual(0);
      expect(a.echoFeedback).toBeLessThan(1);
      expect(a.roomDamp).toBeGreaterThanOrEqual(0);
      expect(a.roomDamp).toBeLessThan(1);
      expect(a.lowCutHz).toBeLessThan(a.highCutHz);
      expect(a.wobble).toBeGreaterThanOrEqual(0);
      expect(a.wobble).toBeLessThanOrEqual(1);
    }
  });

  it("plays the landed zone's acoustic and voice in the audio, lore or steered", () => {
    for (const b of [1, 20, 40, 70, 90]) {
      expect(worldAcoustic(b)).toBe(envOf(worldZone(b)).acoustic);
      expect(entryVoice(b)).toBe(envOf(worldZone(b)).voice ?? null);
      for (let z = 0; z < 10; z++) {
        expect(worldAcoustic(b, z)).toBe(envOf(z).acoustic);
        expect(entryVoice(b, z)).toBe(envOf(z).voice ?? null);
      }
    }
  });

  it("colours the non-diegetic rhythm track per zone: its own acoustic, the world's by default, stable", () => {
    for (let z = 0; z < 10; z++) {
      const env = envOf(z);
      expect(scoreAcousticOf(z)).toBe(env.score ?? env.acoustic);
      const a = scoreAcousticOf(z);
      expect(a.echoFeedback).toBeLessThan(1);
      expect(a.roomDamp).toBeLessThan(1);
      expect(a.lowCutHz).toBeLessThan(a.highCutHz);
      for (const b of [1, 40, 70]) expect(scoreAcoustic(b, z)).toBe(a);
    }
    for (const b of [1, 40, 70]) expect(scoreAcoustic(b)).toBe(scoreAcousticOf(worldZone(b)));
  });

  it("holds the landed zone's material mid-world and only crossfades across the dive", () => {
    for (let s = 0; s < SEG_BEATS.length; s++) {
      const mid = (starts[s] + REGIME_SETTLE_BEATS + 1) / LOOP_BEATS;
      expect(regimeAt(mid)).toEqual(envOf(loreZone(s)).regime);
      // A steered world: the material is whatever zone the resolver says it landed in
      expect(regimeAt(mid, () => 8)).toEqual(envOf(8).regime);
    }
    // Continuous through each landing (the crossfade spans the dive and the settle)
    for (let s = 0; s < SEG_BEATS.length; s++) {
      const land = starts[s];
      const before = regimeAt(((land - 1e-4 + LOOP_BEATS) % LOOP_BEATS) / LOOP_BEATS);
      const after = regimeAt(land / LOOP_BEATS);
      expect(Math.abs(before.whorl - after.whorl)).toBeLessThan(1e-2);
      expect(Math.abs(before.speed - after.speed)).toBeLessThan(1e-2);
    }
    expect(DIVE_BEATS).toBeGreaterThan(0);
  });
});
