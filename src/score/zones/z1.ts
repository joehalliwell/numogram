/**
 * Zone 1: viscous, heavy curl; a damp, dark, low-ceilinged chamber with a thick dub tail; noise sweep
 */
import type { ZoneEnv } from "../../core/types";

export const z1: ZoneEnv = {
  root: 3,
  motif: [{ semis: 3, at: 0, vel: 0.8 }, { semis: 7, at: 0.25, vel: 0.8 }, { semis: 12, at: 0.5, vel: 0.8 }, { semis: 15, at: 0.75, vel: 1 }],
  stage: 0.0,
  regime: { whorl: 1.25, speed: 0.8, pull: 1.0, spread: 1.0, smear: 1.0, shot: 1.0, sprouts: 1.0, pump: 0.7, snow: 0, close: 1 },
  acoustic: { roomSeconds: 2.2, roomDamp: 0.75, roomMix: 0.22, echoBeats: 0.75, echoFeedback: 0.55, echoToneHz: 1100, lowCutHz: 25, highCutHz: 6500, wobble: 0 },
  groove: { drone: "build", kick: "four", bass: "full", chh: true, snare: true, micro: { cycle: 5, kind: "rim" }, chord: true },
  voice: "sweep",
};
