/** The void: black-snow noise whose band-pass sweeps down across the phrase (VOID_HZ). */
import type { WorldClock } from "../../core/clock";
import type { World } from "../../core/score";
import { entryVoice, phraseProgress, sweepFade } from "../pattern";
import { type Sustained, setOrRamp } from "../voice";

const VOID_LEVEL = 0.1; // black-snow hiss at full fade-in
const VOID_HZ = [2200, 240] as const; // void band-pass centre at landing and at the cut (swept exponentially across the world)

interface Nodes {
  filter: BiquadFilterNode;
  level: GainNode;
  sources: AudioScheduledSourceNode[];
}

/** The band-pass centre (Hz), swept exponentially down across the phrase, or null outside a void world. */
export function voidHz(c: WorldClock, w: World): number | null {
  if (entryVoice(w) !== "void") return null;
  const [hi, lo] = VOID_HZ;
  return hi * (lo / hi) ** phraseProgress(c);
}

export const voidVoice: Sustained<Nodes> = {
  grid: "eighth",
  wants: (w) => entryVoice(w) === "void",

  build({ ctx, route, noiseLoop }) {
    const src = ctx.createBufferSource();
    src.buffer = noiseLoop(6.1, 0x0ba11);
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = VOID_HZ[0];
    bp.Q.value = 0.6;
    const level = ctx.createGain();
    level.gain.value = 0;
    src.connect(bp);
    bp.connect(level);
    src.start();
    route(level, "void");
    return { filter: bp, level, sources: [src] };
  },

  drive({ filter, level }, { time, jump, on, clock, world }) {
    setOrRamp(level.gain, on ? VOID_LEVEL * sweepFade(clock) : 0, time, jump);
    const cut = voidHz(clock, world);
    if (cut === null) return;
    if (jump) {
      filter.frequency.cancelScheduledValues(time);
      filter.frequency.setValueAtTime(cut, time);
    } else {
      filter.frequency.exponentialRampToValueAtTime(cut, time);
    }
  },
};
