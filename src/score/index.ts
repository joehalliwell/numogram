/** The piece's score: what each zone's world is, as the mechanisms are told it. */
import { envOf } from "../config";
import type { Score } from "../core/score";

export const SCORE: Score = {
  part: envOf,
};
