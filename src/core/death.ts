/**
 * A straight exit's death, shared by picture and sound: the world fades out over DEATH_FADE_BEATS,
 * then stays out for DEATH_DARK_BEATS (never less than the dive, which runs unseen in the black) up
 * to the cut.
 */
import { DEATH_DARK_BEATS, DEATH_FADE_BEATS, DIVE_BEATS } from "../config";

/** Level (1 = alive, 0 = gone) `beatsToCut` beats before a straight exit's cut. */
export function deathLevel(beatsToCut: number): number {
  const dark = Math.max(DEATH_DARK_BEATS, DIVE_BEATS);
  const x = Math.min(1, Math.max(0, (beatsToCut - dark) / DEATH_FADE_BEATS));
  return x * x * (3 - 2 * x);
}
