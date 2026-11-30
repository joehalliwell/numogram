/** Worlds of the shipped score, for mechanism tests that still run on it. */
import { worldZone } from "../../src/audio/pattern";
import { worldOf, type World } from "../../src/core/score";
import { SCORE } from "../../src/score";

/** The world entered through `zone`. */
export const W = (zone: number): World => worldOf(SCORE, zone);
/** The lore's world playing at loop beat `beat`. */
export const loreW = (beat: number): World => W(worldZone(beat));
