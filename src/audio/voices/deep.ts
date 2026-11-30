/**
 * The deep: a nasal 'mnm' hum on the world's root (saw + triangle through formants), hydrophone
 * sonar pings, and bubbles. Hits never sound through the dive beat.
 */
import { LOOP_BEATS } from "../../config";
import { hnoise } from "../../core/anim";
import { onDiveBeat } from "../../core/clock";
import { DRONE_HZ, entryVoice, sweepFade } from "../pattern";
import { type Hits, type Sustained, setOrRamp } from "../voice";

const DEEP_HUM_LEVEL = 0.12; // the 'mnm' hum at full fade-in
const DEEP_HUM_FORMANTS_HZ = [260, 2500] as const; // nasal 'm' formants: the murmur and its ring
const DEEP_HUM_Q = 5; // formant resonance: higher = more vocal
const DEEP_BUBBLE_RATE = 0.1; // chance of a bubble on each sixteenth
const DEEP_BUBBLE_LEVEL = 0.05; // bubble blip peak gain
const DEEP_SONAR_LEVEL = 0.095; // Drexciyan hydrophone sonar ping peak gain
const DEEP_SONAR_VIBRATO = [3.2, 62] as const; // underwater vibrato on the hydrophone ping: rate (Hz) and depth (cents)

interface Nodes {
  oscs: OscillatorNode[];
  level: GainNode;
  sources: AudioScheduledSourceNode[];
}

export const hum: Sustained<Nodes> = {
  grid: "eighth",
  wants: (w) => entryVoice(w) === "deep",

  build({ ctx, route }) {
    const bus = ctx.createGain();
    const oscs = (["sawtooth", "triangle"] as const).map((type, i) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.detune.value = i === 0 ? -6 : 6;
      o.frequency.value = DRONE_HZ * 2;
      o.connect(bus);
      o.start();
      return o;
    });
    const level = ctx.createGain();
    level.gain.value = 0;
    DEEP_HUM_FORMANTS_HZ.forEach((hz, i) => {
      const f = ctx.createBiquadFilter();
      f.type = "bandpass";
      f.frequency.value = hz;
      f.Q.value = DEEP_HUM_Q;
      const g = ctx.createGain();
      g.gain.value = i === 0 ? 1 : 0.35;
      bus.connect(f);
      f.connect(g);
      g.connect(level);
    });
    route(level, "deep");
    return { oscs, level, sources: oscs };
  },

  drive({ oscs, level }, { time, jump, on, clock, root }) {
    setOrRamp(level.gain, on ? DEEP_HUM_LEVEL * sweepFade(clock) : 0, time, jump);
    if (jump) for (const o of oscs) o.frequency.setValueAtTime(root * 2, time);
  },
};

/** A hydrophone sonar ping: a pure FM bell with vibrato, once every two bars (pitch ratio 1). */
export const sonar: Hits<number> = {
  grid: "sixteenth",

  at(_s, c, w) {
    if (entryVoice(w) !== "deep" || onDiveBeat(c)) return null;
    return Math.round(c.since * 4) % 32 === 10 ? 1.0 : null;
  },

  play({ ctx, route }, ratio, { time }) {
    const f0 = 1180 * ratio;
    const car = ctx.createOscillator();
    car.type = "sine";
    car.frequency.value = f0;
    const mod = ctx.createOscillator();
    mod.type = "sine";
    mod.frequency.value = f0 * 2.0;
    const modG = ctx.createGain();
    modG.gain.setValueAtTime(f0 * 0.35, time);
    modG.gain.exponentialRampToValueAtTime(0.01, time + 0.045);
    mod.connect(modG);
    modG.connect(car.frequency);
    const vib = ctx.createOscillator();
    vib.type = "sine";
    vib.frequency.value = DEEP_SONAR_VIBRATO[0];
    const vibDepth = ctx.createGain();
    vibDepth.gain.setValueAtTime(DEEP_SONAR_VIBRATO[1] * 0.25, time);
    vibDepth.gain.linearRampToValueAtTime(DEEP_SONAR_VIBRATO[1], time + 0.08);
    vib.connect(vibDepth);
    vibDepth.connect(car.detune);
    vibDepth.connect(mod.detune);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(DEEP_SONAR_LEVEL, time + 0.004);
    env.gain.exponentialRampToValueAtTime(0.0001, time + 0.65);
    car.connect(env);
    route(env, "deep");
    car.start(time);
    mod.start(time);
    vib.start(time);
    car.stop(time + 0.68);
    mod.stop(time + 0.08);
    vib.stop(time + 0.68);
  },
};

/** A bubble: a short sine blip rising fast in pitch; sparse and deterministic (hnoise), its rise scaled by the hit. */
export const bubble: Hits<number> = {
  grid: "sixteenth",

  at(s, c, w) {
    const i = ((s % (LOOP_BEATS * 4)) + LOOP_BEATS * 4) % (LOOP_BEATS * 4);
    if (entryVoice(w) !== "deep" || onDiveBeat(c)) return null;
    if (hnoise(0xb0bb1e, i) >= DEEP_BUBBLE_RATE) return null;
    return 0.7 + 0.9 * hnoise(0xb0bb1f, i);
  },

  play({ ctx, route }, ratio, { time }) {
    const o = ctx.createOscillator();
    const f0 = 500 * ratio;
    o.frequency.setValueAtTime(f0, time);
    o.frequency.exponentialRampToValueAtTime(f0 * 3, time + 0.05);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(DEEP_BUBBLE_LEVEL, time + 0.004);
    env.gain.exponentialRampToValueAtTime(0.0001, time + 0.07);
    o.connect(env);
    o.start(time);
    o.stop(time + 0.09);
    route(env, "deep");
  },
};
