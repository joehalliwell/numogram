/**
 * Made-up scores for mechanism tests: a plain, neutral world everywhere, with only what a test is
 * about written into the zones it names. Never derived from the shipped score.
 */
import type { Score } from "../../src/core/score";
import type { Acoustic, GrooveProfile, Regime, ZoneEnv } from "../../src/core/types";

const REGIME: Regime = { whorl: 1, speed: 1, pull: 1, spread: 1, smear: 1, shot: 1, sprouts: 1, pump: 1, snow: 0, close: 1 };
const ACOUSTIC: Acoustic = {
  roomSeconds: 1,
  roomDamp: 0.5,
  roomMix: 0.2,
  echoBeats: 0.5,
  echoFeedback: 0.3,
  echoToneHz: 2000,
  lowCutHz: 30,
  highCutHz: 12000,
  wobble: 0,
};
const GROOVE: GrooveProfile = { drone: "build", kick: "four", bass: "full", chh: true, snare: true, micro: null, chord: false };

/** What a test writes into a zone: any top-level field, with regime and groove merged field by field. */
export type PartSketch = Partial<Omit<ZoneEnv, "regime" | "groove">> & {
  regime?: Partial<Regime>;
  groove?: Partial<GrooveProfile>;
};

/** A score in which every zone is plain except those sketched. */
export function fixtureScore(sketches: Readonly<Record<number, PartSketch>> = {}): Score {
  const parts = new Map<number, ZoneEnv>();
  for (let z = 0; z < 10; z++) {
    const k = sketches[z] ?? {};
    parts.set(z, {
      acoustic: ACOUSTIC,
      ...k,
      regime: { ...REGIME, ...k.regime },
      groove: { ...GROOVE, ...k.groove },
    });
  }
  return {
    part: (zone) => {
      const p = parts.get(zone);
      if (!p) throw new Error(`no part for zone ${zone}`);
      return p;
    },
    stage: () => 0,
  };
}
