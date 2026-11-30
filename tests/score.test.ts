import { describe, expect, it } from "vitest";

const sources = import.meta.glob("../src/**/*.ts", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

/** The module path `spec` names, imported from `from` (both relative to tests/). */
function resolve(from: string, spec: string): string {
  const parts = from.split("/").slice(0, -1);
  for (const seg of spec.split("/")) {
    if (seg === "..") parts.pop();
    else if (seg !== ".") parts.push(seg);
  }
  return parts.join("/");
}

/** Where the parts are handed to the mechanisms: the app and the exporter. */
const ENTRY = ["../src/main.ts", "../src/export/exporter.ts"];

describe("mechanisms take the score as a parameter", () => {
  it("only the entry points import the score's parts (src/score/index.ts, src/score/zones)", () => {
    const offenders: string[] = [];
    for (const [path, src] of Object.entries(sources)) {
      if (path.startsWith("../src/score/") || ENTRY.includes(path)) continue;
      for (const m of src.matchAll(/from\s*["'](\.[^"']+)["']/g)) {
        const target = resolve(path, m[1]);
        if (target === "../src/score" || target === "../src/score/index" || target.startsWith("../src/score/zones/")) {
          offenders.push(`${path}: ${m[1]}`);
        }
      }
    }
    expect(sources["../src/core/bloom.ts"]).toBeDefined(); // the glob found the sources
    expect(sources["../src/score/zones/z0.ts"]).toBeDefined();
    expect(offenders).toEqual([]);
  });
});
