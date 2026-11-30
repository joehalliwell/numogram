import { describe, expect, it } from "vitest";
import display from "../src/gpu/shaders/swarm_display.wgsl?raw";
import engine from "../src/gpu/swarmEngine.ts?raw";
import exporter from "../src/export/exporter.ts?raw";
import mainSrc from "../src/main.ts?raw";

describe("black snow reaches the display", () => {
  it("overdrive does not brighten the snow ground, but blackout still darkens it", () => {
    expect(display).toMatch(/min\(\s*g\s*,\s*1\.0\s*\)/);
    expect(engine).toMatch(/options\?\.snowGround/);
    expect(exporter.match(/snowGround:\s*frame\.snowGround/g)?.length).toBe(2);
    expect(mainSrc).toMatch(/snowGround:\s*lastFrame\.snowGround/);
  });
});
