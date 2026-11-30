/**
 * Pure audio score: pitch (the drone and its roots), the drone's drive, the entry voices' shared
 * timing and each world's acoustics, by its `WorldClock`. The rhythm is the groove (`score/groove.ts`).
 */

import {
  DIVE_BEATS,
  DRONE_BUILD_CURVE,
  DRONE_SEMITONES,
  DUCK_DEPTH,
  DUCK_RELEASE,
  LOOP_BEATS,
  PHRASE_BEATS,
  SEG_BEATS,
  STAB_MOTIF_STEP,
  SWEEP_FADE_BEATS,
  WHINE_EFFORT_FULL,
  WHINE_HZ,
  PAN_EFFORT_FULL,
  TECHNO_SWARM_CUTOFF_HZ,
  TECHNO_SWARM_GAIN_CURVE,
  BASS_ENV_DECAY,
  BASS_GATE,
  BPM,
} from "../config";
import { hnoise } from "../core/anim";
import { ROUTE } from "../core/droste";
import type { Acoustic, EntryVoice } from "../core/types";
import type { World } from "../core/score";
import { type WorldClock, loopClock, ramp } from "../core/clock";
import { type StepKind, bassNote, stepKind } from "../score/groove";

export const DRONE_HZ = 440 * 2 ** (DRONE_SEMITONES / 12);

/** Minor pentatonic, semitones above the root. */
const MINOR_PENTATONIC = [0, 3, 5, 7, 10] as const;

/**
 * Zone z is scale degree z: the ten zones fill exactly two octaves, so syzygy partners mirror
 * about the middle and each pair spans as many degrees as its current.
 */
export function zoneSemitones(zone: number): number {
  return 12 * Math.floor(zone / 5) + MINOR_PENTATONIC[zone % 5];
}


export interface StepEvent {
  kind: StepKind;
  /** Kick on a landing (Bar 1 Beat 1) or a dive launch (Bar 8 Beat 4). */
  accent: boolean;
  /** Open hat either side of a dive launch. */
  lift: boolean;
  /** Kick on a landing: the drone cuts here rather than ramping. */
  land: boolean;
}

const LOOP_EIGHTHS = LOOP_BEATS * 2;
const SEG_STARTS = SEG_BEATS.reduce<number[]>((a, b) => [...a, a[a.length - 1] + b], [0]);

/** Distinct dark drone root per zone (semitones from DRONE_HZ), preserving original odd-zone roots (incl. Zone 9's plaintive core register). */
const ZONE_DRONE_SEMIS: readonly number[] = [-5, 3, 6, 7, 1, 0, -2, 5, -4, 10];

function wrap(x: number, n: number): number {
  return ((x % n) + n) % n;
}

/** Segment index and beats since its landing for a loop beat. */
function segAt(beat: number): { seg: number; x: number } {
  const b = wrap(beat, LOOP_BEATS);
  let seg = 0;
  while (seg < SEG_BEATS.length - 1 && b >= SEG_STARTS[seg + 1]) seg++;
  return { seg, x: b - SEG_STARTS[seg] };
}

/** Segment index of a loop beat. */
export function segmentOf(beat: number): number {
  return segAt(beat).seg;
}

/** Beats from a loop beat to the end of its segment (the next landing). */
export function beatsToCut(beat: number): number {
  const { seg, x } = segAt(beat);
  return SEG_BEATS[seg] - x;
}

/**
 * The bass envelope (s): note length (BASS_GATE of a sixteenth), release after it, and the filter
 * pluck's time constant (BASS_ENV_DECAY), all scaled by the world's `groove.bassGate` (lower = tighter).
 */
export function bassEnvelope(w?: World): { gate: number; release: number; decay: number } {
  const k = w === undefined ? 1 : (w.part.groove.bassGate ?? 1);
  return { gate: BASS_GATE * (15 / BPM) * k, release: 0.012 * k, decay: BASS_ENV_DECAY * k };
}


export function stepEvent(eighthIdx: number): StepEvent {
  const s = wrap(eighthIdx, LOOP_EIGHTHS);
  const kind = stepKind(s);
  const c = loopClock(s / 2);
  const launch = c.until === DIVE_BEATS;
  return {
    kind,
    accent: kind === "kick" && (c.since === 0 || launch),
    lift: kind === "open-hat" && Math.abs(c.until! - DIVE_BEATS) === 0.5,
    land: kind === "kick" && c.since === 0,
  };
}

/** The zone each world remerges on: the one the previous dive passed through (as the scene has it). */
export function worldZone(beat: number): number {
  const n = SEG_BEATS.length;
  return ROUTE[(segAt(beat).seg + n - 1) % n];
}

/** Drone pitch: the world's zone root in the drone register; it retunes only on landings. */
export function droneHz(beat: number, zone = worldZone(beat)): number {
  const semis = ZONE_DRONE_SEMIS[((zone % 10) + 10) % 10];
  return DRONE_HZ * 2 ** (semis / 12);
}


// ── Zone entry voices ────────────────────────────────────────────────────────────────────────
/** The world's entry voice, if any. */
export function entryVoice(w: World): EntryVoice | null {
  return w.part.voice ?? null;
}

/** Sweep position in [0, 1] across the phrase, or null outside a sweep world. */
export function sweepPos(c: WorldClock, w: World): number | null {
  if (entryVoice(w) !== "sweep") return null;
  return phraseProgress(c);
}

/** How far through its phrase (PHRASE_BEATS from the landing) a world is, in [0, 1]; flat after it. */
export function phraseProgress(c: WorldClock): number {
  return ramp(c, PHRASE_BEATS);
}

/** Sweep fade-in after landing, in [0, 1]. */
export function sweepFade(c: WorldClock): number {
  return ramp(c, SWEEP_FADE_BEATS);
}

