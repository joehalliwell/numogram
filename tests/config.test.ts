import { describe, expect, it } from "vitest";
import {
  BPM,
  DEFAULTS,
  LOOP_BEATS,
  LOOP_SECONDS,
  SEG_BEATS,
  SEG_BOUNDS,
  STAGE_ANGLES,
  TARGET_FPS,
} from "../src/config";

describe("config: app defaults", () => {
  it("shows the full insight overlay and the white flash by default", () => {
    expect(DEFAULTS.insightFull).toBe(true);
    expect(DEFAULTS.flash).toBe(true);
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
    expect(STAGE_ANGLES.length).toBe(SEG_BEATS.length);
  });
});
