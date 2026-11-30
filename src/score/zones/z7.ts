/**
 * Zone 7: counter-handed, frantic, tight crown; a small bright box, thin floor, quick slapback; a whale
 * call
 */
import type { ZoneEnv } from "../../core/types";

export const z7: ZoneEnv = {
  stage: 2.72,
  regime: { whorl: -2.0, speed: 2.0, pull: 0.6, spread: 0.7, smear: 0.4, shot: 1.5, sprouts: 0.9, pump: 1.2, snow: 0, close: 1 },
  acoustic: { roomSeconds: 0.6, roomDamp: 0.15, roomMix: 0.14, echoBeats: 0.25, echoFeedback: 0.35, echoToneHz: 3600, lowCutHz: 70, highCutHz: 17000, wobble: 0 },
  groove: { drone: "off", kick: "four", bass: "full", chh: true, snare: true, micro: { cycle: 5, kind: "rim" }, chord: false },
  voice: "whale",
};
