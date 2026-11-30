/**
 * The breath: a single held note at the world's root on three detuned saws (soft strings), plus
 * breath noise around it. No melody: it moves only by breathing in and out every four bars.
 */
import type { WorldClock } from "../../core/clock";
import type { World } from "../../core/score";
import { DRONE_HZ, entryVoice, sweepFade } from "../pattern";
import type { Sustained } from "../voice";

const BREATH_OCTAVES = 4; // the breath line's root above the drone's world root (octaves)
const BREATH_LEVEL = 0.06; // breath line at full fade-in
const BREATH_GLIDE = 0.25; // glide time constant between its notes (s)
const BREATH_CUTOFF_HZ = 2600; // soft low-pass on its strings
const BREATH_NOISE = 0.6; // breath noise (band-passed around the note) relative to the strings

interface Nodes {
  oscs: OscillatorNode[];
  breathBp: BiquadFilterNode;
  strings: BiquadFilterNode;
  level: GainNode;
  sources: AudioScheduledSourceNode[];
}

/** The breath line's note (semitones above the root), or null outside a breath world. */
export function breathLine(w: World): number | null {
  return entryVoice(w) === "breath" ? 0 : null;
}

/** The in-and-out over every 4 bars from landing, in [0, 1] (0 at landing, 1 mid-breath). */
export function breathSwell(c: WorldClock): number {
  return Math.sin((Math.PI * c.since) / 16) ** 2;
}

export const breath: Sustained<Nodes> = {
  grid: "eighth",
  wants: (w) => breathLine(w) !== null,

  build({ ctx, route, noiseLoop }) {
    const level = ctx.createGain();
    level.gain.value = 0;
    const strings = ctx.createBiquadFilter();
    strings.type = "lowpass";
    strings.frequency.value = BREATH_CUTOFF_HZ;
    strings.Q.value = 0.7;
    strings.connect(level);
    const oscs = [-12, 0, 12].map((cents) => {
      const o = ctx.createOscillator();
      o.type = "sawtooth";
      o.detune.value = cents;
      o.frequency.value = DRONE_HZ * 8;
      const g = ctx.createGain();
      g.gain.value = 1 / 3;
      o.connect(g);
      g.connect(strings);
      o.start();
      return o;
    });
    const src = ctx.createBufferSource();
    src.buffer = noiseLoop(5.3, 0xb4ea7);
    src.loop = true;
    const breathBp = ctx.createBiquadFilter();
    breathBp.type = "bandpass";
    breathBp.Q.value = 2;
    breathBp.frequency.value = DRONE_HZ * 16;
    const ng = ctx.createGain();
    ng.gain.value = BREATH_NOISE;
    src.connect(breathBp);
    breathBp.connect(ng);
    ng.connect(level);
    src.start();
    route(level, "breath");
    return { oscs, breathBp, strings, level, sources: [...oscs, src] };
  },

  drive(n, { time, jump, clock, world, root }) {
    const semis = breathLine(world);
    const swell = breathSwell(clock);
    const level = semis === null ? 0 : BREATH_LEVEL * sweepFade(clock) * (0.35 + 0.65 * swell);
    const g = n.level.gain;
    const cut = BREATH_CUTOFF_HZ * (0.45 + 0.75 * swell); // the air opens as it breathes in
    if (jump) n.strings.frequency.setValueAtTime(cut, time);
    else n.strings.frequency.linearRampToValueAtTime(cut, time);
    if (jump) {
      g.cancelScheduledValues(time);
      g.setValueAtTime(level, time);
    } else {
      g.linearRampToValueAtTime(level, time);
    }
    if (semis === null) return;
    const hz = root * 2 ** (BREATH_OCTAVES + semis / 12);
    for (const o of n.oscs) {
      if (jump) o.frequency.setValueAtTime(hz, time);
      else o.frequency.setTargetAtTime(hz, time, BREATH_GLIDE);
    }
    if (jump) n.breathBp.frequency.setValueAtTime(hz * 2, time);
    else n.breathBp.frequency.setTargetAtTime(hz * 2, time, BREATH_GLIDE);
  },
};
