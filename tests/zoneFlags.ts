/** Find zones by their environment's flags, so mechanism tests never hard-code which zone has what. */
import { envOf } from "../src/config";
import type { ZoneEnv } from "../src/core/types";

export const ZONE_IDS: readonly number[] = [...Array(10).keys()];
export const zoneWhere = (p: (e: ZoneEnv) => boolean): number | undefined => ZONE_IDS.find((z) => p(envOf(z)));
