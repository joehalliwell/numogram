/** Pure audio score: what plays on each eighth and how hard the drone is driven, derived from the segment table. */

import {
  DIVE_BEATS,
  DRONE_BUILD_CURVE,
  DRONE_SEMITONES,
  DUCK_DEPTH,
  DUCK_RELEASE,
  LOOP_BEATS,
  PHRASE_BEATS,
  SEG_BEATS,
  SEGMENTS,
} from "../config";
import { hnoise } from "../core/anim";
import { ROUTE } from "../core/droste";
import type { Acoustic } from "../core/types";

export const DRONE_HZ = 440 * 2 ** (DRONE_SEMITONES / 12);

/** Minor pentatonic, semitones above the root. */
export const MINOR_PENTATONIC = [0, 3, 5, 7, 10] as const;

/**
 * Zone z is scale degree z: the ten zones fill exactly two octaves, so syzygy partners mirror
 * about the middle and each pair spans as many degrees as its current.
 */
export function zoneSemitones(zone: number): number {
  return 12 * Math.floor(zone / 5) + MINOR_PENTATONIC[zone % 5];
}

export type StepKind = "kick" | "open-hat";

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

export function stepKind(eighthIdx: number): StepKind {
  return wrap(eighthIdx, 2) === 0 ? "kick" : "open-hat";
}

export function stepEvent(eighthIdx: number): StepEvent {
  const s = wrap(eighthIdx, LOOP_EIGHTHS);
  const kind = stepKind(s);
  const { seg, x } = segAt(s / 2);
  const launch = SEG_BEATS[seg] - DIVE_BEATS;
  return {
    kind,
    accent: kind === "kick" && (x === 0 || x === launch),
    lift: kind === "open-hat" && Math.abs(x - launch) === 0.5,
    land: kind === "kick" && x === 0,
  };
}

/** The zone each world remerges on: the one the previous dive passed through (as the scene has it). */
export function worldZone(beat: number): number {
  const n = SEG_BEATS.length;
  return ROUTE[(segAt(beat).seg + n - 1) % n];
}

/** Drone pitch: the world's zone as a pitch class in the drone octave; it retunes only on landings. */
export function droneHz(beat: number): number {
  return DRONE_HZ * 2 ** (MINOR_PENTATONIC[worldZone(beat) % 5] / 12);
}

/** The acoustic of the world playing at this beat (from its SEGMENTS entry). */
export function worldAcoustic(beat: number): Acoustic {
  return SEGMENTS[segAt(beat).seg].acoustic;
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

/**
 * Drone drive in [0, 1]: rests through the intro, builds through the 8-bar phrase to a peak at
 * the dive, then cuts to rest on the landing: a new universe. Continuous everywhere else.
 */
export function droneDrive(beat: number): number {
  const { seg, x } = segAt(beat);
  const phraseStart = SEG_BEATS[seg] - PHRASE_BEATS;
  return Math.max(0, Math.min(1, (x - phraseStart) / PHRASE_BEATS)) ** DRONE_BUILD_CURVE;
}

/** Kick sidechain on the drone, `sec` after the hit (matches a Web Audio setTargetAtTime release). */
export function duckGain(sec: number): number {
  return 1 - DUCK_DEPTH * Math.exp(-Math.max(0, sec) / DUCK_RELEASE);
}
