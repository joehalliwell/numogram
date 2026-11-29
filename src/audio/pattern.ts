/** Pure audio score: what plays on each eighth and how hard the drone is driven, derived from the segment table. */

import {
  CHH_ENTRY_BARS,
  CHH_PAN_SPREAD,
  CHH_RATCHET_RATE,
  DIVE_BEATS,
  DRONE_BUILD_CURVE,
  DRONE_SEMITONES,
  DUCK_DEPTH,
  DUCK_RELEASE,
  LOOP_BEATS,
  MICRO_ENTRY_BARS,
  PHRASE_BEATS,
  SEG_BEATS,
  HAT_ENTRY_BARS,
  SNARE_ENTRY_BARS,
  STAB_MOTIF_STEP,
  SWEEP_FADE_BEATS,
  envOf,
  scoreAcousticOf,
  DEEP_BUBBLE_RATE,
  EYE_FALL_SEMIS,
  EYE_TCH_RATE,
  WHINE_EFFORT_FULL,
  WHINE_HZ,
  PAN_EFFORT_FULL,
  SCORE_SWARM_CUTOFF_HZ,
  SCORE_SWARM_GAIN_CURVE,
  BASS_ENV_DECAY,
  BASS_GATE,
  BPM,
  REESE_DROP_SEMIS,
  VOID_HZ,
} from "../config";
import { hnoise } from "../core/anim";
import { ROUTE } from "../core/droste";
import type { Acoustic, EntryVoice } from "../core/types";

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
const LOOP_SIXTEENTHS = LOOP_BEATS * 4;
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
export function bassEnvelope(zone?: number): { gate: number; release: number; decay: number } {
  const k = zone === undefined ? 1 : (envOf(zone).groove.bassGate ?? 1);
  return { gate: BASS_GATE * (15 / BPM) * k, release: 0.012 * k, decay: BASS_ENV_DECAY * k };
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

/** Drone pitch: the world's zone root in the drone register; it retunes only on landings. */
export function droneHz(beat: number, zone = worldZone(beat)): number {
  const semis = ZONE_DRONE_SEMIS[((zone % 10) + 10) % 10];
  return DRONE_HZ * 2 ** (semis / 12);
}

/**
 * Per-zone kick hit on loop sixteenth `s`: strictly 4-on-the-floor whenever present, and always
 * accents landings (Bar 1 Beat 1) and dive launches (Bar 8 Beat 4) across every zone.
 */
export function kickAt(
  s: number,
  zone = worldZone(wrap(s, LOOP_SIXTEENTHS) / 4),
): { accent: boolean; vel: number } | null {
  const i = wrap(s, LOOP_SIXTEENTHS);
  if (i % 4 !== 0) return null;
  const { seg, x } = segAt(i / 4);
  const launch = SEG_BEATS[seg] - DIVE_BEATS;
  if (x === 0 || x === launch) return { accent: true, vel: 1 };
  switch (envOf(zone).groove.kick) {
    case "four":
      return { accent: false, vel: 1 };
    case "none":
      return null;
    case "dropout":
      return hnoise(0x001d, i) > 0.42 ? { accent: false, vel: 0.72 } : null;
  }
}

// ── Zone entry voices ────────────────────────────────────────────────────────────────────────
/** The entry voice of the world playing at this beat (by the zone it remerged on), if any. */
export function entryVoice(beat: number, zone = worldZone(beat)): EntryVoice | null {
  return envOf(zone).voice ?? null;
}

/** Beats since landing, and whether this beat is in the world's playable span (not the dive). */
function inWorld(beat: number): { x: number; live: boolean } {
  const { seg, x } = segAt(beat);
  return { x, live: x < SEG_BEATS[seg] - DIVE_BEATS };
}

/** Sweep position in [0, 1] across the world (landing -> dive), or null outside a sweep world. */
export function sweepPos(beat: number, zone = worldZone(beat)): number | null {
  if (entryVoice(beat, zone) !== "sweep") return null;
  const { seg, x } = segAt(beat);
  return Math.min(1, x / SEG_BEATS[seg]);
}

/** Void low-pass cutoff (Hz), swept exponentially down over the whole section, or null outside a void world. */
export function voidHz(beat: number, zone = worldZone(beat)): number | null {
  if (entryVoice(beat, zone) !== "void") return null;
  const [hi, lo] = VOID_HZ;
  return hi * (lo / hi) ** phraseProgress(beat);
}

/** How far through its world a beat is, in [0, 1) (landing -> next landing). */
export function phraseProgress(beat: number): number {
  const { seg, x } = segAt(beat);
  return x / SEG_BEATS[seg];
}

/**
 * The breath line at this beat: a single held note, the world's root (semitones above it), or null
 * outside a breath world. No melody: it moves only by breathing (see breathSwell).
 */
export function breathLine(beat: number, zone = worldZone(beat)): number | null {
  return entryVoice(beat, zone) === "breath" ? 0 : null;
}

/** The breath's in-and-out over every 4 bars from landing, in [0, 1] (0 at landing, 1 mid-breath). */
export function breathSwell(beat: number): number {
  return Math.sin((Math.PI * segAt(beat).x) / 16) ** 2;
}

/** Beating Reese fade-in in [0, 1] across a reese world, or null outside one. */
export function reeseLevel(beat: number, zone = worldZone(beat)): number | null {
  if (entryVoice(beat, zone) !== "reese") return null;
  return sweepFade(beat);
}

/** Reese pitch offset (semitones from its world root): holds root through the first half, drops by REESE_DROP_SEMIS at the halfway mark. */
export function reeseSemis(beat: number, zone = worldZone(beat)): number | null {
  if (entryVoice(beat, zone) !== "reese") return null;
  return phraseProgress(beat) >= 0.5 ? -REESE_DROP_SEMIS : 0;
}

/** Hydrophone sonar ping on loop sixteenth `s` in a deep world: pitch ratio, or null (never on dive). */
export function sonarAt(
  s: number,
  zone = worldZone(wrap(s, LOOP_SIXTEENTHS) / 4),
): number | null {
  const i = wrap(s, LOOP_SIXTEENTHS);
  const beat = i / 4;
  const { x, live } = inWorld(beat);
  if (entryVoice(beat, zone) !== "deep" || !live) return null;
  if (Math.round(x * 4) % 32 !== 10) return null;
  return 1.0 + 0.16 * hnoise(0x504a, i);
}

/** Heavy clangorous iron-plate strike on loop sixteenth `s` in a core world: velocity, or null (never on dive). */
export function coreStrikeAt(
  s: number,
  zone = worldZone(wrap(s, LOOP_SIXTEENTHS) / 4),
): number | null {
  const i = wrap(s, LOOP_SIXTEENTHS);
  const beat = i / 4;
  const { x, live } = inWorld(beat);
  if (entryVoice(beat, zone) !== "core" || !live) return null;
  const step = Math.round(x * 4) % 32;
  if (step === 6) return 0.95;
  if (step === 22) return 0.8;
  if (step === 28) return 0.65;
  return null;
}

/** The buzz's electro bursts: 5 hits spread over a bar of 16ths, off the downbeat. */
const BUZZ_HITS = 5;

/**
 * The buzz gate on loop sixteenth `s`: 1 on a burst, 0 between (the swarm stays faintly there), or
 * null outside a buzz world.
 */
export function buzzGate(s: number, zone = worldZone(wrap(s, LOOP_BEATS * 4) / 4)): number | null {
  const beat = wrap(s, LOOP_BEATS * 4) / 4;
  if (entryVoice(beat, zone) !== "buzz") return null;
  const i = (Math.round(segAt(beat).x * 4) + 2) % 16; // rotated two sixteenths off the downbeat
  return (i * BUZZ_HITS) % 16 < BUZZ_HITS ? 1 : 0;
}

/** The eye's sub, sinking over the world: semitones (<= 0) below the world's root, or null outside an eye world. */
export function eyeFall(beat: number, zone = worldZone(beat)): number | null {
  if (entryVoice(beat, zone) !== "eye") return null;
  const { seg, x } = segAt(beat);
  return -EYE_FALL_SEMIS * (x / SEG_BEATS[seg]);
}

/** A 'tch' tick on loop sixteenth `s` in an eye world: sparse, irregular (hnoise), never through the dive. */
export function tchAt(s: number, zone = worldZone(wrap(s, LOOP_BEATS * 4) / 4)): boolean {
  const i = wrap(s, LOOP_BEATS * 4);
  const beat = i / 4;
  return entryVoice(beat, zone) === "eye" && inWorld(beat).live && hnoise(0x7c4, i) < EYE_TCH_RATE;
}

/** Sweep fade-in after landing, in [0, 1]. */
export function sweepFade(beat: number): number {
  return Math.min(1, segAt(beat).x / SWEEP_FADE_BEATS);
}

/** Whale calls, in beats after landing (Bar 3 Beat 1). */
const WHALE_CALLS = [8];

/** Whether a whale call starts on loop eighth `e`. */
export function whaleAt(e: number, zone = worldZone(wrap(e, LOOP_BEATS * 2) / 2)): boolean {
  const beat = wrap(e, LOOP_BEATS * 2) / 2;
  return entryVoice(beat, zone) === "whale" && WHALE_CALLS.includes(segAt(beat).x);
}

/**
 * Arp: an electro sequence, one bar of 16ths repeated from Bar 2 to the dive. Root-heavy, a few
 * pentatonic pitches, accents off the beat. Semitones above the arp root; null = rest; true = accent.
 */
// prettier-ignore
const ARP_BAR: readonly ([number, boolean] | null)[] = [
  [0, true],  null,        [0, false], [12, false],
  null,       [0, false],  [10, true], [0, false],
  null,       [0, false],  [3, true],  null,
  [0, false], [7, false],  [0, false], [12, true],
];
const ARP_FROM_BEATS = 4;

export function arpNote(
  s: number,
  zone = worldZone(wrap(s, LOOP_BEATS * 4) / 4),
): { semis: number; vel: number } | null {
  const beat = wrap(s, LOOP_BEATS * 4) / 4;
  const { x, live } = inWorld(beat);
  if (entryVoice(beat, zone) !== "arp" || !live || x < ARP_FROM_BEATS) return null;
  const idx = Math.round((x - ARP_FROM_BEATS) * 4);
  const inBar = idx % ARP_BAR.length;
  const arpBar = Math.floor(idx / ARP_BAR.length);
  // Sparing flat-6th inflection once per four-bar arp cycle
  const step = arpBar % 4 === 3 && inBar === 13 ? ([8, true] as const) : ARP_BAR[inBar];
  return step ? { semis: step[0], vel: step[1] ? 1 : 0.6 } : null;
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

// ── Open hat & snare ─────────────────────────────────────────────────────────────────────────
/**
 * Whether the open hat hits on loop eighth `e`, once `played` eighths of music have gone by since
 * the engine started: enters after HAT_ENTRY_BARS (the first transition from beat 1).
 */
export function hatAt(played: number, e: number): boolean {
  if (played < HAT_ENTRY_BARS * 8) return false;
  return stepKind(e) === "open-hat";
}

/**
 * Whether the snare hits on loop eighth `e`, once `played` eighths of music have gone by since the
 * engine started: gated by the zone's groove profile and sitting on the bar backbeat.
 */
/**
 * Metronome: the instrument's clock, one click per beat ("tick" on each bar's downbeat, else "tock"),
 * in worlds whose groove asks for it.
 */
export function metronomeAt(e: number, zone = worldZone(wrap(e, LOOP_BEATS * 2) / 2)): "tick" | "tock" | null {
  if (!envOf(zone).groove.metronome) return null;
  const i = wrap(e, LOOP_BEATS * 2);
  if (i % 2 !== 0) return null;
  return (i / 2) % 4 === 0 ? "tick" : "tock";
}

export function snareAt(
  played: number,
  e: number,
  zone = worldZone(wrap(e, LOOP_EIGHTHS) / 2),
): boolean {
  if (played < SNARE_ENTRY_BARS * 8) return false;
  if (!envOf(zone).groove.snare) return false;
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
  zone = worldZone(wrap(s, LOOP_SIXTEENTHS) / 4),
): { vel: number; decayScale: number; pan: number; ratchet: boolean } | null {
  if (played < CHH_ENTRY_BARS * 8) return null;
  const i = wrap(s, LOOP_SIXTEENTHS);
  const beat = i / 4;
  const { x, live } = inWorld(beat);
  if (!live || !envOf(zone).groove.chh) return null;
  const step = Math.round(x * 4);
  const inBar = step % 16;
  const bar = Math.floor(step / 16);
  // Sparse pattern: skip step 13 on odd bars, add subtle downbeat ghost on odd bars
  let baseVel = CHH_PATTERN[inBar];
  if (inBar === 13 && bar % 2 === 1) baseVel = null;
  if (inBar === 0 && bar % 2 === 1) baseVel = 0.36;
  if (baseVel === null) return null;
  const vel = Math.min(1, baseVel * (0.76 + 0.24 * hnoise(0xc441, zone, i)));
  const decayScale = 0.45 + 0.85 * vel;
  const pan = (hnoise(0xc442, zone, i) * 2 - 1) * CHH_PAN_SPREAD;
  const ratchet = (inBar === 7 || inBar === 15) && hnoise(0xc443, zone, i) < CHH_RATCHET_RATE;
  return { vel, decayScale, pan, ratchet };
}

/**
 * Restrained Villalobos-style polymetric micro-percussion (odd 5/16 or 7/16 cycle) in zones that
 * enable it; silent before MICRO_ENTRY_BARS and stripped on the dive beat.
 */
export function microPercAt(
  played: number,
  s: number,
  zone = worldZone(wrap(s, LOOP_SIXTEENTHS) / 4),
): { kind: "rim" | "clave" | "tom"; semis: number; vel: number; pan: number; echoThrow: boolean } | null {
  if (played < MICRO_ENTRY_BARS * 8) return null;
  const i = wrap(s, LOOP_SIXTEENTHS);
  const beat = i / 4;
  const { x, live } = inWorld(beat);
  const spec = envOf(zone).groove.micro;
  if (!live || !spec) return null;
  const step = Math.round(x * 4);
  const pos = step % spec.cycle;
  const primary = pos === 0;
  const ghost = pos === 2 && step % 4 !== 0 && hnoise(0x51a0, zone, i) < 0.45;
  if (!primary && !ghost) return null;
  const scale = spec.kind === "tom" ? [0, 3, 7, 10] : [0, 5, 7];
  const semis = scale[Math.floor(hnoise(0x51a1, zone, i) * scale.length) % scale.length];
  const vel = primary
    ? 0.65 + 0.3 * hnoise(0x51a2, zone, i)
    : 0.34 + 0.2 * hnoise(0x51a2, zone, i);
  const pan = (hnoise(0x51a3, zone, i) * 2 - 1) * 0.55;
  const echoThrow = primary && hnoise(0x51a4, zone, i) < 0.28;
  return { kind: spec.kind, semis, vel, pan, echoThrow };
}

/**
 * Ghostly dark dub chord stab: fires once every 4 bars off the beat in zones that enable it;
 * silent before CHH_ENTRY_BARS and stripped on the dive beat.
 */
export function dubChordAt(
  played: number,
  s: number,
  zone = worldZone(wrap(s, LOOP_SIXTEENTHS) / 4),
): { vel: number; semis: readonly [number, number, number] } | null {
  if (played < CHH_ENTRY_BARS * 8) return null;
  const i = wrap(s, LOOP_SIXTEENTHS);
  const beat = i / 4;
  const { x, live } = inWorld(beat);
  if (!live || !envOf(zone).groove.chord) return null;
  const step = Math.round(x * 4);
  if (step % 64 !== 22) return null;
  // First stab: minor triad; second half of the phrase bends the fifth up to the flat-6th
  const semis: readonly [number, number, number] = Math.floor(step / 64) % 2 === 1 ? [0, 3, 8] : [0, 3, 7];
  return { vel: 0.72 + 0.25 * hnoise(0xd0b0, zone, i), semis };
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
export function bassNote(
  s: number,
  zone = worldZone(wrap(s, LOOP_SIXTEENTHS) / 4),
): BassNote | null {
  const i = wrap(s, LOOP_SIXTEENTHS);
  const beat = i / 4;
  const { seg, x } = segAt(beat);
  if (!inWorld(beat).live) return null;
  const mode = envOf(zone).groove.bass;
  if (mode === "mute") return null;
  const p = x - (SEG_BEATS[seg] - PHRASE_BEATS);
  if (p < 0) return null;
  const step = Math.round(p * 4);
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

/** Whether the Reese ducks under the bass on loop sixteenth `s`: on every bass note of a Reese world. */
export function reeseDuckAt(s: number, zone = worldZone(wrap(s, LOOP_SIXTEENTHS) / 4)): boolean {
  return reeseLevel(wrap(s, LOOP_SIXTEENTHS) / 4, zone) !== null && bassNote(s, zone) !== null;
}

/** Bass pitch: the world's root an octave above the drone, `semis` up from it. */
export function bassHz(s: number, semis: number, zone = worldZone(wrap(s, LOOP_BEATS * 4) / 4)): number {
  return droneHz(wrap(s, LOOP_BEATS * 4) / 4, zone) * 2 * 2 ** (semis / 12);
}

/** How the zone of the world playing at this beat colours the non-diegetic rhythm track. */
export function scoreAcoustic(beat: number, zone = worldZone(beat)): Acoustic {
  return scoreAcousticOf(zone);
}

/** The acoustic of the world playing at this beat (its zone's environment). */
export function worldAcoustic(beat: number, zone = worldZone(beat)): Acoustic {
  return envOf(zone).acoustic;
}

/**
 * A bubble on loop sixteenth `s` in a deep world: its pitch ratio (scaling the blip's rise), or
 * null. Sparse and deterministic (hnoise), never through the dive.
 */
export function bubbleAt(s: number, zone = worldZone(wrap(s, LOOP_BEATS * 4) / 4)): number | null {
  const i = wrap(s, LOOP_BEATS * 4);
  const beat = i / 4;
  if (entryVoice(beat, zone) !== "deep" || !inWorld(beat).live) return null;
  if (hnoise(0xb0bb1e, i) >= DEEP_BUBBLE_RATE) return null;
  return 0.7 + 0.9 * hnoise(0xb0bb1f, i);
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
export function droneMode(beat: number, zone = worldZone(beat)): "build" | "floor" | "off" {
  return envOf(zone).groove.drone;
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

/**
 * Music (score) bus gain and low-pass cutoff driven by the visual swarm gain (`signalGain`).
 * During boot or shock re-lock (`inBoot`), a white-rail flash (`>= 2`) keeps the gate shut.
 */
export function musicBusSwarm(
  signalGain: number,
  inBoot = false,
): { gain: number; cutoffHz: number } {
  const effective = inBoot && signalGain >= 2.0 ? 0 : signalGain;
  const g = Math.max(0, Math.min(1, effective));
  const [c0, c1] = SCORE_SWARM_CUTOFF_HZ;
  return {
    gain: g ** SCORE_SWARM_GAIN_CURVE,
    cutoffHz: c0 * (c1 / c0) ** g,
  };
}
