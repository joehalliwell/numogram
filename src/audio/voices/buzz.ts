/**
 * The buzz: a detuned square cluster two octaves up the world's root, wing-beat tremolo, through a
 * resonant band-pass swirling in whole cycles per loop; gated per sixteenth into electro bursts over
 * a faint swarm (BUZZ_FLOOR).
 */
import { LOOP_SECONDS } from "../../config";
import type { WorldClock } from "../../core/clock";
import type { World } from "../../core/score";
import { DRONE_HZ, entryVoice } from "../pattern";
import type { Sustained } from "../voice";

const BUZZ_OCTAVES = 2; // the buzz cluster above the drone's world root (octaves)
const BUZZ_LEVEL = 0.06; // buzz burst peak gain
const BUZZ_FLOOR = 0.15; // the swarm's level between bursts, relative to a burst
const BUZZ_WING_HZ = 27; // wingbeat tremolo rate
const BUZZ_SWIRL_HZ = [450, 1900] as const; // the swirling band-pass's range
const BUZZ_SWIRL_CYCLES = 11; // swirl rate (whole cycles per loop)
const BUZZ_Q = 7; // swirl band-pass resonance

interface Nodes {
  oscs: OscillatorNode[];
  gate: GainNode;
  sources: AudioScheduledSourceNode[];
}

/** The buzz's electro bursts: 5 hits spread over a bar of 16ths, off the downbeat. */
const BUZZ_HITS = 5;

/**
 * The buzz gate at this moment: 1 on a burst, 0 between (the swarm stays faintly there), or
 * null outside a buzz world.
 */
export function buzzGate(c: WorldClock, w: World): number | null {
  if (entryVoice(w) !== "buzz") return null;
  const i = (Math.round(c.since * 4) + 2) % 16; // rotated two sixteenths off the downbeat
  return (i * BUZZ_HITS) % 16 < BUZZ_HITS ? 1 : 0;
}

export const buzz: Sustained<Nodes> = {
  grid: "sixteenth",
  wants: (w) => entryVoice(w) === "buzz",

  build({ ctx, route }) {
    const gate = ctx.createGain();
    gate.gain.value = 0;
    const wings = ctx.createGain();
    wings.gain.value = 0.55;
    const wing = ctx.createOscillator();
    wing.type = "triangle";
    wing.frequency.value = BUZZ_WING_HZ;
    const wingDepth = ctx.createGain();
    wingDepth.gain.value = 0.45;
    wing.connect(wingDepth);
    wingDepth.connect(wings.gain);
    wing.start();
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.Q.value = BUZZ_Q;
    const [lo, hi] = BUZZ_SWIRL_HZ;
    bp.frequency.value = Math.sqrt(lo * hi);
    const swirl = ctx.createOscillator();
    swirl.frequency.value = BUZZ_SWIRL_CYCLES / LOOP_SECONDS;
    const swirlDepth = ctx.createGain();
    swirlDepth.gain.value = (hi - lo) / 2;
    swirl.connect(swirlDepth);
    swirlDepth.connect(bp.frequency);
    swirl.start();
    const oscs = [-18, -6, 7, 19].map((cents) => {
      const o = ctx.createOscillator();
      o.type = "square";
      o.detune.value = cents;
      o.frequency.value = DRONE_HZ * 4;
      const g = ctx.createGain();
      g.gain.value = 0.25;
      o.connect(g);
      g.connect(wings);
      o.start();
      return o;
    });
    wings.connect(bp);
    bp.connect(gate);
    route(gate, "buzz");
    return { oscs, gate, sources: [...oscs, wing, swirl] };
  },

  drive({ oscs, gate }, { time, jump, clock, world, root }) {
    const g = buzzGate(clock, world);
    const level = g === null ? 0 : BUZZ_LEVEL * (BUZZ_FLOOR + (1 - BUZZ_FLOOR) * g);
    gate.gain.setTargetAtTime(level, time, 0.004);
    if (jump) for (const o of oscs) o.frequency.setValueAtTime(root * 2 ** BUZZ_OCTAVES, time);
  },
};
