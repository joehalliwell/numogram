import { describe, expect, it } from "vitest";
import { deathLevel } from "../src/core/death";
import { metronomeAt } from "../src/audio/pattern";
import {
  DEATH_AUDIO_FLOOR,
  DEATH_AUDIO_LAG_BEATS,
  DEATH_DARK_BEATS,
  DEATH_FADE_BEATS,
  DIVE_BEATS,
  SEG_BEATS,
} from "../src/config";

const dark = Math.max(DEATH_DARK_BEATS, DIVE_BEATS);

describe("deathLevel: a straight exit's fade, shared by picture and sound", () => {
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

  it("leaves two full bars (8 beats) of near silence with the metronome at the end of zone 0", () => {
    const silenceBeats = 8;
    expect(DEATH_AUDIO_FLOOR).toBeGreaterThan(0);
    expect(DEATH_AUDIO_FLOOR).toBeLessThanOrEqual(0.1);
    for (let b = 0; b <= silenceBeats; b += 0.25) {
      expect(deathLevel(b)).toBe(0);
      expect(deathLevel(b + DEATH_AUDIO_LAG_BEATS)).toBe(0);
    }
    const segEndEighths = SEG_BEATS[0] * 2;
    for (let e = segEndEighths - silenceBeats * 2; e < segEndEighths; e += 2) {
      expect(metronomeAt(e, 0)).not.toBeNull();
    }
  });
});
