/**
 * The Reese: a single-note beating pulse. Wide detuned sawtooth stack -> soft drive -> heat-haze
 * resonant low-pass (slow LFO creep plus a rise across the phrase) -> kick sidechain -> bass
 * sidechain (it hears every bass note) -> level. Holds the world's root, then drops REESE_DROP_SEMIS halfway through the phrase.
 */
import { LOOP_SECONDS } from "../../config";
import type { WorldClock } from "../../core/clock";
import type { World } from "../../core/score";
import { DRONE_HZ, entryVoice, phraseProgress, sweepFade } from "../pattern";
import type { Sustained } from "../voice";

const REESE_OCTAVES = 1; // Reese root above the drone's world root (octaves)
const REESE_DROP_SEMIS = 1; // semitones the Reese drops at the halfway mark (even when discordant against the bass)
const REESE_GLIDE = 0.035; // pitch-bend time constant on the Reese drop (s)
const REESE_LEVEL = 0.2; // Reese peak gain at full fade-in (ducked by kick)
const REESE_DETUNE_CENTS = [-26, -9, 9, 26] as const; // detuned sawtooth spread for slow phase-beating
const REESE_CUTOFF_HZ = [240, 1250] as const; // low-pass floor at rest and peak heat-haze creep (Hz)
const REESE_RESONANCE = 3.2; // Reese low-pass Q: higher = more nasal growl
const REESE_LFO_CYCLES = 11; // heat-haze filter creep rate (whole cycles per loop)
const REESE_DRIVE = 5; // soft saturation drive on the Reese stack
const REESE_BASS_DUCK = 0.2; // Reese gain under each bass note (sidechained to the bass): lower = more rhythm
const REESE_DUCK_RELEASE = 0.05; // how fast the Reese swells back after a bass note (s, time constant)

export interface ReeseNodes {
  oscs: OscillatorNode[];
  filter: BiquadFilterNode;
  duck: GainNode;
  /** Dips under every bass note. */
  bassDuck: GainNode;
  level: GainNode;
  sources: AudioScheduledSourceNode[];
}

/** Fade-in in [0, 1] across a reese world, or null outside one. */
export function reeseLevel(c: WorldClock, w: World): number | null {
  if (entryVoice(w) !== "reese") return null;
  return sweepFade(c);
}

/** Pitch offset (semitones from the world root): the root, then down REESE_DROP_SEMIS halfway through the phrase. */
export function reeseSemis(c: WorldClock, w: World): number | null {
  if (entryVoice(w) !== "reese") return null;
  return phraseProgress(c) >= 0.5 ? -REESE_DROP_SEMIS : 0;
}

export const reese: Sustained<ReeseNodes> = {
  grid: "eighth",
  wants: (w) => entryVoice(w) === "reese",

  build({ ctx, route, driveCurve }) {
    const stack = ctx.createGain();
    stack.gain.value = 1 / REESE_DETUNE_CENTS.length;
    const oscs = REESE_DETUNE_CENTS.map((cents) => {
      const o = ctx.createOscillator();
      o.type = "sawtooth";
      o.frequency.value = DRONE_HZ * 2 ** REESE_OCTAVES;
      o.detune.value = cents;
      o.connect(stack);
      o.start();
      return o;
    });
    const shaper = ctx.createWaveShaper();
    shaper.curve = driveCurve(REESE_DRIVE);
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.Q.value = REESE_RESONANCE;
    filter.frequency.value = REESE_CUTOFF_HZ[0];
    // Heat-haze filter creep LFO (whole cycles per loop)
    const lfo = ctx.createOscillator();
    lfo.type = "sine";
    lfo.frequency.value = REESE_LFO_CYCLES / LOOP_SECONDS;
    const lfoDepth = ctx.createGain();
    lfoDepth.gain.value = (REESE_CUTOFF_HZ[1] - REESE_CUTOFF_HZ[0]) * 0.25;
    lfo.connect(lfoDepth);
    lfoDepth.connect(filter.frequency);
    lfo.start();
    const duck = ctx.createGain();
    const bassDuck = ctx.createGain();
    const level = ctx.createGain();
    level.gain.value = 0;
    stack.connect(shaper);
    shaper.connect(filter);
    filter.connect(duck);
    duck.connect(bassDuck);
    bassDuck.connect(level);
    route(level, "reese");
    return { oscs, filter, duck, bassDuck, level, sources: [...oscs, lfo] };
  },

  drive({ oscs, filter, level }, { time, jump, clock, world, root }) {
    const fade = reeseLevel(clock, world);
    const lvl = fade === null ? 0 : REESE_LEVEL * fade;
    const [c0, c1] = REESE_CUTOFF_HZ;
    const cut = c0 * (c1 / c0) ** (0.2 + 0.8 * phraseProgress(clock));
    const semis = reeseSemis(clock, world);
    const hz = semis === null ? null : root * 2 ** (REESE_OCTAVES + semis / 12);
    if (jump) {
      level.gain.cancelScheduledValues(time);
      filter.frequency.cancelScheduledValues(time);
      level.gain.setValueAtTime(lvl, time);
      filter.frequency.setValueAtTime(cut, time);
      if (hz !== null) {
        for (const o of oscs) {
          o.frequency.cancelScheduledValues(time);
          o.frequency.setValueAtTime(hz, time);
        }
      }
    } else {
      level.gain.linearRampToValueAtTime(lvl, time);
      filter.frequency.exponentialRampToValueAtTime(cut, time);
      if (hz !== null) {
        for (const o of oscs) o.frequency.setTargetAtTime(hz, time, REESE_GLIDE);
      }
    }
  },

  duck: (n) => n.duck,

  bass({ bassDuck }, time, gate) {
    bassDuck.gain.setTargetAtTime(REESE_BASS_DUCK, time, 0.003);
    bassDuck.gain.setTargetAtTime(1, time + gate, REESE_DUCK_RELEASE);
  },
};
