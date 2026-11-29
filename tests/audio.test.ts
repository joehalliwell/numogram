import { describe, expect, it } from "vitest";
import {
  BEAT_SECONDS,
  EIGHTH_SECONDS,
  TechnoEngine,
  stepKind,
} from "../src/audio/technoEngine";
import {
  DRONE_HZ,
  MINOR_PENTATONIC,
  droneDrive,
  droneHz,
  bassHz,
  bassNote,
  bassSwing,
  duckGain,
  impulseResponse,
  stepEvent,
  worldAcoustic,
  worldZone,
  zoneSemitones,
} from "../src/audio/pattern";
import { ROUTE } from "../src/core/droste";
import { SYZYGIES, current } from "../src/core/model";
import {
  BPM,
  LOOP_BEATS,
  LOOP_SECONDS,
  PHRASE_BEATS,
  SEG_BOUNDS,
  SEG_HOLDS,
  DIVE_BEATS,
  INTRO_BEATS,
  SEG_BEATS,
  SEGMENTS,
  DEFAULTS,
} from "../src/config";

const segStarts = SEG_BEATS.reduce<number[]>((a, b) => [...a, a[a.length - 1] + b], [0]);

describe("140 BPM 32-beat macro cycle engine & visual beat lock", () => {
  it("runs at 140 BPM over 112 beats (48s = 1440 exact frames) with 32-beat macro cycles and 1-beat dives", () => {
    expect(BPM).toBe(140);
    expect(PHRASE_BEATS).toBe(32);
    expect(DIVE_BEATS).toBe(1);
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
      expect(swoopBeats).toBeCloseTo(DIVE_BEATS, 6);
      const launchBeat =
        (SEG_BOUNDS[i] + SEG_HOLDS[i] * (SEG_BOUNDS[i + 1] - SEG_BOUNDS[i])) * LOOP_BEATS;
      expect(launchBeat).toBeCloseTo(Math.round(launchBeat), 6);
      // Every dive launches exactly 1 beat before segment end (Bar 8 Beat 4 -> Bar 1 Beat 1)
      expect(Math.round(SEG_BOUNDS[i + 1] * LOOP_BEATS - launchBeat)).toBe(DIVE_BEATS);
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

  it("the app wants sound on by default, but stays silent until a user gesture starts it", () => {
    expect(DEFAULTS.audio).toBe(true);
    const engine = new TechnoEngine();
    engine.setMuted(!DEFAULTS.audio);
    expect(engine.isMuted).toBe(false);
    expect(engine.isActive).toBe(false); // no AudioContext until start() on a gesture
  });
});

describe("8-bar phrase pattern derived from the segment table", () => {
  it("accents the kick on every landing (Beat 1) and every dive launch (Bar 8 Beat 4)", () => {
    const accents: number[] = [];
    for (let s = 0; s < LOOP_BEATS * 2; s++) if (stepEvent(s).accent) accents.push(s / 2);
    const want = SEG_BEATS.flatMap((b, i) => [segStarts[i], segStarts[i] + b - DIVE_BEATS]).sort(
      (a, b) => a - b,
    );
    expect(accents).toEqual(want);
    expect(accents).toEqual([0, 47, 48, 79, 80, 111]);
    for (let s = 0; s < LOOP_BEATS * 2; s++) if (stepEvent(s).accent) expect(stepEvent(s).kind).toBe("kick");
  });

  it("lifts the open hat either side of each dive launch", () => {
    const lifts: number[] = [];
    for (let s = 0; s < LOOP_BEATS * 2; s++) if (stepEvent(s).lift) lifts.push(s);
    expect(lifts).toEqual([93, 95, 157, 159, 221, 223]);
    for (const s of lifts) expect(stepEvent(s).kind).toBe("open-hat");
  });

  it("wraps step indices onto the loop", () => {
    expect(stepEvent(LOOP_BEATS * 2)).toEqual(stepEvent(0));
    expect(stepEvent(-1)).toEqual(stepEvent(LOOP_BEATS * 2 - 1));
  });
});

describe("G1 drone: builds through the phrase, ducked by the kick", () => {
  it("is tuned to G1", () => {
    expect(DRONE_HZ).toBeCloseTo(440 * 2 ** (-38 / 12), 6);
    expect(DRONE_HZ).toBeCloseTo(49.0, 2);
  });

  it("stays in [0, 1] and builds monotonically through each 8-bar phrase to a peak at the dive", () => {
    for (let i = 0; i < SEG_BEATS.length; i++) {
      const phraseStart = segStarts[i + 1] - PHRASE_BEATS;
      let prev = -1;
      for (let b = phraseStart + 4; b < segStarts[i + 1]; b += 0.25) {
        const d = droneDrive(b);
        expect(d).toBeGreaterThanOrEqual(prev - 1e-12);
        expect(d).toBeLessThanOrEqual(1);
        prev = d;
      }
      expect(droneDrive(segStarts[i + 1] - 1e-6)).toBeGreaterThan(0.99);
      expect(droneDrive(phraseStart + 4)).toBeLessThan(0.2);
    }
  });

  it("cuts from the peak to rest on every landing (a new universe), seam included", () => {
    for (const b of segStarts) {
      expect(droneDrive(b - 1e-6)).toBeGreaterThan(0.99);
      expect(droneDrive(b)).toBe(0);
    }
    expect(droneDrive(LOOP_BEATS + 3.3)).toBeCloseTo(droneDrive(3.3), 12);
  });

  it("is continuous everywhere except the landings", () => {
    const step = 1 / 64;
    for (let b = 0; b < LOOP_BEATS; b += step) {
      if (segStarts.some((s) => s > b && s <= b + step)) continue;
      expect(Math.abs(droneDrive(b + step) - droneDrive(b))).toBeLessThan(0.01);
    }
  });

  it("flags the landing kicks so the engine jumps there instead of ramping", () => {
    const lands: number[] = [];
    for (let s = 0; s < LOOP_BEATS * 2; s++) if (stepEvent(s).land) lands.push(s / 2);
    expect(lands).toEqual(segStarts.slice(0, -1));
  });

  it("rests through the cold-boot intro", () => {
    for (let b = 0; b < INTRO_BEATS; b += 0.25) expect(droneDrive(b)).toBe(0);
  });

  it("ducks hard on the kick and recovers before the next one", () => {
    expect(duckGain(0)).toBeLessThan(0.4);
    expect(duckGain(BEAT_SECONDS * 0.95)).toBeGreaterThan(0.95);
    let prev = 0;
    for (let s = 0; s < BEAT_SECONDS; s += 0.005) {
      expect(duckGain(s)).toBeGreaterThanOrEqual(prev);
      prev = duckGain(s);
    }
  });
});

describe("zones in G minor pentatonic: two octaves, one degree per zone", () => {
  it("maps zones 0-9 onto two ascending octaves of the minor pentatonic", () => {
    expect([...MINOR_PENTATONIC]).toEqual([0, 3, 5, 7, 10]);
    const semis = Array.from({ length: 10 }, (_, z) => zoneSemitones(z));
    expect(semis).toEqual([0, 3, 5, 7, 10, 12, 15, 17, 19, 22]);
  });

  it("spans each syzygy by as many scale degrees as its current", () => {
    const degree = (z: number) => z; // one degree per zone
    for (const syz of SYZYGIES) {
      const [a, b] = syz;
      expect(Math.abs(degree(a) - degree(b))).toBe(current(syz));
    }
  });

  it("gives each world the zone the previous dive passed through, seam included", () => {
    for (let i = 0; i < SEG_BEATS.length; i++) {
      const want = ROUTE[(i + SEG_BEATS.length - 1) % SEG_BEATS.length];
      expect(worldZone(segStarts[i])).toBe(want);
      expect(worldZone(segStarts[i + 1] - 1e-6)).toBe(want);
    }
    expect(worldZone(LOOP_BEATS)).toBe(worldZone(0));
  });

  it("retunes the drone to its world's pitch class in the drone octave, only on landings", () => {
    for (let i = 0; i < SEG_BEATS.length; i++) {
      const z = worldZone(segStarts[i]);
      const hz = DRONE_HZ * 2 ** (MINOR_PENTATONIC[z % 5] / 12);
      expect(droneHz(segStarts[i] + 3)).toBeCloseTo(hz, 9);
      expect(droneHz(segStarts[i] + 3)).toBeGreaterThanOrEqual(DRONE_HZ);
      expect(droneHz(segStarts[i] + 3)).toBeLessThan(DRONE_HZ * 2);
    }
    for (let i = 0; i < SEG_BEATS.length; i++) {
      for (let b = segStarts[i]; b < segStarts[i + 1]; b += 0.5) {
        expect(droneHz(b)).toBe(droneHz(segStarts[i]));
      }
    }
  });
});

describe("each world has its own acoustic, switched on the landing cut", () => {
  it("takes the acoustic from the world's SEGMENTS entry and holds it until the next landing", () => {
    for (let i = 0; i < SEG_BEATS.length; i++) {
      for (let b = segStarts[i]; b < segStarts[i + 1]; b += 0.5) {
        expect(worldAcoustic(b)).toBe(SEGMENTS[i].acoustic);
      }
    }
    expect(worldAcoustic(LOOP_BEATS)).toBe(worldAcoustic(0));
  });

  it("makes every world sound different and keeps each one stable and on the grid", () => {
    const keys = SEGMENTS.map((s) => JSON.stringify(s.acoustic));
    expect(new Set(keys).size).toBe(SEGMENTS.length);
    for (const { acoustic: a } of SEGMENTS) {
      expect(a.echoFeedback).toBeGreaterThanOrEqual(0);
      expect(a.echoFeedback).toBeLessThan(1);
      expect(Number.isInteger(a.echoBeats * 4)).toBe(true); // whole sixteenths
      expect(a.lowCutHz).toBeLessThan(a.highCutHz);
      expect(a.roomSeconds).toBeGreaterThan(0);
      expect(a.roomDamp).toBeGreaterThanOrEqual(0);
      expect(a.roomDamp).toBeLessThan(1);
    }
  });

  it("builds a deterministic, decaying, darker-with-damping stereo impulse response", () => {
    const sr = 8000;
    const ir = impulseResponse(1.5, 0.3, sr, 1);
    expect(ir).toHaveLength(2);
    expect(ir[0].length).toBe(Math.round(1.5 * sr));
    expect(impulseResponse(1.5, 0.3, sr, 1)[1]).toEqual(ir[1]);
    expect(ir[0]).not.toEqual(ir[1]); // decorrelated channels
    const energy = (x: Float32Array, a: number, b: number) =>
      x.slice(a, b).reduce((s, v) => s + v * v, 0) / (b - a);
    const n = ir[0].length;
    expect(energy(ir[0], n - n / 10, n)).toBeLessThan(energy(ir[0], 0, n / 10) * 1e-4);
    // More damping -> less high-frequency energy relative to total (darker)
    const hfRatio = (x: Float32Array) =>
      x.reduce((s, v, i) => (i ? s + (v - x[i - 1]) ** 2 : s), 0) / x.reduce((s, v) => s + v * v, 0);
    expect(hfRatio(impulseResponse(1.5, 0.8, sr, 1)[0])).toBeLessThan(
      hfRatio(impulseResponse(1.5, 0.0, sr, 1)[0]),
    );
  });
});

describe("Detroit bassline: syncopated 16ths in the world's minor pentatonic", () => {
  const SIXTEENTHS = LOOP_BEATS * 4;
  const notes = Array.from({ length: SIXTEENTHS }, (_, s) => bassNote(s));
  const played = notes.flatMap((n, s) => (n ? [s] : []));
  const barOf = (s: number) => {
    const beat = s / 4;
    const seg = segStarts.findIndex((b, i) => beat >= b && beat < segStarts[i + 1]);
    const phraseStart = segStarts[seg + 1] - PHRASE_BEATS;
    return { seg, bar: Math.floor((beat - phraseStart) / 4), phraseStart };
  };
  const barPattern = (seg: number, bar: number) => {
    const start = (segStarts[seg + 1] - PHRASE_BEATS + 4 * bar) * 4;
    return JSON.stringify(notes.slice(start, start + 16));
  };

  it("sidesteps the kick: never sounds on a downbeat sixteenth", () => {
    expect(played.length).toBeGreaterThan(0);
    for (const s of played) expect(s % 4).not.toBe(0);
  });

  it("is syncopated: a good share of notes land on the 'e' and 'a' sixteenths", () => {
    const odd = played.filter((s) => s % 2 === 1).length;
    expect(odd / played.length).toBeGreaterThanOrEqual(0.4);
  });

  it("stays in the world's minor pentatonic, rooted an octave above the drone", () => {
    for (const s of played) {
      const n = notes[s]!;
      expect(MINOR_PENTATONIC as readonly number[]).toContain(((n.semis % 12) + 12) % 12);
      expect(bassHz(s, n.semis)).toBeCloseTo(droneHz(s / 4) * 2 * 2 ** (n.semis / 12), 9);
    }
  });

  it("is silent through the cold-boot intro and the dive, and plays every bar of each phrase", () => {
    for (const s of played) {
      const { seg, phraseStart } = barOf(s);
      expect(s / 4).toBeGreaterThanOrEqual(phraseStart);
      expect(s / 4).toBeLessThan(segStarts[seg + 1] - DIVE_BEATS);
    }
    for (let seg = 0; seg < SEG_BEATS.length; seg++) {
      for (let bar = 0; bar < 8; bar++) {
        expect(played.some((s) => barOf(s).seg === seg && barOf(s).bar === bar)).toBe(true);
      }
    }
  });

  it("turns around at Bar 4 and fills in Bar 8", () => {
    for (let seg = 0; seg < SEG_BEATS.length; seg++) {
      expect(barPattern(seg, 1)).toBe(barPattern(seg, 0));
      expect(barPattern(seg, 3)).not.toBe(barPattern(seg, 0));
      expect(barPattern(seg, 7)).not.toBe(barPattern(seg, 0));
      expect(barPattern(seg, 7)).not.toBe(barPattern(seg, 3));
    }
  });

  it("only slides from a note on the sixteenth before (a tie, 303-style)", () => {
    for (const s of played) if (notes[s]!.slide) expect(notes[s - 1]).not.toBeNull();
  });

  it("is mechanical, not funky: accents and plain hits, no ghosts, a narrow palette, rare slides", () => {
    const vels = new Set(played.map((s) => notes[s]!.vel));
    expect(vels.size).toBe(2);
    for (const v of vels) {
      expect(v).toBeGreaterThan(0.5);
      expect(v).toBeLessThanOrEqual(1);
    }
    const groove = played.filter((s) => barOf(s).bar < 7);
    expect(new Set(groove.map((s) => notes[s]!.semis)).size).toBeLessThanOrEqual(5);
    expect(played.filter((s) => notes[s]!.slide).length / played.length).toBeLessThan(0.05);
    // Mostly the root: a machine pulse, not a melody
    const roots = groove.filter((s) => notes[s]!.semis % 12 === 0).length;
    expect(roots / groove.length).toBeGreaterThan(0.5);
  });

  it("lands dead straight: no swing", () => {
    for (let s = 0; s < 16; s++) expect(bassSwing(s)).toBe(0);
  });

  it("wraps onto the loop", () => {
    expect(bassNote(SIXTEENTHS + 6)).toEqual(bassNote(6));
    expect(bassNote(-1)).toEqual(bassNote(SIXTEENTHS - 1));
  });
});
