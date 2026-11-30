import { describe, expect, it } from "vitest";
import { W } from "./support/world";
import { SCORE } from "../src/score";
import { regimeAt } from "../src/core/regime";
import { ROUTE } from "../src/core/droste";
import { SEG_BEATS, LOOP_BEATS, DIVE_BEATS, REGIME_SETTLE_BEATS } from "../src/config";
import {
  technoAcoustic,
} from "../src/audio/pattern";

const starts = SEG_BEATS.reduce<number[]>((a, b) => [...a, a[a.length - 1] + b], [0]);
const loreZone = (seg: number) => ROUTE[(seg + SEG_BEATS.length - 1) % SEG_BEATS.length];

describe("zone environments: keyed by the zone a world lands in", () => {
  it("gives every zone 0-9 its own environment with valid optical material bounds", () => {
    for (let z = 0; z < 10; z++) {
      expect(SCORE.part(z).regime.smear).toBeGreaterThan(0);
      expect(SCORE.part(z).regime.shot).toBeGreaterThan(0);
      expect(SCORE.part(z).regime.sprouts).toBeGreaterThanOrEqual(0);
      expect(SCORE.part(z).regime.pump).toBeGreaterThanOrEqual(0);
    }
  });

  it("gives every part a finite root and a motif with ordered onsets and velocities in (0, 1]", () => {
    for (let z = 0; z < 10; z++) {
      const { root, motif } = SCORE.part(z);
      expect(Number.isFinite(root)).toBe(true);
      expect(motif.length).toBeGreaterThan(0);
      let prev = 0;
      for (const { semis, at, vel } of motif) {
        expect(Number.isFinite(semis)).toBe(true);
        expect(at).toBeGreaterThanOrEqual(prev);
        expect(vel).toBeGreaterThan(0);
        expect(vel).toBeLessThanOrEqual(1);
        prev = at;
      }
    }
  });

  it("keeps every environment's echo and room stable and its air band ordered", () => {
    for (let z = 0; z < 10; z++) {
      const a = SCORE.part(z).acoustic;
      expect(a.echoFeedback).toBeGreaterThanOrEqual(0);
      expect(a.echoFeedback).toBeLessThan(1);
      expect(a.roomDamp).toBeGreaterThanOrEqual(0);
      expect(a.roomDamp).toBeLessThan(1);
      expect(a.lowCutHz).toBeLessThan(a.highCutHz);
      expect(a.wobble).toBeGreaterThanOrEqual(0);
      expect(a.wobble).toBeLessThanOrEqual(1);
    }
  });

  it("colours the non-diegetic rhythm track per zone: its own acoustic, the world's by default, stable", () => {
    for (let z = 0; z < 10; z++) {
      const env = SCORE.part(z);
      const a = technoAcoustic(W(z));
      expect(a).toBe(env.techno ?? env.acoustic);
      expect(a.echoFeedback).toBeLessThan(1);
      expect(a.roomDamp).toBeLessThan(1);
      expect(a.lowCutHz).toBeLessThan(a.highCutHz);
    }
  });

  it("holds the landed zone's material mid-world and only crossfades across the dive", () => {
    for (let s = 0; s < SEG_BEATS.length; s++) {
      const mid = (starts[s] + REGIME_SETTLE_BEATS + 1) / LOOP_BEATS;
      expect(regimeAt(mid, SCORE)).toEqual(SCORE.part(loreZone(s)).regime);
      // A steered world: the material is whatever zone the resolver says it landed in
      expect(regimeAt(mid, SCORE, () => 8)).toEqual(SCORE.part(8).regime);
    }
    // Continuous through each landing (the crossfade spans the dive and the settle)
    for (let s = 0; s < SEG_BEATS.length; s++) {
      const land = starts[s];
      const before = regimeAt(((land - 1e-4 + LOOP_BEATS) % LOOP_BEATS) / LOOP_BEATS, SCORE);
      const after = regimeAt(land / LOOP_BEATS, SCORE);
      expect(Math.abs(before.whorl - after.whorl)).toBeLessThan(1e-2);
      expect(Math.abs(before.speed - after.speed)).toBeLessThan(1e-2);
    }
    expect(DIVE_BEATS).toBeGreaterThan(0);
  });
});
