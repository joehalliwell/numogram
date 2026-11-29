import { describe, expect, it } from "vitest";
import {
  BPM,
  DEFAULTS,
  INSIGHT_STAGES,
  INTRO_BEATS,
  LOOP_BEATS,
  LOOP_SECONDS,
  PHRASE_BEATS,
  REGIMES,
  SEGMENTS,
  SEG_BEATS,
  SEG_BOUNDS,
  SEG_HOLDS,
  STAGE_ANGLES,
  SWOOP_BEATS,
  TARGET_FPS,
} from "../src/config";

describe("config: app defaults", () => {
  it("shows the full insight overlay and the white flash by default", () => {
    expect(DEFAULTS.insightFull).toBe(true);
    expect(DEFAULTS.flash).toBe(true);
  });
});

describe("config: one SEGMENTS table drives everything per segment", () => {
  it("derives beats, bounds, holds, stage angles, regimes and insight from SEGMENTS", () => {
    expect(SEG_BEATS).toEqual(SEGMENTS.map((s) => s.beats));
    expect(STAGE_ANGLES).toEqual(SEGMENTS.map((s) => s.stageAngle));
    expect(REGIMES).toEqual(SEGMENTS.map((s) => s.regime));
    expect(INSIGHT_STAGES).toEqual(SEGMENTS.map((s) => s.insight));
    SEGMENTS.forEach((s, i) => {
      expect(s.beats).toBe(PHRASE_BEATS + (i === 0 ? INTRO_BEATS : 0)); // the first carries the intro
      expect(SEG_HOLDS[i]).toBeCloseTo((s.beats - SWOOP_BEATS) / s.beats, 12);
    });
    expect(LOOP_BEATS).toBe(SEGMENTS.reduce((a, s) => a + s.beats, 0));
  });
});

describe("config: loop & pacing agree with each other", () => {
  it("LOOP_SECONDS is LOOP_BEATS at BPM, and an exact number of frames", () => {
    expect(LOOP_SECONDS).toBeCloseTo((LOOP_BEATS * 60) / BPM, 12);
    expect(Number.isInteger(LOOP_SECONDS * TARGET_FPS)).toBe(true);
  });
  it("segments tile the loop and SEG_BOUNDS are their cumulative fractions", () => {
    expect(SEG_BEATS.reduce((a, b) => a + b, 0)).toBe(LOOP_BEATS);
    let acc = 0;
    SEG_BEATS.forEach((b, i) => {
      expect(SEG_BOUNDS[i]).toBeCloseTo(acc / LOOP_BEATS, 12);
      acc += b;
    });
    expect(SEG_BOUNDS[SEG_BEATS.length]).toBe(1.0);
  });
});
