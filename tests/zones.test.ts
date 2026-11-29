import { describe, expect, it } from "vitest";
import { ZONES, envOf, scoreAcousticOf } from "../src/config";
import { regimeAt } from "../src/core/regime";
import { ROUTE } from "../src/core/droste";
import { SEG_BEATS, LOOP_BEATS, DIVE_BEATS, REGIME_SETTLE_BEATS } from "../src/config";
import {
  acidNote,
  breathLine,
  breathSwell,
  bubbleAt,
  buzzGate,
  coreStrikeAt,
  eyeFall,
  sonarAt,
  tchAt,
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

  it("bubbles only in a deep world", () => {
    let deep = 0;
    for (let i = 0; i < LOOP_BEATS * 4; i++) {
      for (let z = 0; z < 10; z++) {
        const b = bubbleAt(i, z);
        if (b !== null) {
          expect(entryVoice(i / 4, z)).toBe("deep");
          deep++;
        }
      }
    }
    expect(deep).toBeGreaterThan(0);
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

  it("buzzes only in a buzz world, falls and ticks only in an eye world", () => {
    const heard = { buzz: 0, eye: 0, tch: 0 };
    for (let s = 0; s < LOOP_BEATS * 4; s++) {
      const b = s / 4;
      for (let z = 0; z < 10; z++) {
        const g = buzzGate(s, z);
        if (g !== null) {
          expect(entryVoice(b, z)).toBe("buzz");
          expect(g).toBeGreaterThanOrEqual(0);
          expect(g).toBeLessThanOrEqual(1);
          heard.buzz++;
        }
        const f = eyeFall(b, z);
        if (f !== null) {
          expect(entryVoice(b, z)).toBe("eye");
          expect(f).toBeLessThanOrEqual(0);
          expect(Number.isFinite(f)).toBe(true);
          heard.eye++;
        }
        if (tchAt(s, z)) {
          expect(entryVoice(b, z)).toBe("eye");
          heard.tch++;
        }
      }
    }
    expect(heard.buzz).toBeGreaterThan(0);
    expect(heard.eye).toBeGreaterThan(0);
    expect(heard.tch).toBeGreaterThan(0);
  });

  it("plays the 303 acid line only in an acid world, on the 16th grid, never through the dive", () => {
    let heard = 0;
    for (let s = 0; s < LOOP_BEATS * 4; s++) {
      const b = s / 4;
      const seg = starts.findIndex((s0, i) => b >= s0 && b < starts[i + 1]);
      for (let z = 0; z < 10; z++) {
        const a = acidNote(s, z);
        if (!a) continue;
        expect(entryVoice(b, z)).toBe("acid");
        expect(b).toBeLessThan(starts[seg + 1] - DIVE_BEATS);
        expect(Number.isFinite(a.semis)).toBe(true);
        expect(a.vel).toBeGreaterThan(0);
        expect(a.vel).toBeLessThanOrEqual(1);
        expect(typeof a.slide).toBe("boolean");
        heard++;
      }
    }
    expect(heard).toBeGreaterThan(0);
  });

  it("fires sonar pings only in deep worlds and plate strikes only in core worlds, never through the dive", () => {
    let sonar = 0;
    let strike = 0;
    for (let s = 0; s < LOOP_BEATS * 4; s++) {
      const b = s / 4;
      const seg = starts.findIndex((s0, i) => b >= s0 && b < starts[i + 1]);
      for (let z = 0; z < 10; z++) {
        const sn = sonarAt(s, z);
        if (sn !== null) {
          expect(entryVoice(b, z)).toBe("deep");
          expect(b).toBeLessThan(starts[seg + 1] - DIVE_BEATS);
          expect(sn).toBeGreaterThan(0);
          sonar++;
        }
        const st = coreStrikeAt(s, z);
        if (st !== null) {
          expect(entryVoice(b, z)).toBe("core");
          expect(b).toBeLessThan(starts[seg + 1] - DIVE_BEATS);
          expect(st).toBeGreaterThan(0);
          expect(st).toBeLessThanOrEqual(1);
          strike++;
        }
      }
    }
    expect(sonar).toBeGreaterThan(0);
    expect(strike).toBeGreaterThan(0);
  });

  it("breathes only in a breath world: one held note per bar, finite, repeating every 4 bars", () => {
    let heard = 0;
    for (let z = 0; z < 10; z++) {
      for (let b = 0; b < LOOP_BEATS; b += 0.5) {
        const n = breathLine(b, z);
        if (n === null) continue;
        expect(entryVoice(b, z)).toBe("breath");
        expect(Number.isFinite(n)).toBe(true);
        // Held across the bar (it changes only on bar lines)
        const barStart = Math.floor(b / 4) * 4;
        expect(breathLine(barStart, z)).toBe(n);
        // The 4-bar line repeats within the world
        const seg = starts.findIndex((s, i) => b >= s && b < starts[i + 1]);
        if (b + 16 < starts[seg + 1]) expect(breathLine(b + 16, z)).toBe(n);
        heard++;
        // The swell: in [0, 1], continuous, and every 4 bars
        const sw = breathSwell(b);
        expect(sw).toBeGreaterThanOrEqual(0);
        expect(sw).toBeLessThanOrEqual(1);
        expect(Math.abs(breathSwell(b + 1 / 32) - sw)).toBeLessThan(0.05);
        if (b + 16 < starts[seg + 1]) expect(breathSwell(b + 16)).toBeCloseTo(sw, 9);
      }
    }
    expect(heard).toBeGreaterThan(0);
  });
});
