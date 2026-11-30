/**
 * The arp: an electro pluck sequence (square + detuned saw through a resonant low-pass that snaps
 * open on each note, its floor opening across the phrase; short staccato decay).
 */
import { type WorldClock, onDiveBeat } from "../../core/clock";
import type { World } from "../../core/score";
import { entryVoice, phraseProgress } from "../pattern";
import type { Hits } from "../voice";

const ARP_OCTAVES = 2; // arp root above the drone's world root (octaves)
const ARP_LEVEL = 0.09; // arp pluck peak gain (accented)
const ARP_DECAY = 0.12; // arp pluck decay (s): short = staccato
const ARP_CUTOFF_HZ = [320, 2200] as const; // arp filter floor at Bar 2 and at the dive (swept exponentially)
const ARP_ENV_OCTAVES = 2.2; // per-note filter snap above the floor (octaves): the squelch
const ARP_RESONANCE = 10; // arp filter Q

/**
 * Arp: an electro sequence, one bar of 16ths repeated from Bar 2 to the dive. Root-heavy, a few
 * pentatonic pitches, accents off the beat. Semitones above the arp root; null = rest; true = accent.
 */
// prettier-ignore
const ARP_BAR: readonly ([number, boolean] | null)[] = [
  [0, true],  null,        [0, false], [12, false],
  null,       [0, false],  [10, true], [0, false],
  null,       [0, false],  [3, true],  null,
  [0, false], [7, false],  [0, false], [12, true],
];
const ARP_FROM_BEATS = 4;

export function arpNote(c: WorldClock, w: World): { semis: number; vel: number } | null {
  if (entryVoice(w) !== "arp" || onDiveBeat(c) || c.since < ARP_FROM_BEATS) return null;
  const idx = Math.round((c.since - ARP_FROM_BEATS) * 4);
  const inBar = idx % ARP_BAR.length;
  const arpBar = Math.floor(idx / ARP_BAR.length);
  // Sparing flat-6th inflection once per four-bar arp cycle
  const step = arpBar % 4 === 3 && inBar === 13 ? ([8, true] as const) : ARP_BAR[inBar];
  return step ? { semis: step[0], vel: step[1] ? 1 : 0.6 } : null;
}

export const arp: Hits<{ semis: number; vel: number }> = {
  grid: "sixteenth",
  at: (_s, c, w) => arpNote(c, w),

  play({ ctx, route }, { semis, vel }, { time, clock, root }) {
    const hz = root * 2 ** (ARP_OCTAVES + semis / 12);
    const [c0, c1] = ARP_CUTOFF_HZ;
    const floor = c0 * (c1 / c0) ** phraseProgress(clock);
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.Q.value = ARP_RESONANCE;
    lp.frequency.setValueAtTime(Math.min(16000, floor * 2 ** (ARP_ENV_OCTAVES * vel)), time);
    lp.frequency.exponentialRampToValueAtTime(floor, time + ARP_DECAY * 0.6);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(ARP_LEVEL * vel, time + 0.002);
    env.gain.exponentialRampToValueAtTime(0.0001, time + ARP_DECAY);
    for (const [type, cents] of [["square", 0], ["sawtooth", 8]] as const) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = hz;
      o.detune.value = cents;
      o.connect(lp);
      o.start(time);
      o.stop(time + ARP_DECAY + 0.02);
    }
    lp.connect(env);
    route(env, "arp");
  },
};
