import { describe, expect, it } from "vitest";
import {
  Schedule,
  frac,
  hnoise,
  local,
  osc,
  travel,
  wave,
  window as phaseWindow,
} from "../src/core/anim";
import {
  LOOP_SECONDS,
  CROSSING_PHASES,
} from "../src/config";

describe("loop-safe animation primitives", () => {
  it("wraps phase exactly, so a frame on a segment boundary lands in the new segment", () => {
    for (const x of [1 / 3, 2 / 3, 0.1, 0.7, 32 / 96, 64 / 96]) expect(frac(x)).toBe(x);
    expect(frac(1)).toBe(0);
    expect(frac(-0.25)).toBe(0.75);
    expect(frac(2.5)).toBe(0.5);
  });

  it("rejects non-integer cycle counts", () => {
    expect(() => wave(0.2, 1.5)).toThrow();
    expect(() => osc(0.2, 0.5)).toThrow();
    expect(() => travel(0.2, 2.1)).toThrow();
  });

  it("matches endpoints across t = 0 and t = 1", () => {
    for (const c of [1, 3, 9, 30]) {
      expect(wave(0, c, 0.13)).toBeCloseTo(wave(1, c, 0.13), 10);
      expect(osc(0, c, 0.37)).toBeCloseTo(osc(1, c, 0.37), 10);
      expect(travel(0, c, 0.25)).toBeCloseTo(travel(1, c, 0.25), 10);
    }
    expect(LOOP_SECONDS).toBe(40);
    expect(CROSSING_PHASES).toBe(9);
  });

  it("activates phase windows only during their phase", () => {
    expect(phaseWindow(0.05, 0)).toBeGreaterThan(0.9);
    expect(phaseWindow(0.5, 0)).toBe(0);
    expect(local(0.05, 0)).toBeCloseTo(0.45, 6);
  });

  it("produces deterministic hnoise in [0, 1) matching Python bit-for-bit", () => {
    const a = hnoise(0, 7, 1, 2, 0);
    const b = hnoise(0, 7, 1, 2, 0);
    const c = hnoise(0, 7, 1, 2, 1);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).toBeCloseTo(0.9640126323793083, 12);
    expect(c).toBeCloseTo(0.4400009070523083, 12);
    expect(hnoise(0, 7, 1, 2, 2)).toBeCloseTo(0.005821121158078313, 12);
    expect(hnoise(0, 7, 1, 2, 3)).toBeCloseTo(0.5062663932330906, 12);
  });

  it("builds a deterministic 9-phase schedule containing the dominant syzygy", () => {
    const s1 = Schedule.fromSeed(42);
    const s2 = Schedule.fromSeed(42);
    expect(s1).toEqual(s2);
    expect(s1.crossings).toHaveLength(CROSSING_PHASES);
    expect(
      s1.crossings.some(
        (d) => d.pair[0] === s1.dominant[0] && d.pair[1] === s1.dominant[1],
      ),
    ).toBe(true);
  });
});
