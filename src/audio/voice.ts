/**
 * A voice is a sound with its own nodes, built when a world wants it and torn down on the landing
 * that leaves it. The engine owns that lifecycle (summon, hold, dismiss) and the buses; a voice says
 * only what it is made of and what it does at each moment of a world that wants it.
 */
import type { VOICE_BUS } from "../config";
import type { WorldClock } from "../core/clock";
import type { World } from "../core/score";

/** A bus key (`VOICE_BUS`): where a voice's output is routed and which sends it feeds. */
export type VoiceName = keyof typeof VOICE_BUS;

/** What a voice builds and plays with: the context and the engine's shared plumbing. */
export interface Kit {
  readonly ctx: AudioContext;
  /** Connect `node` to the bus (and sends) of `name`. */
  route(node: AudioNode, name: VoiceName): void;
  /** A looped hnoise buffer, generated once per seed and kept. */
  noiseLoop(seconds: number, seed: number): AudioBuffer;
  /** A soft-clip waveshaper curve (higher amount = harder), cached per amount. */
  driveCurve(amount: number): Float32Array<ArrayBuffer>;
  /** A short white-noise buffer for hit transients. */
  readonly noise: AudioBuffer;
  /** The big cavern reverb's input (the machinery reverb). */
  readonly bigVerb: AudioNode;
}

/** A moment of a world as a voice hears it. */
export interface Moment {
  /** Audio time of the moment (s). */
  readonly time: number;
  readonly clock: WorldClock;
  readonly world: World;
  /** The world's root in the drone register (Hz). */
  readonly root: number;
}

/** A moment of a held voice. */
export interface Cue extends Moment {
  /** Set rather than ramp: a landing, a resync or a fresh build. */
  readonly jump: boolean;
  /** Whether this world wants the voice (false only on the landing that dismisses it). */
  readonly on: boolean;
}

/** The sources a dismissal stops. */
export interface Live {
  readonly sources: AudioScheduledSourceNode[];
}

/**
 * A held voice: summoned into each world that `wants` it, driven on its grid (every eighth or
 * sixteenth) and dismissed on the landing that leaves such a world.
 */
export interface Sustained<N extends Live = Live> {
  readonly grid: "eighth" | "sixteenth";
  wants(w: World): boolean;
  build(kit: Kit): N;
  /** Drive the voice at this moment: ramp to it, or set it on `jump`. */
  drive(n: N, cue: Cue): void;
  /** The gain the kick sidechain pumps, if it is ducked under the kick. */
  duck?(n: N): GainNode;
  /** Hear a bass note at `time` that sounds for `gate` seconds (every note while the voice is held). */
  bass?(n: N, time: number, gate: number): void;
}

/** A one-shot voice: a hit at the moments `at` names (an eighth or a sixteenth grid), never held. */
export interface Hits<H> {
  readonly grid: "eighth" | "sixteenth";
  /** The hit at this moment (`s` is the loop index on the voice's grid), or null. */
  at(s: number, clock: WorldClock, w: World): H | null;
  play(kit: Kit, hit: H, m: Moment): void;
}

/** A soft-clip curve: tanh-like, `amount` sets how hard it saturates. */
export function makeDriveCurve(amount = 14): Float32Array<ArrayBuffer> {
  const n = 512;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = ((Math.PI + amount) * x) / (Math.PI + amount * Math.abs(x));
  }
  return curve;
}

/** Set a param at `time` on a jump, else ramp linearly to it. */
export function setOrRamp(p: AudioParam, v: number, time: number, jump: boolean): void {
  if (jump) {
    p.cancelScheduledValues(time);
    p.setValueAtTime(v, time);
  } else p.linearRampToValueAtTime(v, time);
}
