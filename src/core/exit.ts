/**
 * Exits: how a world leaves, declared by its zone's part (`ZoneEnv.exit`). The dive is the default
 * and the engine's own; any other exit is a transition scene that changes what the mechanisms do
 * across the last bars into the cut. Each mechanism asks the leaving world's exit, never its zone.
 */
import { DEATH_DARK_BEATS, DEATH_FADE_BEATS, DIVE_BEATS } from "../config";
import type { ZoneEnv } from "./types";

export interface Exit {
  /** Level of the leaving world (1 = alive, 0 = gone), picture and sound, `beatsToCut` beats before the cut. */
  level(beatsToCut: number): number;
  /** Whether the dive pumps spin into the camera roll (otherwise it rides its calm variant). */
  readonly spins: boolean;
  /** Whether the landing machinery (the ker-chunk) drags the next world in. */
  readonly machinery: boolean;
  /** Whether the leaving world's snow lingers into the next world (released over SNOW_RELEASE_BEATS). */
  readonly snowLingers: boolean;
}

/**
 * The drop's death: the world fades out over DEATH_FADE_BEATS, then stays out for DEATH_DARK_BEATS
 * (never less than the dive, which runs unseen in the black) up to the cut.
 */
export function deathLevel(beatsToCut: number): number {
  const dark = Math.max(DEATH_DARK_BEATS, DIVE_BEATS);
  const x = Math.min(1, Math.max(0, (beatsToCut - dark) / DEATH_FADE_BEATS));
  return x * x * (3 - 2 * x);
}

/** The exits a part can name. */
export type ExitName = "dive" | "drop";

export const EXITS: Readonly<Record<ExitName, Exit>> = {
  /** The default: the two-phase singularity pass-through, spinning, with the landing ker-chunk. */
  dive: { level: () => 1, spins: true, machinery: true, snowLingers: true },
  /**
   * A straight drop: the world dies to black, the dive runs unseen in it without spin, then a silent
   * cut (no machinery) into a fully lit next world.
   */
  drop: { level: deathLevel, spins: false, machinery: false, snowLingers: false },
};

/** The exit a world entered through this part leaves by. */
export function exitOf(part: ZoneEnv): Exit {
  return EXITS[part.exit ?? "dive"];
}
