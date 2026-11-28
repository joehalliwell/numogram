import { describe, expect, it } from "vitest";
import sceneWgsl from "../src/gpu/shaders/scene.wgsl?raw";
import selectWgsl from "../src/gpu/shaders/swarm_select.wgsl?raw";
import claimWgsl from "../src/gpu/shaders/swarm_claim.wgsl?raw";
import stepWgsl from "../src/gpu/shaders/swarm_step.wgsl?raw";
import displayWgsl from "../src/gpu/shaders/swarm_display.wgsl?raw";
import {
  POST_BLUR_WGSL,
  POST_COMBINE_WGSL,
  POST_DOWNSAMPLE_WGSL,
} from "../src/gpu/shaders/postShaders";
import {
  SWARM_COMPACT_FREE_WGSL,
  SWARM_COMPACT_IDLE_WGSL,
  SWARM_PAIR_WGSL,
  SWARM_RADIX_WGSL,
} from "../src/gpu/shaders/swarmRadixShaders";

// Full WGSL reserved word list (W3C WGSL spec §15.2)
const WGSL_RESERVED = new Set(
  (
    "NULL Self abstract active alignas alignof as asm asm_fragment async attribute auto await " +
    "become cast catch class co_await co_return co_yield coherent column_major common compile " +
    "compile_fragment concept const_cast consteval constexpr constinit crate debugger decltype " +
    "delete demote demote_to_helper do dynamic_cast enum explicit export extends extern external " +
    "filter final finally friend from fxgroup get goto groupshared highp impl implements import " +
    "inline instanceof interface layout lowp macro macro_rules match mediump meta mod module " +
    "move mut mutable namespace new nil noexcept noinline nointerpolation non_coherent noncoherent " +
    "noperspective null nullptr of operator package packoffset partition pass patch pixelfragment " +
    "precise precision premerge priv protected pub public readonly ref regardless register " +
    "reinterpret_cast require resource restrict self set shared sizeof smooth snorm static " +
    "static_assert static_cast std subroutine super target template this thread_local throw " +
    "trait try type typedef typeid typename typeof union unless unorm unsafe unsized use using " +
    "varying virtual volatile wgsl where with writeonly yield"
  ).split(" "),
);

const SHADERS: Record<string, string> = {
  "scene.wgsl": sceneWgsl,
  "post_downsample": POST_DOWNSAMPLE_WGSL,
  "post_blur": POST_BLUR_WGSL,
  "post_combine": POST_COMBINE_WGSL,
  "swarm_select.wgsl": selectWgsl,
  "swarm_claim.wgsl": claimWgsl,
  "swarm_compact_idle": SWARM_COMPACT_IDLE_WGSL,
  "swarm_compact_free": SWARM_COMPACT_FREE_WGSL,
  "swarm_radix": SWARM_RADIX_WGSL,
  "swarm_pair": SWARM_PAIR_WGSL,
  "swarm_step.wgsl": stepWgsl,
  "swarm_display.wgsl": displayWgsl,
};

describe("WGSL static hygiene", () => {
  it.each(Object.entries(SHADERS))(
    "%s uses no WGSL reserved keywords as identifiers",
    (_name, source) => {
      const hits: string[] = [];
      source.split("\n").forEach((line, idx) => {
        const code = line.replace(/\/\/.*/, "");
        for (const m of code.matchAll(/\b[A-Za-z_][A-Za-z0-9_]*\b/g)) {
          if (WGSL_RESERVED.has(m[0])) {
            hits.push(`line ${idx + 1}: '${m[0]}'`);
          }
        }
      });
      expect(hits).toEqual([]);
    },
  );

  it("swarm_claim.wgsl guards prev >= 0 before checking FAR_BIT (since -1 has bit 30 set)", () => {
    expect(claimWgsl).not.toMatch(/if\s*\(\s*\(prev\s*&\s*FAR_BIT\)\s*!=\s*0\s*\)/);
    expect(claimWgsl).toMatch(/prev\s*>=\s*0\s*&&\s*\(prev\s*&\s*FAR_BIT\)\s*!=\s*0/);
  });

  it("swarm_step.wgsl avoids unguarded d / dist inside select and recovers NaN positions", () => {
    expect(stepWgsl).not.toMatch(/select\([^)]*d\s*\/\s*dist/);
    expect(stepWgsl).toMatch(/max\(\s*dist\s*,/);
  });
});