// ── Servo whine ──────────────────────────────────────────────────────────────────────────────
/**
 * The roll servo's motor whine from its effort alone (engagement x the error it is squaring away):
 * the harder it pulls, the louder and higher it strains. Free roll (dive spin, coasting) is silent.
 */
export function servoWhine(roll: { angle: number; target: number; servo: number }): { level: number; hz: number } {
  const d = roll.target - roll.angle;
  const err = Math.abs(Math.atan2(Math.sin(d), Math.cos(d)));
  const effort = Math.max(0, Math.min(1, roll.servo)) * err;
  return effortWhine(effort / WHINE_EFFORT_FULL, WHINE_HZ);
}

/** A pan servo's whine from its axis's tracking error (mass minus camera), silent when not tracking. */
export function panWhine(err: number, tracking: boolean): { level: number; hz: number } {
  return effortWhine(tracking ? Math.abs(err) / PAN_EFFORT_FULL : 0, WHINE_HZ);
}

/** A motor straining at normalised effort `e`: louder and higher together, both from `e` alone. */
function effortWhine(e: number, hz: readonly [number, number]): { level: number; hz: number } {
  const c = Math.max(0, Math.min(1, e));
  return { level: c ** 0.7, hz: hz[0] * (hz[1] / hz[0]) ** c };
}


// ── Stab motif ───────────────────────────────────────────────────────────────────────────────
/**
 * The active zone's motif: a kitchen-appliance chime, a little pentatonic "1-3-5-8" arpeggio on
 * STAB_MOTIF_STEP steps (scale degrees d, d+2, d+4, d+5) starting on the zone's own pitch class.
 * Its shape follows the region: the Time-Circuit chimes up, the Warp (3, 6) goes up and back round,
 * the Plex (0, 9) comes down.
 * `degree` is a scale degree for zoneSemitones; `at` is in beats from the trigger.
 */
export function stabMotif(zone: number): { degree: number; at: number; vel: number }[] {
  const d = zone % 5;
  const up = [d, d + 2, d + 4, d + 5];
  const shape =
    zone === 3 || zone === 6
      ? [d, d + 2, d + 4, d + 2]
      : zone === 0 || zone === 9
        ? [...up].reverse()
        : up;
  return shape.map((degree, i) => ({ degree, at: i * STAB_MOTIF_STEP, vel: i === shape.length - 1 ? 1 : 0.8 }));
}

/** Whether the Reese ducks under the bass on loop sixteenth `s`: on every bass note of a Reese world. */
export function reeseDuckAt(s: number, c: WorldClock, w: World): boolean {
  return entryVoice(w) === "reese" && bassNote(s, c, w) !== null;
}

/** Bass pitch: the world's root an octave above the drone, `semis` up from it. */
export function bassHz(s: number, semis: number, zone = worldZone(wrap(s, LOOP_BEATS * 4) / 4)): number {
  return droneHz(wrap(s, LOOP_BEATS * 4) / 4, zone) * 2 * 2 ** (semis / 12);
}

/** How the world colours the non-diegetic rhythm track. */
export function technoAcoustic(w: World): Acoustic {
  return (w.part.techno ?? w.part.acoustic);
}

/** The world's acoustic. */
export function worldAcoustic(w: World): Acoustic {
  return w.part.acoustic;
}

/**
 * Synthetic stereo room: decorrelated `hnoise` under an exponential decay to -60 dB at `seconds`,
 * through a one-pole lowpass whose pole is `damp` (higher = darker tail).
 */
export function impulseResponse(
  seconds: number,
  damp: number,
  sampleRate: number,
  seed: number,
): [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] {
  const n = Math.round(seconds * sampleRate);
  const k = Math.log(1000) / n; // amplitude -60 dB at the end
  const out: [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] = [new Float32Array(n), new Float32Array(n)];
  for (let ch = 0; ch < 2; ch++) {
    let y = 0;
    for (let i = 0; i < n; i++) {
      const x = (hnoise(seed, ch, i) * 2 - 1) * Math.exp(-k * i);
      y = (1 - damp) * x + damp * y;
      out[ch][i] = y;
    }
  }
  return out;
}

/** Drone behaviour in the world playing at `beat`: builds over the phrase, holds at the low floor growl, or off. */
export function droneMode(w: World): "build" | "floor" | "off" {
  return w.part.groove.drone;
}

/**
 * Drone drive in [0, 1]: rests through the intro, builds through the 8-bar phrase to a peak at
 * the dive, then cuts to rest on the landing: a new universe. Continuous everywhere else.
 */
export function droneDrive(c: WorldClock): number {
  return phraseProgress(c) ** DRONE_BUILD_CURVE;
}

/** Kick sidechain on the drone, `sec` after the hit (matches a Web Audio setTargetAtTime release). */
export function duckGain(sec: number): number {
  return 1 - DUCK_DEPTH * Math.exp(-Math.max(0, sec) / DUCK_RELEASE);
}

/**
 * Music (score) bus gain and low-pass cutoff driven by the visual swarm gain (`signalGain`).
 * During boot or shock re-lock (`inBoot`), a white-rail flash (`>= 2`) keeps the gate shut.
 */
export function technoBusSwarm(
  signalGain: number,
  inBoot = false,
): { gain: number; cutoffHz: number } {
  const effective = inBoot && signalGain >= 2.0 ? 0 : signalGain;
  const g = Math.max(0, Math.min(1, effective));
  const [c0, c1] = TECHNO_SWARM_CUTOFF_HZ;
  return {
    gain: g ** TECHNO_SWARM_GAIN_CURVE,
    cutoffHz: c0 * (c1 / c0) ** g,
  };
}
