/**
 * The whale call: a chorused sawtooth + octave-sine voice that swells in, moans up WHALE_GLIDE_SEMIS
 * and sags half that below over WHALE_SECONDS, with a slow vibrato, through a vowel band opening and
 * closing, in the world's own room and the big cavern reverb.
 */
import { entryVoice } from "../pattern";
import type { Hits } from "../voice";

const WHALE_SECONDS = 8.0; // one whale call, swell to fade (s)
const WHALE_OCTAVES = 0; // its pitch above the drone's world root (octaves)
const WHALE_LEVEL = 0.42; // its peak gain into the vowel formant (higher = cuts further through the groove)
const WHALE_GLIDE_SEMIS = 5; // how far the moan rises above its pitch, and half that it sags below at the end
const WHALE_VIBRATO = [2.2, 18] as const; // its slow vibrato: rate (Hz) and depth (cents)
const WHALE_FORMANT_HZ = [180, 560] as const; // the dark submarine vowel band it opens through
const WHALE_BIG_VERB = 0.95; // the whale's send into the big reverb (BIG_VERB_SECONDS): higher = more cavernous

/** Calls, in beats after landing (Bar 3 Beat 1). */
const CALLS = [8];

export const whale: Hits<true> = {
  grid: "eighth",

  at: (_s, c, w) => (entryVoice(w) === "whale" && CALLS.includes(c.since) ? true : null),

  play({ ctx, route, bigVerb }, _hit, { time, root }) {
    const T = WHALE_SECONDS;
    const hz = root * 2 ** WHALE_OCTAVES;
    const g = WHALE_GLIDE_SEMIS;
    const bend = (semis: number) => hz * 2 ** (semis / 12);
    const vib = ctx.createOscillator();
    vib.frequency.value = WHALE_VIBRATO[0];
    const vibDepth = ctx.createGain();
    vibDepth.gain.setValueAtTime(0, time);
    vibDepth.gain.linearRampToValueAtTime(WHALE_VIBRATO[1], time + 0.35 * T); // the vibrato blooms
    vib.connect(vibDepth);
    const formant = ctx.createBiquadFilter();
    formant.type = "bandpass";
    formant.Q.value = 1.6;
    formant.frequency.setValueAtTime(WHALE_FORMANT_HZ[0], time);
    formant.frequency.exponentialRampToValueAtTime(WHALE_FORMANT_HZ[1], time + 0.24 * T);
    formant.frequency.exponentialRampToValueAtTime(WHALE_FORMANT_HZ[0], time + T);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(WHALE_LEVEL, time + 0.14 * T);
    env.gain.exponentialRampToValueAtTime(WHALE_LEVEL * 0.25, time + 0.34 * T); // tuck into the mix early
    env.gain.exponentialRampToValueAtTime(0.0001, time + T); // then tail out slowly
    for (const [type, mult, cents, lvl] of [
      ["sawtooth", 1, -7, 1.0],
      ["sawtooth", 1, 7, 1.0],
      ["sine", 2, 0, 0.7],
    ] as [OscillatorType, number, number, number][]) {
      const o = ctx.createOscillator();
      o.type = type;
      o.detune.value = cents;
      o.frequency.setValueAtTime(bend(-2) * mult, time);
      o.frequency.exponentialRampToValueAtTime(bend(g) * mult, time + 0.24 * T);
      o.frequency.exponentialRampToValueAtTime(bend(-g / 2) * mult, time + T);
      vibDepth.connect(o.detune);
      const og = ctx.createGain();
      og.gain.value = lvl;
      o.connect(og);
      og.connect(formant);
      o.start(time);
      o.stop(time + T + 0.05);
    }
    formant.connect(env);
    route(env, "whale");
    // Feed the big cavern reverb too so the whale blooms beyond its world's tight room
    const big = ctx.createGain();
    big.gain.value = WHALE_BIG_VERB;
    env.connect(big);
    big.connect(bigVerb);
    vib.start(time);
    vib.stop(time + T + 0.05);
  },
};
