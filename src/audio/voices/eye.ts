/** The eye: a deep sine sub at the world's root, sinking over the world, and sparse 'tch' ticks like a signal dropping out. */
import { LOOP_BEATS } from "../../config";
import { hnoise } from "../../core/anim";
import { type WorldClock, onDiveBeat } from "../../core/clock";
import type { World } from "../../core/score";
import { DRONE_HZ, entryVoice, phraseProgress, sweepFade } from "../pattern";
import { type Hits, type Sustained, setOrRamp } from "../voice";

const EYE_SUB_LEVEL = 0.22; // the eye's sub pressure at full fade-in
const EYE_FALL_SEMIS = 3; // how far the sub sinks over the world (semitones)
const EYE_TCH_RATE = 0.06; // chance of a 'tch' on each sixteenth
const EYE_TCH_LEVEL = 0.07; // 'tch' tick peak gain

interface Nodes {
  sub: OscillatorNode;
  level: GainNode;
  sources: AudioScheduledSourceNode[];
}

/** The sub's fall: semitones (<= 0) below the world's root, or null outside an eye world. */
export function eyeFall(c: WorldClock, w: World): number | null {
  if (entryVoice(w) !== "eye") return null;
  return -EYE_FALL_SEMIS * phraseProgress(c);
}

export const eye: Sustained<Nodes> = {
  grid: "eighth",
  wants: (w) => entryVoice(w) === "eye",

  build({ ctx, route }) {
    const sub = ctx.createOscillator();
    sub.frequency.value = DRONE_HZ / 2;
    const level = ctx.createGain();
    level.gain.value = 0;
    sub.connect(level);
    sub.start();
    route(level, "eye");
    return { sub, level, sources: [sub] };
  },

  drive({ sub, level }, { time, jump, clock, world, root }) {
    const fall = eyeFall(clock, world);
    setOrRamp(level.gain, fall === null ? 0 : EYE_SUB_LEVEL * sweepFade(clock), time, jump);
    setOrRamp(sub.frequency, root * 2 ** ((fall ?? 0) / 12), time, jump);
  },
};

/** A 'tch': a tiny high-passed noise tick; sparse and irregular (hnoise), never through the dive beat. */
export const tch: Hits<true> = {
  grid: "sixteenth",

  at(s, c, w) {
    const i = ((s % (LOOP_BEATS * 4)) + LOOP_BEATS * 4) % (LOOP_BEATS * 4);
    return entryVoice(w) === "eye" && !onDiveBeat(c) && hnoise(0x7c4, i) < EYE_TCH_RATE ? true : null;
  },

  play({ ctx, route, noise }, _hit, { time }) {
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 3500;
    const g = ctx.createGain();
    g.gain.setValueAtTime(EYE_TCH_LEVEL, time);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.018);
    src.connect(hp);
    hp.connect(g);
    route(g, "eye");
    src.start(time, 0.12);
    src.stop(time + 0.03);
  },
};
