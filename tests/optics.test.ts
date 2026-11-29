import { describe, expect, it } from "vitest";
import { OPTICS_MODES, type OpticsMode, nextOptics, opticsUniform } from "../src/core/optics";

describe("optics prototype", () => {
  it("cycles through every mode and back to off", () => {
    let m: OpticsMode = OPTICS_MODES[0];
    const seen: OpticsMode[] = [m];
    for (let i = 1; i < OPTICS_MODES.length; i++) seen.push((m = nextOptics(m)));
    expect(new Set(seen).size).toBe(OPTICS_MODES.length);
    expect(nextOptics(m)).toBe(OPTICS_MODES[0]);
    expect(OPTICS_MODES[0]).toBe("off");
  });

  it("packs a distinct shader kind per mode, 0 for off", () => {
    const kinds = OPTICS_MODES.map((m) => opticsUniform(m)[0]);
    expect(kinds[0]).toBe(0);
    expect(new Set(kinds).size).toBe(OPTICS_MODES.length);
    for (const m of OPTICS_MODES) expect(opticsUniform(m)).toHaveLength(4);
  });
});
