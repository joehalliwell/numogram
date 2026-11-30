import { describe, expect, it } from "vitest";

const sources = import.meta.glob("../src/**/*.ts", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

/** The score's contents in config.ts: only the score itself may read them. */
const CONTENT = ["ZONES", "envOf", "scoreAcousticOf", "ZONE_STAGE_ANGLES"];

describe("mechanisms take the score as a parameter", () => {
  it("no module outside src/score imports the score's contents from config", () => {
    const offenders: string[] = [];
    for (const [path, src] of Object.entries(sources)) {
      if (path.startsWith("../src/score/") || path === "../src/config.ts") continue;
      for (const m of src.matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*["'](?:\.\.?\/)+config["']/g)) {
        const names = m[1].split(",").map((s) => s.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0]);
        for (const n of names) if (CONTENT.includes(n)) offenders.push(`${path}: ${n}`);
      }
    }
    expect(sources["../src/core/bloom.ts"]).toBeDefined(); // the glob found the sources
    expect(offenders).toEqual([]);
  });
});
