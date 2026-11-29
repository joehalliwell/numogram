import { describe, expect, it } from "vitest";
import {
  BEAT_SECONDS,
  EIGHTH_SECONDS,
  TechnoEngine,
  stepKind,
} from "../src/audio/technoEngine";
import {
  droneDrive,
  droneHz,
  droneMode,
  bassHz,
  bassNote,
  reeseLevel,
  reeseSemis,
  sonarAt,
  stabMotif,
  zoneSemitones,
  entryVoice,
  arpNote,
  closedHatAt,
  dubChordAt,
  hatAt,
  kickAt,
  reeseDuckAt,
  bassEnvelope,
  metronomeAt,
  whaleAt,
  microPercAt,
  sweepPos,
  voidHz,
  snareAt,
  duckGain,
  impulseResponse,
  musicBusSwarm,
  stepEvent,
  worldAcoustic,
  worldZone,
} from "../src/audio/pattern";
import { ROUTE } from "../src/core/droste";
import {
  BPM,
  LOOP_BEATS,
  LOOP_SECONDS,
  PHRASE_BEATS,
  SEG_BOUNDS,
  SEG_HOLDS,
  DIVE_BEATS,
  SEG_BEATS,
  envOf,
  CHH_ENTRY_BARS,
  HAT_ENTRY_BARS,
  MICRO_ENTRY_BARS,
  REESE_DROP_SEMIS,
  SCORE_SWARM_CUTOFF_HZ,
  SNARE_ENTRY_BARS,
  VOID_HZ,
} from "../src/config";

const segStarts = SEG_BEATS.reduce<number[]>((a, b) => [...a, a[a.length - 1] + b], [0]);

describe("144 BPM 32-beat macro cycle engine & visual beat lock", () => {
  it("runs at 144 BPM over 96 beats (40s = 1200 exact frames): three 8-bar worlds with 1-beat dives", () => {
    expect(BPM).toBe(144);
    expect(PHRASE_BEATS).toBe(32);
    expect(DIVE_BEATS).toBe(1);
    expect(LOOP_BEATS).toBe(96);
    expect(BEAT_SECONDS).toBeCloseTo(60 / 144, 8);
    expect(EIGHTH_SECONDS).toBeCloseTo(30 / 144, 8);
    expect(LOOP_SECONDS / BEAT_SECONDS).toBeCloseTo(LOOP_BEATS, 8);
    // Exact integer frame count at 30 fps
    expect(Number.isInteger(LOOP_SECONDS * 30)).toBe(true);
  });

  it("aligns post-intro segments to 32-beat macro cycles and launches 1-beat dives on Bar 8 Beat 4", () => {
    // 3 dives closing the full [7, 5, 1] Time-Circuit: one 32-beat (8-bar) phrase each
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

  it("stays silent until a user gesture starts it, even when unmuted", () => {
    const engine = new TechnoEngine();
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
      expect(bassNote(LOOP_SIXTEENTHS + k)).toEqual(bassNote(k));
      expect(droneDrive(LOOP_BEATS + k + 0.3)).toBeCloseTo(droneDrive(k + 0.3), 12);
      expect(droneHz(LOOP_BEATS + k)).toBe(droneHz(k));
      expect(worldAcoustic(LOOP_BEATS + k)).toBe(worldAcoustic(k));
    }
    expect(stepEvent(-1)).toEqual(stepEvent(LOOP_EIGHTHS - 1));
    expect(bassNote(-1)).toEqual(bassNote(LOOP_SIXTEENTHS - 1));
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
        expect(worldAcoustic(b)).toBe(worldAcoustic(segStarts[i]));
      }
    }
  });
});

