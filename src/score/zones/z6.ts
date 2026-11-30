/**
 * Zone 6: the Warp's other zone: "the dead eye of the cyclone", turbular erosion, "gnostic death", event
 * horizon, shocking disappearances; 'tch'. Sharp, cold counter-vortex (6+3 Warp spin) with the 4/4
 * storm pulsing behind the event horizon (techno chain) under a bone-dry sinking sub and 'tch'
 */
import type { ZoneEnv } from "../../core/types";

export const z6: ZoneEnv = {
  root: -2,
  motif: [{ semis: 3, at: 0, vel: 0.8 }, { semis: 7, at: 0.25, vel: 0.8 }, { semis: 12, at: 0.5, vel: 0.8 }, { semis: 7, at: 0.75, vel: 1 }],
  stage: 1.85,
  regime: { whorl: -1.6, speed: 0.9, pull: 0.75, spread: 0.65, smear: 0.45, shot: 1.4, sprouts: 0.25, pump: 0.45, snow: 0, close: 1 },
  acoustic: { roomSeconds: 0.4, roomDamp: 0.9, roomMix: 0.05, echoBeats: 2.0, echoFeedback: 0.3, echoToneHz: 800, lowCutHz: 30, highCutHz: 3000, wobble: 0 },
  techno: { roomSeconds: 4.5, roomDamp: 0.8, roomMix: 0.45, echoBeats: 1.5, echoFeedback: 0.35, echoToneHz: 700, lowCutHz: 110, highCutHz: 900, wobble: 0.1 },
  groove: { drone: "floor", kick: "four", bass: "dark", chh: false, snare: false, micro: { cycle: 7, kind: "clave" }, chord: false },
  voice: "eye",
};
