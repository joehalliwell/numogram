/** The sweep: looped white noise through a resonant band-pass rising across the phrase, under the kick. */
import { entryVoice, sweepFade, sweepPos } from "../pattern";
import type { Sustained } from "../voice";

const SWEEP_HZ = [180, 7000] as const; // noise band-pass centre at landing and at the dive (swept exponentially)
const SWEEP_Q = 4; // noise band-pass resonance: higher = more whistling
const SWEEP_LEVEL = 0.22; // noise level at full fade-in

interface Nodes {
  filter: BiquadFilterNode;
  duck: GainNode;
  level: GainNode;
  sources: AudioScheduledSourceNode[];
}

export const sweep: Sustained<Nodes> = {
  grid: "eighth",
  wants: (w) => entryVoice(w) === "sweep",

  build({ ctx, route, noiseLoop }) {
    const src = ctx.createBufferSource();
    src.buffer = noiseLoop(7.3, 0x5ee9); // long: a short periodic loop is audible under a resonant band-pass
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.Q.value = SWEEP_Q;
    filter.frequency.value = SWEEP_HZ[0];
    const duck = ctx.createGain();
    const level = ctx.createGain();
    level.gain.value = 0;
    src.connect(filter);
    filter.connect(duck);
    duck.connect(level);
    route(level, "sweep");
    src.start();
    return { filter, duck, level, sources: [src] };
  },

  drive({ filter, level: g }, { time, jump, clock, world }) {
    const p = sweepPos(clock, world);
    const level = p === null ? 0 : SWEEP_LEVEL * sweepFade(clock);
    const hz = SWEEP_HZ[0] * (SWEEP_HZ[1] / SWEEP_HZ[0]) ** (p ?? 0);
    if (jump) {
      g.gain.cancelScheduledValues(time);
      filter.frequency.cancelScheduledValues(time);
      g.gain.setValueAtTime(level, time);
      filter.frequency.setValueAtTime(hz, time);
    } else {
      g.gain.linearRampToValueAtTime(level, time);
      filter.frequency.exponentialRampToValueAtTime(hz, time);
    }
  },

  duck: (n) => n.duck,
};
