/**
 * The groove: the score's rhythm layer. What the kit (kick, hats, snare, metronome, micro-percussion,
 * dub chord) and the bass play at each moment of a world, by its `WorldClock` and its part's
 * `groove`. Pure; the techno engine plays it and the swarm shakes to its kick (a conceit).
 */
import { DIVE_BEATS, LOOP_BEATS } from "../config";
import { hnoise } from "../core/anim";
import { type WorldClock, onDiveBeat } from "../core/clock";
import type { World } from "../core/score";

// Entries: bars of music played since audio started (whatever the scene) before a layer comes in
export const HAT_ENTRY_BARS = 8; // bars of music played (since audio started) before the open hat comes in
export const SNARE_ENTRY_BARS = 16; // bars of music played (since audio started) before the snare comes in
export const CHH_ENTRY_BARS = 4; // bars of music played before the sparse skittering closed hat enters
export const MICRO_ENTRY_BARS = 4; // bars of music played before polymetric micro-percussion enters
export const CHH_PAN_SPREAD = 0.35; // deterministic stereo pan drift half-width
export const CHH_RATCHET_RATE = 0.24; // chance an active closed hat fires a quiet 32nd-note skitter ghost

const LOOP_SIXTEENTHS = LOOP_BEATS * 4;

function wrap(x: number, n: number): number {
  return ((x % n) + n) % n;
}

/** What plays on a loop eighth: the kick on the beat, the open hat off it. */
export type StepKind = "kick" | "open-hat";

export function stepKind(eighthIdx: number): StepKind {
  return wrap(eighthIdx, 2) === 0 ? "kick" : "open-hat";
}

/**
 * Per-zone kick hit on loop sixteenth `s`: strictly 4-on-the-floor whenever present, and always
 * accents landings (Bar 1 Beat 1) and dive launches (Bar 8 Beat 4) across every zone.
 */
export function kickAt(
  s: number,
  c: WorldClock,
  w: World,
): { accent: boolean; vel: number } | null {
  const i = wrap(s, LOOP_SIXTEENTHS);
  if (i % 4 !== 0) return null;
  if (c.since === 0 || c.until === DIVE_BEATS) return { accent: true, vel: 1 };
  switch (w.part.groove.kick) {
    case "four":
      return { accent: false, vel: 1 };
    case "none":
      return null;
    case "dropout":
      return hnoise(0x001d, i) > 0.42 ? { accent: false, vel: 0.72 } : null;
  }
}

// ── Hats, metronome & snare ─────────────────────────────────────────────────────────────────────────
/**
 * Whether the open hat hits on loop eighth `e`, once `played` eighths of music have gone by since
 * the engine started: enters after HAT_ENTRY_BARS (the first transition from beat 1).
 */
export function hatAt(played: number, e: number): boolean {
  if (played < HAT_ENTRY_BARS * 8) return false;
  return stepKind(e) === "open-hat";
}

/**
 * Metronome: the instrument's clock, one click per beat ("tick" on each bar's downbeat, else "tock"),
 * in worlds whose groove asks for it.
 */
export function metronomeAt(e: number, w: World): "tick" | "tock" | null {
  if (!w.part.groove.metronome) return null;
  const i = wrap(e, LOOP_BEATS * 2);
  if (i % 2 !== 0) return null;
  return (i / 2) % 4 === 0 ? "tick" : "tock";
}

/**
 * Whether the snare hits on loop eighth `e`, once `played` eighths of music have gone by since the
 * engine started: gated by the zone's groove profile and sitting on the bar backbeat.
 */
export function snareAt(
  played: number,
  e: number,
  w: World,
): boolean {
  if (played < SNARE_ENTRY_BARS * 8) return false;
  if (!w.part.groove.snare) return false;
  const inBar = wrap(e, 8);
  return inBar === 2 || inBar === 6; // backbeat: Beats 2 and 4
}

/**
 * Sparse 16th-note skittering closed hi-hat (~35% density, sitting in the cracks after offbeat
 * open hats so each hit cleanly chokes the ringing open hat). Stripped on the dive beat.
 */
const CHH_PATTERN: readonly (number | null)[] = [
  null, null, null, 0.78,
  0.42, null, null, 0.85,
  null, null, null, 0.74,
  null, 0.55, null, 0.9,
];

export function closedHatAt(
  played: number,
  s: number,
  c: WorldClock,
  w: World,
): { vel: number; decayScale: number; pan: number; ratchet: boolean } | null {
  if (played < CHH_ENTRY_BARS * 8) return null;
  const i = wrap(s, LOOP_SIXTEENTHS);
  if (onDiveBeat(c) || !w.part.groove.chh) return null;
  const step = Math.round(c.since * 4);
  const inBar = step % 16;
  const bar = Math.floor(step / 16);
  // Sparse pattern: skip step 13 on odd bars, add subtle downbeat ghost on odd bars
  let baseVel = CHH_PATTERN[inBar];
  if (inBar === 13 && bar % 2 === 1) baseVel = null;
  if (inBar === 0 && bar % 2 === 1) baseVel = 0.36;
  if (baseVel === null) return null;
  const vel = Math.min(1, baseVel * (0.76 + 0.24 * hnoise(0xc441, w.zone, i)));
  const decayScale = 0.45 + 0.85 * vel;
  const pan = (hnoise(0xc442, w.zone, i) * 2 - 1) * CHH_PAN_SPREAD;
  const ratchet = (inBar === 7 || inBar === 15) && hnoise(0xc443, w.zone, i) < CHH_RATCHET_RATE;
  return { vel, decayScale, pan, ratchet };
}

