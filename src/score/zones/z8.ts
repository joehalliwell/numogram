/**
 * Zone 8: underwater, the drowned cities of the Mu Nma and the deep sea; 'mnm', the subvocal hum. Heavy,
 * silky, slow, barely curling mass; everything muffled under a low ceiling in a long dark room, the
 * whole mix wobbling; muffled woody toms, hum, bubbles and hydrophone sonar pings
 */
import type { ZoneEnv } from "../../core/types";

export const z8: ZoneEnv = {
  root: -4,
  motif: [{ semis: 7, at: 0, vel: 0.8 }, { semis: 12, at: 0.25, vel: 0.8 }, { semis: 17, at: 0.5, vel: 0.8 }, { semis: 19, at: 0.75, vel: 1 }],
  stage: -2.3,
  regime: { whorl: 0.35, speed: 0.25, pull: 0.5, spread: 1.15, smear: 1.35, shot: 2.2, sprouts: 1.25, pump: 0.35, snow: 0, close: 1 },
  acoustic: { roomSeconds: 6.0, roomDamp: 0.88, roomMix: 0.38, echoBeats: 1.0, echoFeedback: 0.5, echoToneHz: 600, lowCutHz: 20, highCutHz: 1300, wobble: 0.7 },
  groove: { drone: "build", kick: "four", bass: "dark", chh: false, snare: true, micro: { cycle: 5, kind: "tom" }, chord: false },
  voice: "deep",
};
