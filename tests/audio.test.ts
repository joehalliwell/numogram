import { describe, expect, it } from "vitest";
import { LOOP_SECONDS } from "../src/core/anim";
import { PHRASE_BEATS, SEG_BOUNDS, SEG_HOLDS, SWOOP_BEATS } from "../src/core/bloom";
import {
  BEAT_SECONDS,
  BPM,
  EIGHTH_SECONDS,
  LOOP_BEATS,
  TechnoEngine,
  stepKind,
} from "../src/audio/technoEngine";

describe("140 BPM 32-beat macro cycle engine & visual beat lock", () => {
  it("runs at 140 BPM over 112 beats (48s = 1440 exact frames) with 32-beat macro cycles and 1-beat dives", () => {
    expect(BPM).toBe(140);
    expect(PHRASE_BEATS).toBe(32);
    expect(SWOOP_BEATS).toBe(1);
    expect(LOOP_BEATS).toBe(112);
    expect(BEAT_SECONDS).toBeCloseTo(60 / 140, 8);
    expect(EIGHTH_SECONDS).toBeCloseTo(30 / 140, 8);
    expect(LOOP_SECONDS / BEAT_SECONDS).toBeCloseTo(LOOP_BEATS, 8);
    // Exact integer frame count at 30 fps
    expect(Number.isInteger(LOOP_SECONDS * 30)).toBe(true);
  });

  it("aligns post-intro segments to 32-beat macro cycles and launches 1-beat dives on Bar 8 Beat 4", () => {
    // 3 dives closing the full [7, 5, 1] Time-Circuit: 48 (16-beat boot intro + 32-beat cycle), 32, 32
    expect(SEG_HOLDS).toHaveLength(3);
    for (const b of SEG_BOUNDS) {
      const beat = b * LOOP_BEATS;
      expect(beat).toBeCloseTo(Math.round(beat), 6);
      expect(Math.round(beat) % 16).toBe(0);
    }
    for (let i = 0; i < SEG_HOLDS.length; i++) {
      const segBeats = (SEG_BOUNDS[i + 1] - SEG_BOUNDS[i]) * LOOP_BEATS;
      if (i > 0) expect(segBeats).toBeCloseTo(PHRASE_BEATS, 6);
      const swoopBeats = (1 - SEG_HOLDS[i]) * segBeats;
      expect(swoopBeats).toBeCloseTo(SWOOP_BEATS, 6);
      const launchBeat =
        (SEG_BOUNDS[i] + SEG_HOLDS[i] * (SEG_BOUNDS[i + 1] - SEG_BOUNDS[i])) * LOOP_BEATS;
      expect(launchBeat).toBeCloseTo(Math.round(launchBeat), 6);
      // Every dive launches exactly 1 beat before segment end (Bar 8 Beat 4 -> Bar 1 Beat 1)
      expect(Math.round(SEG_BOUNDS[i + 1] * LOOP_BEATS - launchBeat)).toBe(SWOOP_BEATS);
    }
  });

  it("alternates four-on-the-floor kick on even eighths and open hi-hat on odd offbeat eighths", () => {
    expect(stepKind(0)).toBe("kick");
    expect(stepKind(1)).toBe("open-hat");
    expect(stepKind(2)).toBe("kick");
    expect(stepKind(3)).toBe("open-hat");
    expect(stepKind(223)).toBe("open-hat");
    expect(stepKind(224)).toBe("kick");
  });

  it("starts muted and inactive by default", () => {
    const engine = new TechnoEngine();
    expect(engine.isMuted).toBe(true);
    expect(engine.isActive).toBe(false);
  });
});
