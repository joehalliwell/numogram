import { describe, expect, it } from "vitest";
import sceneWgsl from "../src/gpu/shaders/scene.wgsl?raw";
import swarmEngineSrc from "../src/gpu/swarmEngine.ts?raw";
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
import {
  CHAMBER_OVERSCAN,
} from "../src/config";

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

  it("density shading lets settled/tracked particles attain strong intensity while keeping flying trails translucent", () => {
    const centerMatch = stepWgsl.match(/if\s*\(r2\s*==\s*0\)\s*\{\s*w\s*=\s*(\d+)u;/);
    const orthoMatch = stepWgsl.match(/else\s*if\s*\(r2\s*==\s*1\)\s*\{\s*w\s*=\s*(\d+)u;/);
    const diagMatch = stepWgsl.match(/var\s+w:\s*u32\s*=\s*(\d+)u;/);
    const visScaleMatch = stepWgsl.match(/splatDensitySoft\(cy,\s*cx,\s*(\d+)u\)/);
    const flyScaleMatch = stepWgsl.match(/splatDensitySoft\(fy,\s*fx,\s*(\d+)u\)/);
    const dispMatch = displayWgsl.match(/lvl\s*=\s*([0-9.]+)\s*\*\s*\(1\.0\s*-\s*exp\(-([0-9.]+)\s*\*\s*density\)\)/);
    expect(centerMatch && orthoMatch && diagMatch && visScaleMatch && flyScaleMatch && dispMatch).toBeTruthy();

    const w0 = Number(centerMatch![1]);
    const w1 = Number(orthoMatch![1]);
    const w2 = Number(diagMatch![1]);
    const visS = Number(visScaleMatch![1]) / 100;
    const flyS = Number(flyScaleMatch![1]) / 100;
    const cap = Number(dispMatch![1]);
    const k = Number(dispMatch![2]);

    const evalLvl = (raw: number) => cap * (1 - Math.exp(-k * (raw / 1000)));
    const singleFly = evalLvl(w0 * flyS);
    const singleSettled = evalLvl(w0 * visS);
    const settledLine = evalLvl((w0 + 2 * w1) * visS);
    const denseSettled = evalLvl((w0 + 4 * w1 + 4 * w2) * visS);

    // Settled/tracked particles reach crisp high intensity relative to the opacity cap (the cap itself
    // is the overall brightness dial, kept below white); flying trails stay clearly dimmer & translucent
    expect(cap).toBeLessThan(1.0);
    expect(singleSettled).toBeGreaterThan(0.7 * cap);
    expect(settledLine).toBeGreaterThan(0.8 * cap);
    expect(denseSettled).toBeGreaterThan(0.87 * cap);
    expect(singleFly).toBeLessThan(singleSettled * 0.75);
    // Crispness guard: halo skirt stays << center so hollow zones & moats don't fuse
    expect(w1 / w0).toBeLessThan(0.2);
  });

  it("swarm_step.wgsl peels distant particles into inward tracking-loss streams, traps a tight singularity core, and warps radially on pass-through", () => {
    expect(stepWgsl).toMatch(/let\s+safeR\s*=/);
    expect(stepWgsl).toMatch(/if\s*\(\s*tDist\s*>\s*safeR\s*\)/);
    expect(stepWgsl).toMatch(/let\s+coreR\s*=/);
    expect(stepWgsl).toMatch(/remDur\s*=\s*max\(remDur/);
    expect(stepWgsl).toMatch(/u\.wormholeZoom\s*>\s*1\.0001/);
    // Post-landing fountain: idle (un-aimed, not lost) particles wait at the singularity to launch
    expect(stepWgsl).toMatch(/u\.fountainOn\s*==\s*1u/);
    expect(stepWgsl).toMatch(/lostState\[i\]\s*=\s*vec4<f32>/);
  });

  it("scene.wgsl fades post-landing tracking in: acquisition mask scaled by the emergence gain", () => {
    expect(sceneWgsl).toMatch(/frame\.acquireGain\.x\s*\*\s*\(1\.0\s*-\s*smoothstep\(frame\.acquire\.z/);
  });
  it("keeps CHAMBER_OVERSCAN matched: scene.wgsl mirrors config.ts, swarmEngine.ts has no copy", () => {
    const wg = sceneWgsl.match(/const\s+CHAMBER_OVERSCAN\s*:\s*f32\s*=\s*([0-9.]+)/);
    expect(wg).toBeTruthy();
    expect(Number(wg![1])).toBe(CHAMBER_OVERSCAN);
    expect(swarmEngineSrc).not.toMatch(/const\s+CHAMBER_OVERSCAN\s*=/);
    expect(swarmEngineSrc).toMatch(/import\s*\{[^}]*\bCHAMBER_OVERSCAN\b[^}]*\}\s*from\s*"\.\.\/config"/);
  });

  it("swarm_step.wgsl perturbs particles on kickImpulse driven by swarmEngine.ts", () => {
    expect(stepWgsl).toMatch(/kickImpulse\s*:\s*f32/);
    expect(stepWgsl).toMatch(/u\.kickImpulse\s*>\s*0\.01/);
    expect(swarmEngineSrc).toMatch(/KICK_SWARM_CELLS/);
  });
});
