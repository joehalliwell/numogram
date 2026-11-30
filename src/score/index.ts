/**
 * The piece's score: each zone's part, one file per zone in `zones/` (what its world is made of,
 * sounds like and plays; the fields are documented on `ZoneEnv`, the lore is in .plex/lore/).
 * Mechanisms are handed it as a `Score`; they never import the parts.
 */
import type { Score } from "../core/score";
import type { ZoneEnv } from "../core/types";
import { z0 } from "./zones/z0";
import { z1 } from "./zones/z1";
import { z2 } from "./zones/z2";
import { z3 } from "./zones/z3";
import { z4 } from "./zones/z4";
import { z5 } from "./zones/z5";
import { z6 } from "./zones/z6";
import { z7 } from "./zones/z7";
import { z8 } from "./zones/z8";
import { z9 } from "./zones/z9";

const PARTS: readonly ZoneEnv[] = [z0, z1, z2, z3, z4, z5, z6, z7, z8, z9];

export const SCORE: Score = {
  part(zone) {
    const p = PARTS[zone];
    if (!p) throw new Error(`no part for zone ${zone}`);
    return p;
  },
};
