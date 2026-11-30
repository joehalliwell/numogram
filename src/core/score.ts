/**
 * The contract between the score and the mechanisms. The mechanisms never read the score's contents
 * from config: they are handed a `Score` and ask it, by zone, what the world entered through that
 * zone is made of.
 */
import type { ZoneEnv } from "./types";

export interface Score {
  /** The world entered through `zone`: its material, acoustics, groove, voice and flags. */
  part(zone: number): ZoneEnv;
  /** That world's stage cant (radians): its resting orientation, and the roll servo's horizontal. */
  stage(zone: number): number;
}

/** A world in play: the zone it was entered through (lore: pitch, seeds) and its part. */
export interface World {
  readonly zone: number;
  readonly part: ZoneEnv;
}

export const worldOf = (score: Score, zone: number): World => ({ zone, part: score.part(zone) });
