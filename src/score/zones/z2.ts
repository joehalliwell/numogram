/**
 * Zone 2: air: mist, vaporization and hazing (the hydrocycle's cloud-building), winged totems, Venus's
 * atmosphere. A light drifting hazy swarm; thin bright air, high ceiling, no floor weight, faint
 * drift; a breathy string top breathing in and out over a spacious groove
 */
import type { ZoneEnv } from "../../core/types";

export const z2: ZoneEnv = {
  root: 6,
  motif: [{ semis: 5, at: 0, vel: 0.8 }, { semis: 10, at: 0.25, vel: 0.8 }, { semis: 15, at: 0.5, vel: 0.8 }, { semis: 17, at: 0.75, vel: 1 }],
  stage: -1.05,
  regime: { whorl: 0.6, speed: 1.25, pull: 0.55, spread: 1.25, smear: 2.2, shot: 0.65, sprouts: 1.1, pump: 0.25, snow: 0, close: 1 },
  acoustic: { roomSeconds: 3.5, roomDamp: 0.2, roomMix: 0.3, echoBeats: 0.75, echoFeedback: 0.45, echoToneHz: 4500, lowCutHz: 120, highCutHz: 18000, wobble: 0.15 },
  groove: { drone: "off", kick: "four", bass: "dark", chh: true, snare: false, micro: null, chord: true },
  voice: "breath",
};
