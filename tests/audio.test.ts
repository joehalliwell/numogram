import { describe, expect, it } from "vitest";
import { W, loreW } from "./support/world";
import { fixtureScore } from "./support/fixtureScore";
import { worldOf } from "../src/core/score";
import { SCORE } from "../src/score";
import {
  BEAT_SECONDS,
  EIGHTH_SECONDS,
  TechnoEngine,
} from "../src/audio/technoEngine";
import {
  droneDrive,
  droneHz,
  droneMode,
  bassHz,
  bassNote,
  stabMotif,
  zoneSemitones,
  entryVoice,
  closedHatAt,
  dubChordAt,
  hatAt,
  kickAt,
  reeseDuckAt,
  bassEnvelope,
  metronomeAt,
  microPercAt,
  sweepPos,
  snareAt,
  duckGain,
  impulseResponse,
  musicBusSwarm,
  stepEvent,
  worldAcoustic,
  worldZone,
} from "../src/audio/pattern";
import { ROUTE } from "../src/core/droste";
import { loopClock as C } from "../src/core/clock";
import { reeseLevel } from "../src/audio/voices/reese";
import { whale } from "../src/audio/voices/whale";
import { arpNote } from "../src/audio/voices/arp";
import {
  BPM,
  LOOP_BEATS,
  LOOP_SECONDS,
  SEG_BOUNDS,
  SEG_HOLDS,
  DIVE_BEATS,
  SEG_BEATS,
  LOOP_FRAMES,
  envOf,
  CHH_ENTRY_BARS,
  HAT_ENTRY_BARS,
  MICRO_ENTRY_BARS,
  SCORE_SWARM_CUTOFF_HZ,
  SNARE_ENTRY_BARS,
} from "../src/config";

const segStarts = SEG_BEATS.reduce<number[]>((a, b) => [...a, a[a.length - 1] + b], [0]);

describe("144 BPM 32-beat macro cycle engine & visual beat lock", () => {
  it("derives its clock from BPM and loops in a whole number of beats and frames", () => {
    expect(BEAT_SECONDS).toBeCloseTo(60 / BPM, 12);
    expect(EIGHTH_SECONDS).toBeCloseTo(BEAT_SECONDS / 2, 12);
    expect(LOOP_SECONDS / BEAT_SECONDS).toBeCloseTo(LOOP_BEATS, 8);
    expect(Number.isInteger(LOOP_FRAMES)).toBe(true);
  });

  it("puts every segment bound on a whole beat and launches each dive DIVE_BEATS before its segment ends", () => {
    expect(SEG_HOLDS).toHaveLength(SEG_BEATS.length);
    for (const b of SEG_BOUNDS) {
      const beat = b * LOOP_BEATS;
      expect(beat).toBeCloseTo(Math.round(beat), 6);
    }
    for (let i = 0; i < SEG_HOLDS.length; i++) {
      const segBeats = (SEG_BOUNDS[i + 1] - SEG_BOUNDS[i]) * LOOP_BEATS;
      expect(segBeats).toBeCloseTo(SEG_BEATS[i], 6);
      const swoopBeats = (1 - SEG_HOLDS[i]) * segBeats;
      expect(swoopBeats).toBeCloseTo(DIVE_BEATS, 6);
      const launchBeat =
        (SEG_BOUNDS[i] + SEG_HOLDS[i] * (SEG_BOUNDS[i + 1] - SEG_BOUNDS[i])) * LOOP_BEATS;
      expect(launchBeat).toBeCloseTo(Math.round(launchBeat), 6);
      expect(Math.round(SEG_BOUNDS[i + 1] * LOOP_BEATS - launchBeat)).toBe(DIVE_BEATS);
    }
  });

  it("starts muted and inactive by default", () => {
    const engine = new TechnoEngine(SCORE);
    expect(engine.isMuted).toBe(true);
    expect(engine.isActive).toBe(false);
  });

  it("stays silent until a user gesture starts it, even when unmuted", () => {
    const engine = new TechnoEngine(SCORE);
    engine.setMuted(false);
    expect(engine.isMuted).toBe(false);
    expect(engine.isActive).toBe(false); // no AudioContext until start() on a gesture
  });
});

const LOOP_EIGHTHS = LOOP_BEATS * 2;
const LOOP_SIXTEENTHS = LOOP_BEATS * 4;

