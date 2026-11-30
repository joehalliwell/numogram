/**
 * Zone 0: the Plex's void: "flatline and loss of signal", "black snow", 'eiaoung', "the silent whisper
 * of the ulterior depths"; no populations. A barren, motionless, heavy black-snow swarm; dead dry
 * air; flatline silence mid-world (only black-snow hiss and landing/launch accents)
 */
import type { ZoneEnv } from "../../core/types";

export const z0: ZoneEnv = {
  root: -5,
  motif: [{ semis: 12, at: 0, vel: 0.8 }, { semis: 10, at: 0.25, vel: 0.8 }, { semis: 5, at: 0.5, vel: 0.8 }, { semis: 0, at: 0.75, vel: 1 }],
  stage: 1.15,
  regime: { whorl: 0.0, speed: 0.3, pull: 0.1, spread: 1.2, smear: 0.8, shot: 0.9, sprouts: 0.6, pump: 0.0, snow: 1, close: 2.0 },
  acoustic: { roomSeconds: 0.3, roomDamp: 0.95, roomMix: 0.02, echoBeats: 2.0, echoFeedback: 0.2, echoToneHz: 600, lowCutHz: 60, highCutHz: 9000, wobble: 0 },
  techno: { roomSeconds: 5.5, roomDamp: 0.85, roomMix: 0.5, echoBeats: 2.0, echoFeedback: 0.4, echoToneHz: 500, lowCutHz: 380, highCutHz: 1400, wobble: 0.3 },
  groove: { drone: "floor", kick: "none", bass: "mute", chh: false, snare: false, micro: null, chord: false, metronome: true },
  voice: "void",
  blind: ["gates", "rites", "analysis"], // loss of signal: the analysis reads nothing but the way out
  exit: "drop", // its one way out (its only link) is a straight drop: it dies, no spin, no machinery
};
