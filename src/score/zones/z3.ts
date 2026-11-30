/**
 * Zone 3: the Warp, first zone: swirling nebulae, alien pattern, xenosignal; 'zx', the "buzz-cutter", a
 * "swarming insectoid reversion within mammalian vocality". A fast, tight-curling swarm; a dark
 * swirling room with a feeding-back dub echo; odd-cycle metallic rims and buzz
 */
import type { ZoneEnv } from "../../core/types";

export const z3: ZoneEnv = {
  root: 7,
  motif: [{ semis: 7, at: 0, vel: 0.8 }, { semis: 12, at: 0.25, vel: 0.8 }, { semis: 17, at: 0.5, vel: 0.8 }, { semis: 12, at: 0.75, vel: 1 }],
  stage: 0.6,
  regime: { whorl: 2.6, speed: 2.1, pull: 0.8, spread: 0.9, smear: 0.55, shot: 1.3, sprouts: 0.85, pump: 1.15, snow: 0, close: 1 },
  acoustic: { roomSeconds: 2.8, roomDamp: 0.6, roomMix: 0.25, echoBeats: 0.5, echoFeedback: 0.6, echoToneHz: 1400, lowCutHz: 40, highCutHz: 7000, wobble: 0.35 },
  groove: { drone: "build", kick: "four", bass: "full", chh: true, snare: true, micro: { cycle: 7, kind: "clave" }, chord: false },
  voice: "buzz",
};