/**
 * Restrained Villalobos-style polymetric micro-percussion (odd 5/16 or 7/16 cycle) in zones that
 * enable it; silent before MICRO_ENTRY_BARS and stripped on the dive beat.
 */
export function microPercAt(
  played: number,
  s: number,
  c: WorldClock,
  w: World,
): { kind: "rim" | "clave" | "tom"; semis: number; vel: number; pan: number; echoThrow: boolean } | null {
  if (played < MICRO_ENTRY_BARS * 8) return null;
  const i = wrap(s, LOOP_SIXTEENTHS);
  const spec = w.part.groove.micro;
  if (onDiveBeat(c) || !spec) return null;
  const step = Math.round(c.since * 4);
  const pos = step % spec.cycle;
  const primary = pos === 0;
  const ghost = pos === 2 && step % 4 !== 0 && hnoise(0x51a0, w.zone, i) < 0.45;
  if (!primary && !ghost) return null;
  const scale = spec.kind === "tom" ? [0, 3, 7, 10] : [0, 5, 7];
  const semis = scale[Math.floor(hnoise(0x51a1, w.zone, i) * scale.length) % scale.length];
  const vel = primary
    ? 0.65 + 0.3 * hnoise(0x51a2, w.zone, i)
    : 0.34 + 0.2 * hnoise(0x51a2, w.zone, i);
  const pan = (hnoise(0x51a3, w.zone, i) * 2 - 1) * 0.55;
  const echoThrow = primary && hnoise(0x51a4, w.zone, i) < 0.28;
  return { kind: spec.kind, semis, vel, pan, echoThrow };
}

/**
 * Ghostly dark dub chord stab: fires once every 4 bars off the beat in zones that enable it;
 * silent before CHH_ENTRY_BARS and stripped on the dive beat.
 */
export function dubChordAt(
  played: number,
  s: number,
  c: WorldClock,
  w: World,
): { vel: number; semis: readonly [number, number, number] } | null {
  if (played < CHH_ENTRY_BARS * 8) return null;
  const i = wrap(s, LOOP_SIXTEENTHS);
  if (onDiveBeat(c) || !w.part.groove.chord) return null;
  const step = Math.round(c.since * 4);
  if (step % 64 !== 22) return null;
  // First stab: minor triad; second half of the phrase bends the fifth up to the flat-6th
  const semis: readonly [number, number, number] = Math.floor(step / 64) % 2 === 1 ? [0, 3, 8] : [0, 3, 7];
  return { vel: 0.72 + 0.25 * hnoise(0xd0b0, w.zone, i), semis };
}

// ── Bass score ───────────────────────────────────────────────────────────────────────────────
/** One bass hit: semitones from the world's bass root, and velocity. */
export interface BassNote {
  readonly semis: number;
  readonly vel: number;
}

const A = 1.0; // accent
const N = 0.8; // plain hit (no ghosts: a machine, not a player)
const n = (semis: number, vel = N): BassNote => ({ semis, vel });
type Bar = readonly (BassNote | null)[];
const _ = null;

/**
 * Minimal electro: one bar, the whole phrase, running on through the dive. Straight paired
 * root pulses on the "&"/"a" off the kick (the kick owns every downbeat); the octave answers on
 * Beats 2 and 4. 16 sixteenths.
 */
// prettier-ignore
const BAR: Bar = [
  _, _, n(0, A), n(0),  _, _, n(0, A), n(12),
  _, _, n(0, A), n(0),  _, _, n(0, A), n(12),
];

/** The bass note on loop sixteenth `s`: one canonical pattern across zones (full/dark/dropout) or muted, always stripped on the dive beat. */
export function bassNote(s: number, c: WorldClock, w: World): BassNote | null {
  const i = wrap(s, LOOP_SIXTEENTHS);
  if (onDiveBeat(c)) return null;
  const mode = w.part.groove.bass;
  if (mode === "mute") return null;
  const step = Math.round(c.since * 4);
  const inBar = step % 16;
  const bar = Math.floor(step / 16);
  // Sparing Phrygian flat-2 turnaround on the final sixteenth of every fourth bar
  const hit = bar % 4 === 3 && inBar === 15 ? n(1, A) : BAR[inBar];
  if (!hit) return null;
  if (mode === "dropout") {
    return hnoise(0x0b55, i) > 0.48 ? { semis: hit.semis, vel: hit.vel * 0.78 } : null;
  }
  return hit;
}

