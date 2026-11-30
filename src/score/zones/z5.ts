/**
 * Zone 5: near-ballistic, slow, sprawling crown; a vast open hall, long wide echo; crystalline arp
 */
import type { ZoneEnv } from "../../core/types";

export const z5: ZoneEnv = {
  stage: -0.4,
  regime: { whorl: 0.2, speed: 0.45, pull: 1.0, spread: 1.45, smear: 0.7, shot: 1.9, sprouts: 1.5, pump: 0.65, snow: 0, close: 1 },
  acoustic: { roomSeconds: 5.0, roomDamp: 0.45, roomMix: 0.3, echoBeats: 1.5, echoFeedback: 0.62, echoToneHz: 1800, lowCutHz: 20, highCutHz: 11000, wobble: 0 },
  groove: { drone: "build", kick: "four", bass: "full", chh: true, snare: true, micro: null, chord: true },
  voice: "arp",
};
