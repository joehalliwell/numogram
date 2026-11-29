import { describe, expect, it } from "vitest";
import { servoWhine } from "../src/audio/pattern";

const roll = (angle: number, target: number, servo: number) => ({ angle, target, servo });

describe("servo whine: driven by the roll servo's actual work", () => {
  it("is silent when the servo is disengaged or already square", () => {
    expect(servoWhine(roll(0.4, 0, 0), 2).level).toBe(0);
    expect(servoWhine(roll(0.3, 0.3, 1), 0).level).toBe(0);
  });

  it("gets louder with effort (engagement x error), within [0, 1]", () => {
    let prev = -1;
    for (const err of [0.01, 0.05, 0.1, 0.3, 1, 3]) {
      const { level } = servoWhine(roll(err, 0, 1), 0.5);
      expect(level).toBeGreaterThanOrEqual(prev);
      expect(level).toBeLessThanOrEqual(1);
      prev = level;
    }
    expect(servoWhine(roll(0.2, 0, 0.5), 0.5).level).toBeLessThan(servoWhine(roll(0.2, 0, 1), 0.5).level);
  });

  it("rises in pitch with the roll rate, either direction, and stays finite", () => {
    const slow = servoWhine(roll(0.2, 0, 1), 0.05).hz;
    const fast = servoWhine(roll(0.2, 0, 1), 1.5).hz;
    expect(fast).toBeGreaterThan(slow);
    expect(servoWhine(roll(0.2, 0, 1), -1.5).hz).toBe(fast);
    expect(Number.isFinite(servoWhine(roll(0.2, 0, 1), 1e9).hz)).toBe(true);
  });
});