describe("drone automation", () => {
  it("keeps drive in [0, 1] and continuous except on landings (where the engine jumps, not ramps)", () => {
    const step = 1 / 64;
    for (let b = 0; b < LOOP_BEATS; b += step) {
      const d = droneDrive(b);
      expect(d).toBeGreaterThanOrEqual(0);
      expect(d).toBeLessThanOrEqual(1);
      if (segStarts.some((s) => s > b && s <= b + step)) continue;
      expect(Math.abs(droneDrive(b + step) - d)).toBeLessThan(0.01);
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
    const seen = new Set<string>();
    for (let z = 0; z < 10; z++) {
      const m = droneMode(4, z);
      expect(m).toBe(envOf(z).groove.drone);
      seen.add(m);
    }
    expect(seen.has("build")).toBe(true);
    expect(seen.has("floor")).toBe(true);
    expect(seen.has("off")).toBe(true);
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
  const notes = Array.from({ length: LOOP_SIXTEENTHS }, (_, s) => bassNote(s));
  const played = notes.flatMap((n, s) => (n ? [s] : []));

  it("keeps velocities in (0, 1] and pitches finite and positive", () => {
    for (const s of played) {
      expect(notes[s]!.vel).toBeGreaterThan(0);
      expect(notes[s]!.vel).toBeLessThanOrEqual(1);
      expect(bassHz(s, notes[s]!.semis)).toBeGreaterThan(0);
    }
  });

  it("shares one bass pattern across full and dark zones and silences muted zones", () => {
    const fullZ = Array.from({ length: 10 }, (_, z) => z).find((z) => envOf(z).groove.bass === "full");
    const darkZ = Array.from({ length: 10 }, (_, z) => z).find((z) => envOf(z).groove.bass === "dark");
    const muteZ = Array.from({ length: 10 }, (_, z) => z).find((z) => envOf(z).groove.bass === "mute");
    expect(fullZ).toBeDefined();
    expect(darkZ).toBeDefined();
    expect(muteZ).toBeDefined();
    for (let s = 0; s < LOOP_SIXTEENTHS; s++) {
      expect(bassNote(s, darkZ!)).toEqual(bassNote(s, fullZ!));
      expect(bassNote(s, muteZ!)).toBeNull();
    }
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
        expect(entryVoice(b)).toBe(envOf(worldZone(b)).voice ?? null);
      }
    }
  });

  it("sounds each voice only in its own world and never through the dive", () => {
    const inDive = (beat: number) =>
      segStarts.some((s, i) => i > 0 && beat >= s - DIVE_BEATS && beat < s);
    for (let s = 0; s < LOOP_SIXTEENTHS; s++) {
      const beat = s / 4;
      if (arpNote(s)) {
        expect(entryVoice(beat)).toBe("arp");
        expect(inDive(beat)).toBe(false);
      }
      if (s % 2 === 0 && whaleAt(s / 2)) expect(entryVoice(beat)).toBe("whale");
      const p = sweepPos(beat);
      if (p !== null) {
        expect(entryVoice(beat)).toBe("sweep");
        expect(p).toBeGreaterThanOrEqual(0);
        expect(p).toBeLessThanOrEqual(1);
      }
    }
  });

  it("triggers Zone 7's whale call on Bar 3 Beat 1 (beat 8 after landing), not on landing", () => {
    expect(whaleAt(0, 7)).toBe(false);
    expect(whaleAt(16, 7)).toBe(true);
    const hits = Array.from({ length: SEG_BEATS[0] * 2 }, (_, e) => e).filter((e) => whaleAt(e, 7));
    expect(hits).toEqual([16]);
  });

  it("sweeps Zone 0's void bandpass noise exponentially down from VOID_HZ[0] to VOID_HZ[1] across the whole section while staying audible", () => {
    const [hi, lo] = VOID_HZ;
    expect(hi).toBeGreaterThan(lo * 5);
    expect(lo).toBeGreaterThanOrEqual(180); // stays above Zone 0's 60 Hz high-pass so black-snow noise never vanishes
    expect(voidHz(0, 1)).toBeNull();
    expect(voidHz(0, 0)).toBeCloseTo(hi, 6);
    expect(voidHz(SEG_BEATS[0] / 2, 0)).toBeCloseTo(Math.sqrt(hi * lo), 6);
    expect(voidHz(SEG_BEATS[0] - 0.5, 0)!).toBeLessThan(lo * 1.3);
    expect(voidHz(LOOP_BEATS + 4, 0)).toBeCloseTo(voidHz(4, 0)!, 9);
  });

  it("locks Zone 8's hydrophone sonar ping onto a single steady pitch", () => {
    const pings = Array.from({ length: LOOP_SIXTEENTHS }, (_, s) => sonarAt(s, 8)).filter(
      (r): r is number => r !== null,
    );
    expect(pings.length).toBeGreaterThan(2);
    for (const r of pings) expect(r).toBe(1);
  });
});

describe("open hat: gated by HAT_ENTRY_BARS on the running bar count", () => {
  it("stays silent before HAT_ENTRY_BARS, then hits every offbeat eighth", () => {
    const entry = HAT_ENTRY_BARS * 8;
    for (let played = 0; played < entry; played += 3) {
      for (let e = 0; e < LOOP_EIGHTHS; e += 5) expect(hatAt(played, e)).toBe(false);
    }
    for (const played of [entry, entry + 1, entry + 1001]) {
      for (let e = 0; e < LOOP_EIGHTHS; e++) {
        expect(hatAt(played, e)).toBe(stepKind(e) === "open-hat");
      }
    }
  });
});

describe("snare: gated by the engine's running bar count, not the scene", () => {
  it("never plays before the entry bar count, then depends only on the position in the bar", () => {
    const entry = SNARE_ENTRY_BARS * 8; // eighths of music played since the engine started
    for (let played = 0; played < entry; played += 3) {
      for (let e = 0; e < LOOP_EIGHTHS; e += 5) expect(snareAt(played, e)).toBe(false);
    }
    // Once in, it sits on the loop's bar grid wherever playback started
    const bar = Array.from({ length: 8 }, (_, i) => snareAt(entry, i));
    expect(bar.some(Boolean)).toBe(true);
    for (const played of [entry, entry + 3, entry + 1001]) {
      for (let e = 0; e < LOOP_EIGHTHS; e++) expect(snareAt(played, e)).toBe(bar[e % 8]);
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

  it("kickAt stays strictly 4-on-the-floor whenever present, always accents landings and launches, and wraps cleanly", () => {
    for (let z = 0; z < 10; z++) {
      for (let i = 0; i < SEG_BEATS.length; i++) {
        const landS = segStarts[i] * 4;
        const launchS = (segStarts[i] + SEG_BEATS[i] - DIVE_BEATS) * 4;
        expect(kickAt(landS, z)?.accent).toBe(true);
        expect(kickAt(launchS, z)?.accent).toBe(true);
      }
      for (let s = 0; s < LOOP_SIXTEENTHS; s++) {
        if (s % 4 !== 0) {
          expect(kickAt(s, z)).toBeNull();
        }
      }
      for (const s of [0, 7, 33, 95]) {
        expect(kickAt(LOOP_SIXTEENTHS + s, z)).toEqual(kickAt(s, z));
      }
    }
  });

  it("closedHatAt stays silent before CHH_ENTRY_BARS and during dive beats, with bounded params", () => {
    const entry = CHH_ENTRY_BARS * 8;
    for (let played = 0; played < entry; played += 3) {
      for (let s = 0; s < LOOP_SIXTEENTHS; s += 7) {
        expect(closedHatAt(played, s, 1)).toBeNull();
      }
    }
    let fired = 0;
    for (let z = 0; z < 10; z++) {
      for (let s = 0; s < LOOP_SIXTEENTHS; s++) {
        const h = closedHatAt(entry, s, z);
        if (!h) continue;
        expect(inDive(s / 4)).toBe(false);
        expect(h.vel).toBeGreaterThan(0);
        expect(h.vel).toBeLessThanOrEqual(1);
        expect(h.decayScale).toBeGreaterThan(0);
        expect(h.pan).toBeGreaterThanOrEqual(-1);
        expect(h.pan).toBeLessThanOrEqual(1);
        fired++;
      }
    }
    expect(fired).toBeGreaterThan(0);
  });

  it("microPercAt stays silent before MICRO_ENTRY_BARS and during dive beats, with valid FM params", () => {
    const entry = MICRO_ENTRY_BARS * 8;
    for (let played = 0; played < entry; played += 3) {
      for (let s = 0; s < LOOP_SIXTEENTHS; s += 7) {
        expect(microPercAt(played, s, 3)).toBeNull();
      }
    }
    let fired = 0;
    for (let z = 0; z < 10; z++) {
      for (let s = 0; s < LOOP_SIXTEENTHS; s++) {
        const m = microPercAt(entry, s, z);
        if (!m) continue;
        expect(inDive(s / 4)).toBe(false);
        expect(["rim", "clave", "tom"]).toContain(m.kind);
        expect(Number.isFinite(m.semis)).toBe(true);
        expect(m.vel).toBeGreaterThan(0);
        expect(m.vel).toBeLessThanOrEqual(1);
        expect(m.pan).toBeGreaterThanOrEqual(-1);
        expect(m.pan).toBeLessThanOrEqual(1);
        fired++;
      }
    }
    expect(fired).toBeGreaterThan(0);
  });

  it("dubChordAt stays silent during dive beats and fires sparsely with valid velocity", () => {
    let fired = 0;
    for (let z = 0; z < 10; z++) {
      for (let s = 0; s < LOOP_SIXTEENTHS; s++) {
        const c = dubChordAt(200, s, z);
        if (!c) continue;
        expect(inDive(s / 4)).toBe(false);
        expect(c.vel).toBeGreaterThan(0);
        expect(c.vel).toBeLessThanOrEqual(1);
        fired++;
      }
    }
    expect(fired).toBeGreaterThan(0);
  });
});

describe("steering: zone-dependent score functions honour an explicit zone", () => {
  it("plays the given zone's world instead of the lore's, wherever in the loop", () => {
    for (let z = 0; z < 10; z++) {
      for (const beat of [1, 40, 70]) {
        expect(entryVoice(beat, z)).toBe(envOf(z).voice ?? null);
        // Same zone, same key, wherever it is played
        expect(droneHz(beat, z)).toBe(droneHz(beat + 32, z));
        expect(bassHz(beat * 4, 0, z)).toBeCloseTo(droneHz(beat, z) * 2, 9);
        expect(sweepPos(beat, z) !== null).toBe(entryVoice(beat, z) === "sweep");
      }
    }
  });
});

describe("metronome: the instrument's clock, in worlds whose groove asks for it", () => {
  for (let zone = 0; zone < 10; zone++) {
    it(`zone ${zone}: one click on every beat if its groove has the metronome, else none; never between beats`, () => {
      const on = envOf(zone).groove.metronome === true;
      for (let e = 0; e < LOOP_BEATS * 2; e++) {
        const m = metronomeAt(e, zone);
        if (on && e % 2 === 0) expect(m).not.toBeNull();
        else expect(m).toBeNull();
      }
      expect(metronomeAt(LOOP_BEATS * 2, zone)).toEqual(metronomeAt(0, zone)); // periodic across the seam
    });
  }
});

describe("bass envelope: a world's groove can tighten (or loosen) the whole bass ADSR", () => {
  for (let zone = 0; zone < 10; zone++) {
    it(`zone ${zone}: gate, release and filter pluck all scale by its groove.bassGate (1 if unset)`, () => {
      const k = envOf(zone).groove.bassGate ?? 1;
      const e = bassEnvelope(zone);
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
        const live = reeseLevel(s / 4, zone) !== null;
        expect(reeseDuckAt(s, zone)).toBe(reese && live && bassNote(s, zone) !== null);
      }
      expect(reeseDuckAt(LOOP_BEATS * 4 + 6, zone)).toBe(reeseDuckAt(6, zone));
    });
  }

  it("holds root through the first half of a Reese world and drops by REESE_DROP_SEMIS at the halfway mark", () => {
    const half = SEG_BEATS[0] / 2;
    expect(reeseSemis(0, 4)).toBe(0);
    expect(reeseSemis(half - 0.5, 4)).toBe(0);
    expect(reeseSemis(half, 4)).toBe(-REESE_DROP_SEMIS);
    expect(reeseSemis(SEG_BEATS[0] - 0.5, 4)).toBe(-REESE_DROP_SEMIS);
    expect(reeseSemis(LOOP_BEATS + half, 4)).toBe(-REESE_DROP_SEMIS);
    expect(reeseSemis(half, 1)).toBeNull();
  });
});

describe("sparing non-pentatonic color", () => {
  const PENTATONIC = new Set([0, 3, 5, 7, 10]);
  const isPentatonic = (semis: number) => PENTATONIC.has(((semis % 12) + 12) % 12);
  const segSixteenths = SEG_BEATS[0] * 4;

  it("bass stays almost entirely root/octave with one Phrygian b2 turnaround per phrase", () => {
    const hits = Array.from({ length: segSixteenths }, (_, s) => bassNote(s, 1)).filter(
      (n): n is NonNullable<typeof n> => n !== null,
    );
    const outside = hits.filter((n) => !isPentatonic(n.semis));
    expect(hits.length).toBeGreaterThan(20);
    expect(outside.length).toBe(1);
    expect(outside[0].semis).toBe(1);
  });

  it("Zone 5 electro arp stays overwhelmingly pentatonic with one flat-6 inflection per 4-bar cycle", () => {
    const hits = Array.from({ length: segSixteenths }, (_, s) => arpNote(s, 5)).filter(
      (n): n is NonNullable<typeof n> => n !== null,
    );
    const outside = hits.filter((n) => !isPentatonic(n.semis));
    expect(hits.length).toBeGreaterThan(40);
    expect(outside.length).toBe(1);
    expect(outside[0].semis).toBe(8);
  });

  it("dark dub chord shifts one voice out of pentatonic (b6) only on the second half of the phrase", () => {
    const hits = Array.from({ length: segSixteenths }, (_, s) => dubChordAt(200, s, 1)).filter(
      (c): c is NonNullable<typeof c> => c !== null,
    );
    expect(hits.length).toBe(2);
    expect(hits[0].semis.every(isPentatonic)).toBe(true);
    expect(hits[1].semis.filter((n) => !isPentatonic(n))).toEqual([8]);
  });
});
