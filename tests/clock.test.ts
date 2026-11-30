import { describe, expect, it } from "vitest";
import { clockOf, loopClock, onDiveBeat, ramp } from "../src/core/clock";
import { DIVE_BEATS, LOOP_BEATS, SEG_BEATS } from "../src/config";

const BAR = 4;

describe("world clock: a world is gated on at its landing and released a bar before the next", () => {
  it("emerges for its first bar, holds, and dives through its last bar", () => {
    expect(clockOf(0, 32).stage).toBe("emerge");
    expect(clockOf(BAR - 0.25, 32).stage).toBe("emerge");
    expect(clockOf(BAR, 32).stage).toBe("hold");
    expect(clockOf(27.75, BAR + 0.25).stage).toBe("hold");
    expect(clockOf(28, BAR).stage).toBe("dive");
    expect(clockOf(31.75, 0.25).stage).toBe("dive");
  });

  it("holds indefinitely while the next zone is not yet acquired", () => {
    for (const since of [BAR, 100, 1e6]) {
      expect(clockOf(since, null).stage).toBe("hold");
      expect(onDiveBeat(clockOf(since, null))).toBe(false);
    }
  });

  it("marks only the last DIVE_BEATS before the landing as the dive beat", () => {
    expect(onDiveBeat(clockOf(10, DIVE_BEATS))).toBe(true);
    expect(onDiveBeat(clockOf(10, DIVE_BEATS / 4))).toBe(true);
    expect(onDiveBeat(clockOf(10, DIVE_BEATS + 0.25))).toBe(false);
  });

  it("ramps from 0 at the landing to 1 after its length, then plateaus however long the hold", () => {
    expect(ramp(clockOf(0, null), 16)).toBe(0);
    expect(ramp(clockOf(8, null), 16)).toBe(0.5);
    expect(ramp(clockOf(16, null), 16)).toBe(1);
    expect(ramp(clockOf(1e4, null), 16)).toBe(1);
  });
});

describe("the closed loop is one schedule of the clock", () => {
  const starts = SEG_BEATS.reduce<number[]>((a, b) => [...a, a[a.length - 1] + b], [0]);

  it("lands at every segment start and counts down to the next", () => {
    for (let i = 0; i < SEG_BEATS.length; i++) {
      for (let b = starts[i]; b < starts[i + 1]; b += 0.25) {
        const c = loopClock(b);
        expect(c.since).toBe(b - starts[i]);
        expect(c.until).toBe(starts[i + 1] - b);
      }
    }
  });

  it("is periodic across the seam", () => {
    for (const b of [0, 3.5, 17, LOOP_BEATS - 0.25]) expect(loopClock(b + LOOP_BEATS)).toEqual(loopClock(b));
    expect(loopClock(-0.25)).toEqual(loopClock(LOOP_BEATS - 0.25));
  });
});
