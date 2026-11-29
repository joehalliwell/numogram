import { describe, expect, it } from "vitest";
import { panWhine, servoWhine } from "../src/audio/pattern";

const roll = (angle: number, target: number, servo: number) => ({ angle, target, servo });

describe("servo whine: keyed to the roll servo's effort alone", () => {
  it("is silent (and at rest pitch) when the servo is disengaged or already square", () => {
    const rest = servoWhine(roll(0, 0, 0));
    expect(servoWhine(roll(0.4, 0, 0))).toEqual(rest);
    expect(servoWhine(roll(0.3, 0.3, 1))).toEqual(rest);
    expect(rest.level).toBe(0);
  });

  it("gets louder and higher together as effort (engagement x error) grows, level within [0, 1]", () => {
    let prev = servoWhine(roll(0, 0, 1));
    for (const err of [0.01, 0.05, 0.1, 0.3, 1, 3]) {
      const w = servoWhine(roll(err, 0, 1));
      expect(w.level).toBeGreaterThanOrEqual(prev.level);
      expect(w.hz).toBeGreaterThanOrEqual(prev.hz);
      expect(w.level).toBeLessThanOrEqual(1);
      expect(Number.isFinite(w.hz)).toBe(true);
      prev = w;
    }
    const half = servoWhine(roll(0.2, 0, 0.5));
    const full = servoWhine(roll(0.2, 0, 1));
    expect(half.level).toBeLessThan(full.level);
    expect(half.hz).toBeLessThan(full.hz);
    // Either direction of error is the same effort
    expect(servoWhine(roll(-0.2, 0, 1))).toEqual(full);
  });
});

describe("pan servo whines: one per axis, keyed to that axis's tracking error", () => {
  it("is silent on the mass and when the camera isn't tracking", () => {
    expect(panWhine("x", 0, true).level).toBe(0);
    expect(panWhine("x", 0.3, false).level).toBe(0);
  });

  it("gets louder and higher together with the axis error, either direction", () => {
    for (const axis of ["x", "y"] as const) {
      let prev = panWhine(axis, 0, true);
      for (const err of [0.001, 0.01, 0.03, 0.1, 1]) {
        const w = panWhine(axis, err, true);
        expect(w.level).toBeGreaterThanOrEqual(prev.level);
        expect(w.hz).toBeGreaterThanOrEqual(prev.hz);
        expect(w.level).toBeLessThanOrEqual(1);
        expect(panWhine(axis, -err, true)).toEqual(w);
        prev = w;
      }
    }
  });
});
