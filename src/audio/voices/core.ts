/** The core: an inharmonic metal tone (plate / bell partials) at the world's root, slowly swelling, struck like an iron plate. */
import { LOOP_SECONDS } from "../../config";
import { onDiveBeat } from "../../core/clock";
import { DRONE_HZ, entryVoice, sweepFade } from "../pattern";
import { type Hits, type Sustained, setOrRamp } from "../voice";

const CORE_OCTAVES = 1; // the metal tone's root above the drone's world root (octaves)
const CORE_PARTIALS = [1, 2.76, 5.4, 8.93] as const; // its inharmonic (plate / bell) partials
const CORE_LEVEL = 0.07; // metal tone at full fade-in
const CORE_STRIKE_LEVEL = 0.14; // clangorous iron-plate strike peak gain
const CORE_SWELL_CYCLES = 9; // its slow swell (whole cycles per loop)

interface Nodes {
  oscs: OscillatorNode[];
  level: GainNode;
  sources: AudioScheduledSourceNode[];
}

export const core: Sustained<Nodes> = {
  grid: "eighth",
  wants: (w) => entryVoice(w) === "core",

  build({ ctx, route }) {
    const level = ctx.createGain();
    level.gain.value = 0;
    const swell = ctx.createGain();
    swell.gain.value = 0.65;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = CORE_SWELL_CYCLES / LOOP_SECONDS;
    const depth = ctx.createGain();
    depth.gain.value = 0.35;
    lfo.connect(depth);
    depth.connect(swell.gain);
    lfo.start();
    const oscs = CORE_PARTIALS.map((_, i) => {
      const o = ctx.createOscillator();
      o.frequency.value = DRONE_HZ * 2;
      const g = ctx.createGain();
      g.gain.value = 0.5 / (1 + i * 0.8);
      o.connect(g);
      g.connect(swell);
      o.start();
      return o;
    });
    swell.connect(level);
    route(level, "core");
    return { oscs, level, sources: [...oscs, lfo] };
  },

  drive({ oscs, level }, { time, jump, on, clock, root }) {
    setOrRamp(level.gain, on ? CORE_LEVEL * sweepFade(clock) : 0, time, jump);
    if (jump) {
      const hz = root * 2 ** CORE_OCTAVES;
      oscs.forEach((o, i) => o.frequency.setValueAtTime(hz * CORE_PARTIALS[i], time));
    }
  },
};

/** The plate strike: velocities on sixteenths 6, 22 and 28 of every two bars; never through the dive beat. */
export const strike: Hits<number> = {
  grid: "sixteenth",

  at(_s, c, w) {
    if (entryVoice(w) !== "core" || onDiveBeat(c)) return null;
    const step = Math.round(c.since * 4) % 32;
    if (step === 6) return 0.95;
    if (step === 22) return 0.8;
    if (step === 28) return 0.65;
    return null;
  },

  /** Heavy clangorous iron-plate strike: inharmonic metal cluster + sharp impact burst. */
  play({ ctx, route, noise }, vel, { time, root }) {
    const baseHz = root * 2 ** CORE_OCTAVES;
    const bus = ctx.createGain();
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(3400, time);
    lp.frequency.exponentialRampToValueAtTime(650, time + 0.45);
    lp.Q.value = 2.2;
    bus.connect(lp);
    route(lp, "core");

    CORE_PARTIALS.forEach((p, i) => {
      const o = ctx.createOscillator();
      o.type = i % 2 === 0 ? "square" : "sine";
      o.frequency.value = Math.min(12000, baseHz * p);
      const g = ctx.createGain();
      const peak = (CORE_STRIKE_LEVEL * vel * 0.42) / (1 + i * 0.45);
      const dur = 0.55 / (1 + i * 0.3);
      g.gain.setValueAtTime(0.0001, time);
      g.gain.linearRampToValueAtTime(peak, time + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, time + dur);
      o.connect(g);
      g.connect(bus);
      o.start(time);
      o.stop(time + dur + 0.02);
    });

    const impact = ctx.createBufferSource();
    impact.buffer = noise;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 1800;
    bp.Q.value = 1.8;
    const ig = ctx.createGain();
    ig.gain.setValueAtTime(CORE_STRIKE_LEVEL * vel * 0.7, time);
    ig.gain.exponentialRampToValueAtTime(0.0001, time + 0.035);
    impact.connect(bp);
    bp.connect(ig);
    ig.connect(bus);
    impact.start(time, 0.08);
    impact.stop(time + 0.05);
  },
};