describe("score: derived from the segment table, wrapped onto the loop", () => {
  it("finds landings and dive launches from SEGMENTS", () => {
    const at = (pred: (s: number) => boolean) =>
      Array.from({ length: LOOP_EIGHTHS }, (_, s) => s).filter(pred).map((s) => s / 2);
    const launches = SEG_BEATS.map((b, i) => segStarts[i] + b - DIVE_BEATS);
    expect(at((s) => stepEvent(s).land)).toEqual(segStarts.slice(0, -1));
    expect(at((s) => stepEvent(s).accent)).toEqual([...segStarts.slice(0, -1), ...launches].sort((a, b) => a - b));
    expect(at((s) => stepEvent(s).lift)).toEqual(launches.flatMap((l) => [l - 0.5, l + 0.5]));
  });

  it("wraps every score function onto the loop", () => {
    for (const k of [0, 5, 37]) {
      expect(stepEvent(LOOP_EIGHTHS + k)).toEqual(stepEvent(k));
      expect(bassNote(LOOP_SIXTEENTHS + k, C((LOOP_SIXTEENTHS + k) / 4), loreW((LOOP_SIXTEENTHS + k) / 4))).toEqual(bassNote(k, C(k / 4), loreW(k / 4)));
      expect(droneDrive(C(LOOP_BEATS + k + 0.3))).toBeCloseTo(droneDrive(C(k + 0.3)), 12);
      expect(droneHz(LOOP_BEATS + k)).toBe(droneHz(k));
      expect(worldAcoustic(loreW(LOOP_BEATS + k))).toBe(worldAcoustic(loreW(k)));
    }
    expect(stepEvent(-1)).toEqual(stepEvent(LOOP_EIGHTHS - 1));
    expect(bassNote(-1, C(-1 / 4), loreW(-1 / 4))).toEqual(bassNote(LOOP_SIXTEENTHS - 1, C((LOOP_SIXTEENTHS - 1) / 4), loreW((LOOP_SIXTEENTHS - 1) / 4)));
  });

  it("gives each world the zone the scene remerges on (the previous dive's target)", () => {
    for (let i = 0; i < SEG_BEATS.length; i++) {
      const want = ROUTE[(i + SEG_BEATS.length - 1) % SEG_BEATS.length];
      expect(worldZone(segStarts[i])).toBe(want);
      expect(worldZone(segStarts[i + 1] - 1e-6)).toBe(want);
    }
  });

  it("changes per-world state (key, acoustic) only on landings", () => {
    for (let i = 0; i < SEG_BEATS.length; i++) {
      for (let b = segStarts[i]; b < segStarts[i + 1]; b += 0.25) {
        expect(droneHz(b)).toBe(droneHz(segStarts[i]));
        expect(worldAcoustic(loreW(b))).toBe(worldAcoustic(loreW(segStarts[i])));
      }
    }
  });
});

describe("drone automation", () => {
  it("keeps drive in [0, 1] and continuous except on landings (where the engine jumps, not ramps)", () => {
    const step = 1 / 64;
    for (let b = 0; b < LOOP_BEATS; b += step) {
      const d = droneDrive(C(b));
      expect(d).toBeGreaterThanOrEqual(0);
      expect(d).toBeLessThanOrEqual(1);
      if (segStarts.some((s) => s > b && s <= b + step)) continue;
      expect(Math.abs(droneDrive(C(b + step)) - d)).toBeLessThan(0.01);
    }
  });

  it("recovers the kick duck monotonically before the next kick, so pumping never accumulates", () => {
    let prev = -Infinity;
    for (let s = 0; s < BEAT_SECONDS; s += 0.005) {
      expect(duckGain(s)).toBeGreaterThanOrEqual(prev);
      prev = duckGain(s);
    }
    expect(duckGain(BEAT_SECONDS)).toBeGreaterThan(0.99);
  });

  it("selects each zone's drone mode (build, floor, or off) via groove.drone", () => {
    for (let z = 0; z < 10; z++) expect(droneMode(W(z))).toBe(envOf(z).groove.drone);
  });
});

