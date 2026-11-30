/**
 * Zone 4: Mars and the volcanic jungles of the Tak Nma; riverine flow, delta-phase terminal deliria,
 * malarial nightmares, red-out, rabid predators; "the 'four-four beats' of rigidly metric
 * dance-music". A razor-sharp, counter-handed, predatory swarm; a hot humid room with heat-haze
 * wobble; the beat hard, tight and dry (its own techno acoustic); single-note beating Reese pulse
 */
import type { ZoneEnv } from "../../core/types";

export const z4: ZoneEnv = {
  root: 1,
  motif: [{ semis: 10, at: 0, vel: 0.8 }, { semis: 15, at: 0.25, vel: 0.8 }, { semis: 19, at: 0.5, vel: 0.8 }, { semis: 22, at: 0.75, vel: 1 }],
  stage: -1.7,
  regime: { whorl: -1.4, speed: 1.7, pull: 1.0, spread: 1.1, smear: 0.35, shot: 1.8, sprouts: 1.6, pump: 1.3, snow: 0, close: 1 },
  acoustic: { roomSeconds: 2.5, roomDamp: 0.7, roomMix: 0.25, echoBeats: 0.75, echoFeedback: 0.5, echoToneHz: 1500, lowCutHz: 30, highCutHz: 8000, wobble: 0.25 },
  techno: { roomSeconds: 0.6, roomDamp: 0.5, roomMix: 0.08, echoBeats: 0.5, echoFeedback: 0.2, echoToneHz: 3000, lowCutHz: 25, highCutHz: 16000, wobble: 0 },
  groove: { drone: "off", kick: "four", bass: "full", chh: true, snare: true, micro: null, chord: false, bassGate: 0.45 },
  voice: "reese",
};
