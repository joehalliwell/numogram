/**
 * Zone 9: the Plex, the bottom of everything: the "Cthellloid metallic ocean of the earth's iron core",
 * the City of the Worms, the Old Ones, the deep past; 'tn', vocal nullity. Loops on itself (Gt-45).
 * It "initiates and envelops the Ninth-Phase of Pandemonium" (512 impulse-entities): a compact
 * swarm pulled in to the core but churning like molten metal and teeming with impulses; a metallic
 * ringing room, dark dub echo; plaintive metal tone & strikes, a nine-sixteenth rim cycle looping
 * on itself
 */
import type { ZoneEnv } from "../../core/types";

export const z9: ZoneEnv = {
  root: 10,
  motif: [{ semis: 22, at: 0, vel: 0.8 }, { semis: 19, at: 0.25, vel: 0.8 }, { semis: 15, at: 0.5, vel: 0.8 }, { semis: 10, at: 0.75, vel: 1 }],
  stage: 2.95,
  regime: { whorl: -1.8, speed: 1.3, pull: 1.0, spread: 0.65, smear: 0.3, shot: 2.0, sprouts: 1.4, pump: 1.4, snow: 0, close: 1 },
  acoustic: { roomSeconds: 4.0, roomDamp: 0.35, roomMix: 0.35, echoBeats: 1.0, echoFeedback: 0.55, echoToneHz: 900, lowCutHz: 25, highCutHz: 5000, wobble: 0.2 },
  groove: { drone: "off", kick: "four", bass: "full", chh: true, snare: true, micro: { cycle: 9, kind: "rim" }, chord: false },
  voice: "core",
};
