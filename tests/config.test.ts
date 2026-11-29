import { describe, expect, it } from "vitest";
import {
  BPM,
  BOOT_BEATS,
  BOOT_SECONDS,
  DEFAULTS,
  INSIGHT_STAGES,
  LOOP_BEATS,
  LOOP_SECONDS,
  PHRASE_BEATS,
  SEGMENTS,
  SEG_BEATS,
  SEG_BOUNDS,
  SEG_HOLDS,
  DIVE_BEATS,
  FPS,
} from "../src/config";

describe("config: app defaults", () => {
  it("shows the full insight overlay and the white flash by default", () => {
    expect(DEFAULTS.insightFull).toBe(true);
    expect(DEFAULTS.flash).toBe(true);
  });
});

describe("config: one SEGMENTS table drives everything per segment", () => {
  it("derives beats, bounds, holds and insight from SEGMENTS", () => {
    expect(SEG_BEATS).toEqual(SEGMENTS.map((s) => s.beats));
    expect(INSIGHT_STAGES).toEqual(SEGMENTS.map((s) => s.insight));
    SEGMENTS.forEach((s, i) => {
      expect(s.beats).toBe(PHRASE_BEATS); // one 8-bar phrase per world
      expect(SEG_HOLDS[i]).toBeCloseTo((s.beats - DIVE_BEATS) / s.beats, 12);
    });
    expect(LOOP_BEATS).toBe(SEGMENTS.reduce((a, s) => a + s.beats, 0));
  });
});

describe("config: loop & pacing agree with each other", () => {
  it("LOOP_SECONDS is LOOP_BEATS at BPM, and an exact number of frames", () => {
    expect(LOOP_SECONDS).toBeCloseTo((LOOP_BEATS * 60) / BPM, 12);
    expect(Number.isInteger(LOOP_SECONDS * FPS)).toBe(true);
  });
  it("BOOT_SECONDS spans whole bars (BOOT_BEATS at BPM) on the global clock", () => {
    expect(BOOT_BEATS).toBeGreaterThanOrEqual(4);
    expect(BOOT_BEATS % 4).toBe(0);
    expect(BOOT_SECONDS).toBeCloseTo((BOOT_BEATS * 60) / BPM, 12);
    expect(Number.isInteger(BOOT_SECONDS * FPS)).toBe(true);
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