describe("acoustics: stable and well-formed", () => {
  it("keeps every zone's echo loop and room damping stable and its air band ordered", () => {
    for (let z = 0; z < 10; z++) {
      const a = envOf(z).acoustic;
      expect(a.echoFeedback).toBeGreaterThanOrEqual(0);
      expect(a.echoFeedback).toBeLessThan(1);
      expect(a.roomDamp).toBeGreaterThanOrEqual(0);
      expect(a.roomDamp).toBeLessThan(1);
      expect(a.roomSeconds).toBeGreaterThan(0);
      expect(a.lowCutHz).toBeLessThan(a.highCutHz);
      expect(a.echoBeats * BEAT_SECONDS).toBeLessThan(4); // engine's delay-line ceiling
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
    const hfRatio = (x: Float32Array) =>
      x.reduce((s, v, i) => (i ? s + (v - x[i - 1]) ** 2 : s), 0) / x.reduce((s, v) => s + v * v, 0);
    expect(hfRatio(impulseResponse(1.5, 0.8, sr, 1)[0])).toBeLessThan(
      hfRatio(impulseResponse(1.5, 0.0, sr, 1)[0]),
    );
  });
});

describe("bass voice contract", () => {
  const notes = Array.from({ length: LOOP_SIXTEENTHS }, (_, s) => bassNote(s, C(s / 4), loreW(s / 4)));
  const played = notes.flatMap((n, s) => (n ? [s] : []));

  it("keeps velocities in (0, 1] and pitches finite and positive", () => {
    for (const s of played) {
      expect(notes[s]!.vel).toBeGreaterThan(0);
      expect(notes[s]!.vel).toBeLessThanOrEqual(1);
      expect(bassHz(s, notes[s]!.semis)).toBeGreaterThan(0);
    }
  });
});

describe("bass modes (groove.bass)", () => {
  const score = fixtureScore({ 1: { groove: { bass: "dark" } }, 2: { groove: { bass: "mute" } } });
  it("dark plays full's notes; mute silences the bass", () => {
    const [full, dark, mute] = [0, 1, 2].map((z) => worldOf(score, z));
    for (let s = 0; s < LOOP_SIXTEENTHS; s++) {
      expect(bassNote(s, C(s / 4), dark)).toEqual(bassNote(s, C(s / 4), full));
      expect(bassNote(s, C(s / 4), mute)).toBeNull();
    }
    expect(Array.from({ length: LOOP_SIXTEENTHS }, (_, s) => bassNote(s, C(s / 4), full)).some((n) => n !== null)).toBe(true); // not vacuous
  });
});

describe("stab motif contract", () => {
  it("gives every zone 0-9 a motif on covered scale degrees with strictly ordered non-negative onsets and sane velocities", () => {
    for (let z = 0; z < 10; z++) {
      const motif = stabMotif(z);
      expect(motif.length).toBeGreaterThan(0);
      let prev = -Infinity;
      for (const { degree, at, vel } of motif) {
        expect(Number.isInteger(degree) && degree >= 0 && degree <= 14).toBe(true);
        expect(Number.isFinite(zoneSemitones(degree))).toBe(true);
        expect(at).toBeGreaterThanOrEqual(0);
        expect(at).toBeGreaterThan(prev);
        expect(vel).toBeGreaterThan(0);
        expect(vel).toBeLessThanOrEqual(1);
        prev = at;
      }
    }
  });
});

describe("zone entry voices: dispatch", () => {
  it("picks each world's entry voice from its zone's environment", () => {
    for (let i = 0; i < SEG_BEATS.length; i++) {
      for (let b = segStarts[i]; b < segStarts[i + 1]; b += 0.5) {
        expect(entryVoice(loreW(b))).toBe(envOf(worldZone(b)).voice ?? null);
      }
    }
  });

  it("sounds each voice only in its own world and never through the dive", () => {
    const inDive = (beat: number) =>
      segStarts.some((s, i) => i > 0 && beat >= s - DIVE_BEATS && beat < s);
    for (let s = 0; s < LOOP_SIXTEENTHS; s++) {
      const beat = s / 4;
      if (arpNote(C(beat), loreW(beat))) {
        expect(entryVoice(loreW(beat))).toBe("arp");
        expect(inDive(beat)).toBe(false);
      }
      if (s % 2 === 0 && whale.at(s / 2, C(beat), loreW(beat))) expect(entryVoice(loreW(beat))).toBe("whale");
      const p = sweepPos(C(beat), loreW(beat));
      if (p !== null) {
        expect(entryVoice(loreW(beat))).toBe("sweep");
        expect(p).toBeGreaterThanOrEqual(0);
        expect(p).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe("open hat: gated by HAT_ENTRY_BARS on the running bar count", () => {
  it("stays silent before HAT_ENTRY_BARS, then depends only on the position in the loop", () => {
    const entry = HAT_ENTRY_BARS * 8;
    for (let played = 0; played < entry; played += 3) {
      for (let e = 0; e < LOOP_EIGHTHS; e += 5) expect(hatAt(played, e)).toBe(false);
    }
    for (const played of [entry, entry + 1, entry + 1001]) {
      for (let e = 0; e < LOOP_EIGHTHS; e++) {
        expect(hatAt(played, e)).toBe(hatAt(entry, e));
      }
    }
  });
});

describe("snare: gated by the engine's running bar count, not the scene", () => {
  it("never plays before the entry bar count, then depends only on the position in the bar", () => {
    const entry = SNARE_ENTRY_BARS * 8; // eighths of music played since the engine started
    for (let played = 0; played < entry; played += 3) {
      for (let e = 0; e < LOOP_EIGHTHS; e += 5) expect(snareAt(played, e, loreW(e / 2))).toBe(false);
    }
    // Once in, it sits on the loop's bar grid wherever playback started
    const bar = Array.from({ length: 8 }, (_, i) => snareAt(entry, i, loreW(i / 2)));
    expect(bar.some(Boolean)).toBe(true);
    for (const played of [entry, entry + 3, entry + 1001]) {
      for (let e = 0; e < LOOP_EIGHTHS; e++) expect(snareAt(played, e, loreW(e / 2))).toBe(bar[e % 8]);
    }
  });
});

describe("music bus swarm gate", () => {
  it("pulls gain 0 -> 1 and low-pass cutoff exponentially across [0, 1]", () => {
    const [c0, c1] = SCORE_SWARM_CUTOFF_HZ;
    expect(c0).toBeGreaterThan(0);
    expect(c1).toBeGreaterThan(c0);

    const low = musicBusSwarm(0);
    const mid = musicBusSwarm(0.5);
    const high = musicBusSwarm(1);
    expect(low).toEqual({ gain: 0, cutoffHz: c0 });
    expect(high).toEqual({ gain: 1, cutoffHz: c1 });
    expect(mid.gain).toBeGreaterThan(0);
    expect(mid.gain).toBeLessThan(1);
    // Exponential sweep: midpoint cutoff is the geometric mean
    expect(mid.cutoffHz).toBeCloseTo(Math.sqrt(c0 * c1), 6);

    // Clamps out-of-range signalGain
    expect(musicBusSwarm(-0.5)).toEqual(low);
    expect(musicBusSwarm(1.8)).toEqual(high);

    // Rail flash (>= 2.0) during boot/shock keeps the gate shut; dive landing flash keeps it open
    expect(musicBusSwarm(3.0, true)).toEqual(low);
    expect(musicBusSwarm(3.0, false)).toEqual(high);
  });
});

describe("per-zone kick, skittering closed HH, micro-percussion and dub chords", () => {
  const inDive = (beat: number) =>
    segStarts.some((s, i) => i > 0 && beat >= s - DIVE_BEATS && beat < s);

  it("kickAt wraps cleanly onto the loop", () => {
    for (let z = 0; z < 10; z++) {
      for (const s of [0, 7, 33, 95]) {
        expect(kickAt(LOOP_SIXTEENTHS + s, C((LOOP_SIXTEENTHS + s) / 4), W(z))).toEqual(kickAt(s, C(s / 4), W(z)));
      }
    }
  });

  it("closedHatAt stays silent before CHH_ENTRY_BARS and during dive beats, with bounded params", () => {
    const entry = CHH_ENTRY_BARS * 8;
    for (let played = 0; played < entry; played += 3) {
      for (let s = 0; s < LOOP_SIXTEENTHS; s += 7) {
        for (let z = 0; z < 10; z++) expect(closedHatAt(played, s, C(s / 4), W(z))).toBeNull();
      }
    }
    for (let z = 0; z < 10; z++) {
      for (let s = 0; s < LOOP_SIXTEENTHS; s++) {
        const h = closedHatAt(entry, s, C(s / 4), W(z));
        if (!h) continue;
        expect(inDive(s / 4)).toBe(false);
        expect(h.vel).toBeGreaterThan(0);
        expect(h.vel).toBeLessThanOrEqual(1);
        expect(h.decayScale).toBeGreaterThan(0);
        expect(h.pan).toBeGreaterThanOrEqual(-1);
        expect(h.pan).toBeLessThanOrEqual(1);
      }
    }
  });

  it("microPercAt stays silent before MICRO_ENTRY_BARS and during dive beats, with valid FM params", () => {
    const entry = MICRO_ENTRY_BARS * 8;
    for (let played = 0; played < entry; played += 3) {
      for (let s = 0; s < LOOP_SIXTEENTHS; s += 7) {
        for (let z = 0; z < 10; z++) expect(microPercAt(played, s, C(s / 4), W(z))).toBeNull();
      }
    }
    for (let z = 0; z < 10; z++) {
      for (let s = 0; s < LOOP_SIXTEENTHS; s++) {
        const m = microPercAt(entry, s, C(s / 4), W(z));
        if (!m) continue;
        expect(inDive(s / 4)).toBe(false);
        expect(["rim", "clave", "tom"]).toContain(m.kind);
        expect(Number.isFinite(m.semis)).toBe(true);
        expect(m.vel).toBeGreaterThan(0);
        expect(m.vel).toBeLessThanOrEqual(1);
        expect(m.pan).toBeGreaterThanOrEqual(-1);
        expect(m.pan).toBeLessThanOrEqual(1);
      }
    }
  });

  it("dubChordAt stays silent during dive beats, with valid velocity", () => {
    for (let z = 0; z < 10; z++) {
      for (let s = 0; s < LOOP_SIXTEENTHS; s++) {
        const c = dubChordAt(200, s, C(s / 4), W(z));
        if (!c) continue;
        expect(inDive(s / 4)).toBe(false);
        expect(c.vel).toBeGreaterThan(0);
        expect(c.vel).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe("steering: zone-dependent score functions honour an explicit zone", () => {
  it("plays the given zone's world instead of the lore's, wherever in the loop", () => {
    for (let z = 0; z < 10; z++) {
      for (const beat of [1, 40, 70]) {
        expect(entryVoice(W(z))).toBe(envOf(z).voice ?? null);
        // Same zone, same key, wherever it is played
        expect(droneHz(beat, z)).toBe(droneHz(beat + 32, z));
        expect(sweepPos(C(beat), W(z)) !== null).toBe(entryVoice(W(z)) === "sweep");
      }
    }
  });
});

describe("metronome: the instrument's clock, in worlds whose groove asks for it", () => {
  for (let zone = 0; zone < 10; zone++) {
    it(`zone ${zone}: no clicks unless its groove asks for the metronome; periodic`, () => {
      if (envOf(zone).groove.metronome !== true) {
        for (let e = 0; e < LOOP_BEATS * 2; e++) expect(metronomeAt(e, W(zone))).toBeNull();
      }
      expect(metronomeAt(LOOP_BEATS * 2, W(zone))).toEqual(metronomeAt(0, W(zone))); // periodic across the seam
    });
  }
});

describe("bass envelope: a world's groove can tighten (or loosen) the whole bass ADSR", () => {
  for (let zone = 0; zone < 10; zone++) {
    it(`zone ${zone}: gate, release and filter pluck all scale by its groove.bassGate (1 if unset)`, () => {
      const k = envOf(zone).groove.bassGate ?? 1;
      const e = bassEnvelope(W(zone));
      const base = bassEnvelope();
      expect(e.gate).toBeCloseTo(base.gate * k, 12);
      expect(e.release).toBeCloseTo(base.release * k, 12);
      expect(e.decay).toBeCloseTo(base.decay * k, 12);
      expect(e.gate).toBeGreaterThan(0);
    });
  }
});

describe("Reese rhythm: ducked against the bass", () => {
  for (let zone = 0; zone < 10; zone++) {
    it(`zone ${zone}: the Reese ducks exactly on the bass notes of a Reese world, and loops`, () => {
      const reese = envOf(zone).voice === "reese";
      for (let s = 0; s < LOOP_BEATS * 4; s++) {
        const live = reeseLevel(C(s / 4), W(zone)) !== null;
        expect(reeseDuckAt(s, C(s / 4), W(zone))).toBe(reese && live && bassNote(s, C(s / 4), W(zone)) !== null);
      }
      expect(reeseDuckAt(LOOP_BEATS * 4 + 6, C(LOOP_BEATS + 1.5), W(zone))).toBe(reeseDuckAt(6, C(1.5), W(zone)));
    });
  }

});
