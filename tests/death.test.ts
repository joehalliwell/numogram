import { describe, expect, it } from "vitest";
import { deathLevel } from "../src/core/death";
import { metronomeAt } from "../src/audio/pattern";
import {
  DEATH_DARK_BEATS,
  DEATH_FADE_BEATS,
  DIVE_BEATS,
  METRONOME_LEVEL,
  SEG_BEATS,
  VOID_LEVEL,
} from "../src/config";

const dark = Math.max(DEATH_DARK_BEATS, DIVE_BEATS);

describe("deathLevel: a straight exit's fade", () => {
  it("is 1 before the fade, 0 through the black (never shorter than the dive), monotone between", () => {
    expect(deathLevel(dark + DEATH_FADE_BEATS + 0.01)).toBe(1);
    for (let b = 0; b < dark; b += 0.1) expect(deathLevel(b)).toBe(0);
    let prev = 0;
    for (let b = dark; b <= dark + DEATH_FADE_BEATS; b += 0.05) {
      const l = deathLevel(b);
      expect(l).toBeGreaterThanOrEqual(prev - 1e-12);
      prev = l;
    }
  });

  it("holds two bars (8 beats) of black picture with the metronome ticking audibly over the un-ducked void in zone 0", () => {
    expect(DEATH_DARK_BEATS).toBe(8);
    expect(METRONOME_LEVEL).toBeGreaterThanOrEqual(VOID_LEVEL * 0.8);
    for (let b = 0; b <= 8; b += 0.25) expect(deathLevel(b)).toBe(0);
    const segEndEighths = SEG_BEATS[0] * 2;
    for (let e = segEndEighths - 16; e < segEndEighths; e += 2) {
      expect(metronomeAt(e, 0)).not.toBeNull();
    }
  });
});
