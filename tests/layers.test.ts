import { describe, expect, it } from "vitest";

/** Every source module's text, by path relative to src/. */
const SOURCES = Object.fromEntries(
  Object.entries(import.meta.glob("../src/**/*.ts", { query: "?raw", import: "default", eager: true })).map(
    ([path, text]) => [path.slice("../src/".length), text as string],
  ),
);

/** The top-level src/ directories that the modules of `dir` import from, other than itself. */
function importsOf(dir: string): Set<string> {
  const seen = new Set<string>();
  for (const [path, text] of Object.entries(SOURCES)) {
    if (!path.startsWith(`${dir}/`)) continue;
    for (const m of text.matchAll(/from\s+"(\.[^"]+)"/g)) {
      const parts = path.split("/").slice(0, -1);
      for (const seg of m[1].split("/")) {
        if (seg === "..") parts.pop();
        else if (seg !== ".") parts.push(seg);
      }
      if (parts[0] !== dir) seen.add(parts[0]);
    }
  }
  return seen;
}

describe("layers", () => {
  it("finds the sources", () => {
    expect(importsOf("audio").has("core")).toBe(true);
  });

  it("the mechanisms (core) never reach into a renderer (audio, gpu)", () => {
    const deps = importsOf("core");
    expect(deps.has("audio")).toBe(false);
    expect(deps.has("gpu")).toBe(false);
  });

  it("the score is pure: it reads lore and types from core, never a renderer", () => {
    const deps = importsOf("score");
    expect(deps.has("audio")).toBe(false);
    expect(deps.has("gpu")).toBe(false);
  });
});
