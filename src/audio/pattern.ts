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

/** Distinct dark drone root per zone (semitones from DRONE_HZ), spreading z and z + 5 apart. */
const ZONE_DRONE_SEMIS: readonly number[] = [-5, 0, 7, 3, 1, 5, -2, 10, -4, -7];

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
 * Per-zone kick hit on loop sixteenth `s`: always accents landings (Bar 1 Beat 1) and dive launches
 * (Bar 8 Beat 4) across every zone so drops stay locked; shapes the body of the phrase by zone.
 */
export function kickAt(
  s: number,
  zone = worldZone(wrap(s, LOOP_SIXTEENTHS) / 4),
): { accent: boolean; vel: number } | null {
  const i = wrap(s, LOOP_SIXTEENTHS);
  const { seg, x } = segAt(i / 4);
  const launch = SEG_BEATS[seg] - DIVE_BEATS;
  if (x === 0 || x === launch) return { accent: true, vel: 1 };
  const step = Math.round(x * 4);
  const inBar = step % 16;
  const bar = Math.floor(step / 16);
  switch (envOf(zone).groove.kick) {
    case "four":
      return inBar % 4 === 0 ? { accent: false, vel: 1 } : null;
    case "electro":
      if (inBar === 0) return { accent: false, vel: 1 };
      if (inBar === 6) return { accent: false, vel: 0.92 };
      if (inBar === 12) return { accent: false, vel: 0.95 };
      if (inBar === 14 && bar % 2 === 1) return { accent: false, vel: 0.74 };
      return null;
    case "pickup":
      if (inBar % 4 === 0) return { accent: false, vel: 1 };
      if (inBar === 14 && bar % 2 === 1) return { accent: false, vel: 0.72 };
      return null;
    case "half":
      if (inBar === 0) return { accent: false, vel: 0.88 };
      if (inBar === 10) return { accent: false, vel: 0.72 };
      return null;
    case "sparse":
      if (inBar === 0) return { accent: false, vel: 0.85 };
      if (inBar === 3 && bar % 2 === 1) return { accent: false, vel: 0.52 };
      return null;
    case "dropout":
      return inBar % 4 === 0 && hnoise(0x001d, i) > 0.42 ? { accent: false, vel: 0.72 } : null;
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

/**
 * Dark Phrygian 303 acid sequence on the 16th grid (Zone 4 only, stripped on the dive beat):
 * [semitones above acid root, accent, slide]. Uses flat-2nd, minor-3rd and flat-7th intervals.
 */
// prettier-ignore
const ACID_SEQ: readonly ([number, boolean, boolean] | null)[] = [
  [0, true, false],  null,              [0, false, false],  [1, false, true],
  null,              [0, false, false], [3, true, false],   null,
  [0, false, false], [1, false, true],  [0, false, false],  null,
  [7, true, false],  [10, false, true], null,               [1, false, false],
  [0, true, false],  null,              [0, false, false],  [12, true, true],
  null,              [10, false, false],[7, false, true],   null,
  [0, false, false], null,              [1, true, false],   [0, false, true],
  null,              [3, false, false], [1, true, true],    null,
];

export function acidNote(
  s: number,
  zone = worldZone(wrap(s, LOOP_SIXTEENTHS) / 4),
): { semis: number; vel: number; slide: boolean } | null {
  const i = wrap(s, LOOP_SIXTEENTHS);
  const beat = i / 4;
  const { x, live } = inWorld(beat);
  if (entryVoice(beat, zone) !== "acid" || !live) return null;
  const step = ACID_SEQ[Math.round(x * 4) % ACID_SEQ.length];
  return step ? { semis: step[0], vel: step[1] ? 1.0 : 0.65, slide: step[2] } : null;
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

/** Klaxon blasts, in beats after landing. */
const KLAXON_HITS = [0];

/** Whether a klaxon blast starts on loop eighth `e`. */
export function klaxonAt(e: number, zone = worldZone(wrap(e, LOOP_BEATS * 2) / 2)): boolean {
  const beat = wrap(e, LOOP_BEATS * 2) / 2;
  return entryVoice(beat, zone) === "klaxon" && KLAXON_HITS.includes(segAt(beat).x);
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
  const step = ARP_BAR[Math.round((x - ARP_FROM_BEATS) * 4) % ARP_BAR.length];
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
): { vel: number } | null {
  if (played < CHH_ENTRY_BARS * 8) return null;
  const i = wrap(s, LOOP_SIXTEENTHS);
  const beat = i / 4;
  const { x, live } = inWorld(beat);
  if (!live || !envOf(zone).groove.chord) return null;
  if (Math.round(x * 4) % 64 !== 22) return null;
  return { vel: 0.72 + 0.25 * hnoise(0xd0b0, zone, i) };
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
const BAR_ROLL: Bar = [
  _, _, n(0, A), n(0),  _, _, n(0, A), n(12),
  _, _, n(0, A), n(0),  _, _, n(0, A), n(12),
];
// prettier-ignore
const BAR_STACCATO: Bar = [
  _, _, n(0, A), _,        _, _, _, n(0),
  _, _, n(0, A), _,        _, n(3, 0.75), _, _,
];
// prettier-ignore
const BAR_SUB: Bar = [
  _, _, n(0, A), _,        _, _, _, _,
  _, _, n(0, 0.85), _,     _, _, n(-12, 0.9), _,
];
// prettier-ignore
const BAR_HALF: Bar = [
  _, _, n(0, 0.8), _,      _, _, _, _,
  _, _, _, _,              _, _, n(7, 0.65), _,
];

/** The bass note on loop sixteenth `s`, shaped by the zone's groove profile and stripped on the dive beat. */
export function bassNote(
  s: number,
  zone = worldZone(wrap(s, LOOP_SIXTEENTHS) / 4),
): BassNote | null {
  const i = wrap(s, LOOP_SIXTEENTHS);
  const beat = i / 4;
  const { seg, x } = segAt(beat);
  if (!inWorld(beat).live) return null;
  const p = x - (SEG_BEATS[seg] - PHRASE_BEATS);
  if (p < 0) return null;
  const step = Math.round((p % 4) * 4) % 16;
  switch (envOf(zone).groove.bass) {
    case "roll":
      return BAR_ROLL[step];
    case "staccato":
      return BAR_STACCATO[step];
    case "sub":
      return BAR_SUB[step];
    case "half":
      return BAR_HALF[step];
    case "dropout":
      return (step === 2 || step === 10) && hnoise(0x0b55, i) > 0.5 ? n(0, 0.7) : null;
  }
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
