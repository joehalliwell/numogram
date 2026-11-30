import { LOOP_FRAMES } from "../src/config";
import { SCORE } from "../src/score";
import { describe, expect, it } from "vitest";
import { BloomScene } from "../src/core/bloom";
import type { SceneFrame, ZoneAnchor } from "../src/core/types";
import { overlayLocked } from "../src/overlay/glitch";
import { observationWeights } from "../src/overlay/observe";
import { renderOverlay } from "../src/overlay/overlayRenderer";
import stepWgsl from "../src/gpu/shaders/swarm_step.wgsl?raw";
import displayWgsl from "../src/gpu/shaders/swarm_display.wgsl?raw";
import engineSrc from "../src/gpu/swarmEngine.ts?raw";
import {
  DEFAULTS,
  QUANTUM_OBSERVE_SOFT,
  QUANTUM_BOUND,
  QUANTUM_GROUND,
  QUANTUM_SMEAR_CELLS,
  QUANTUM_STATES,
  QUANTUM_SHOT_PHOTONS,
} from "../src/config";

const anchor = (zone: number, diveTarget = false): ZoneAnchor =>
  ({ zone, x: 0.5, y: 0.5, r: 0.05, alpha: 1, diveTarget }) as ZoneAnchor;

describe("observation: the detector's attention collapses the swarm", () => {
  it("weights an anchor 1 when its reticle was drawn, 0 otherwise (dive inset kept distinct)", () => {
    const anchors = [anchor(7), anchor(5), anchor(7, true), anchor(1)];
    expect(observationWeights(anchors, [anchor(7, true), anchor(1)])).toEqual([0, 0, 1, 1]);
    expect(observationWeights(anchors, [])).toEqual([0, 0, 0, 0]);
  });

  const stubCtx = (): CanvasRenderingContext2D => {
    (globalThis as Record<string, unknown>).Path2D ??= class {
      moveTo() {}
      lineTo() {}
    };
    const st: Record<string, unknown> = {};
    return new Proxy(st, {
      get: (t, k) => (k in t ? t[k as string] : () => undefined),
      set: (t, k, v) => ((t[k as string] = v), true),
    }) as unknown as CanvasRenderingContext2D;
  };
  const scene = new BloomScene(SCORE, 0);
  const frames: SceneFrame[] = [];
  for (let k = 0; k < LOOP_FRAMES; k += 4) frames.push(scene.buildFrame(k / LOOP_FRAMES, k, 16 / 9, 2, false));
  const telem = (f: SceneFrame) =>
    ({
      total: 0,
      zones: f.zoneAnchors.map((a) => ({ anchor: a, resolved: 400, coverage: 0.9, flying: 0 })),
    }) as unknown as Parameters<typeof renderOverlay>[4];

  it("renderOverlay reports the reticles it drew: several with lock, only the active zone without", () => {
    let most = 0;
    for (const f of frames.filter(overlayLocked)) {
      const seen = renderOverlay(stubCtx(), 1600, 900, f, telem(f), 0, true);
      for (const a of seen) expect(f.zoneAnchors).toContain(a);
      most = Math.max(most, seen.length);
    }
    expect(most).toBeGreaterThan(1);

    const unlocked = frames.find((f) => !overlayLocked(f) && !f.inBoot && f.zoneAnchors.some((a) => a.active))!;
    const seenU = renderOverlay(stubCtx(), 1600, 900, unlocked, telem(unlocked), 0, true);
    expect(seenU.length).toBeGreaterThanOrEqual(1);
    expect(seenU.every((a) => a.active || a.diveTarget)).toBe(true);
  });
});

describe("quantum display (GPU): only where particles are drawn changes, never where they are", () => {
  it("swarm_step scatters isVis/isFly particles at a superposed position, smeared unless observed", () => {
    expect(stepWgsl).toMatch(/quantumSmear:\s*f32/);
    expect(stepWgsl).toMatch(/anchors\[a\]\.w/); // observation weight per anchor
    expect(stepWgsl).toMatch(/u\.quantumSmear\s*\*\s*\(1\.0\s*-\s*obs\)/);
    // scatter cells come from the superposed position...
    expect(stepWgsl).toMatch(/let cy = i32\(round\(sp\.x\)\)/);
    expect(stepWgsl).toMatch(/let fy = i32\(round\(sp\.x\)\)/);
    // ...while telemetry (centroid, zone counts) keeps the true draw position
    expect(stepWgsl).toMatch(/let py = \(drawPos\.x/);
  });

  it("keeps fine detail: a ground state on the true cell, and bound (settled) particles less spread", () => {
    expect(QUANTUM_GROUND).toBeGreaterThan(0);
    expect(QUANTUM_GROUND).toBeLessThan(1);
    expect(QUANTUM_BOUND).toBeGreaterThan(0);
    expect(QUANTUM_BOUND).toBeLessThan(1);
    expect(Number(/const QUANTUM_GROUND: f32 = ([0-9.]+)/.exec(stepWgsl)![1])).toBe(QUANTUM_GROUND);
    expect(Number(/const QUANTUM_BOUND: f32 = ([0-9.]+)/.exec(stepWgsl)![1])).toBe(QUANTUM_BOUND);
    // the per-frame draw keeps the particle home with probability QUANTUM_GROUND...
    expect(stepWgsl).toMatch(/let roll = hash01\(i, frameKey, 23u\)/);
    expect(stepWgsl).toMatch(/roll >= QUANTUM_GROUND/);
    // ...and settled particles spread by QUANTUM_BOUND of the free (flying) spread
    expect(stepWgsl).toMatch(/select\(1\.0, QUANTUM_BOUND, isVis\)/);
  });

  it("mirrors the quantum constants from config, and names the anchor weight field", () => {
    expect(Number(/const QUANTUM_STATES: u32 = (\d+)u/.exec(stepWgsl)![1])).toBe(QUANTUM_STATES);
    expect(Number(/const QUANTUM_OBSERVE_SOFT: f32 = ([0-9.]+)/.exec(stepWgsl)![1])).toBe(QUANTUM_OBSERVE_SOFT);
    expect(stepWgsl).toMatch(/struct ZoneAnchorGpu \{[^}]*\bw: f32/);
  });

  it("swarm_display adds photon shot noise per cell, per frame, off when the photon count is 0", () => {
    expect(displayWgsl).toMatch(/shot:\s*vec4<f32>/);
    expect(displayWgsl).toMatch(/u\.shot\.x\s*>\s*0\.0/);
    expect(displayWgsl).toMatch(/fn shotNoise/);
  });

  it("swarmEngine writes observation weights, smear and photon count", () => {
    expect(engineSrc).toMatch(/ancData\[4 \* i \+ 3\]\s*=\s*options\?\.observation\?\.\[i\]\s*\?\?\s*0/);
    expect(engineSrc).toMatch(/f32\[38\]\s*=/);
    expect(engineSrc).toMatch(/new ArrayBuffer\(80\)/);
    expect(engineSrc).toMatch(/mkBuf\(80, U_DST\)/);
  });

  it("is on by default, with a real smear and photon budget", () => {
    expect(DEFAULTS.quantum).toBe(true);
    expect(QUANTUM_SMEAR_CELLS).toBeGreaterThan(0);
    expect(QUANTUM_SHOT_PHOTONS).toBeGreaterThan(0);
  });
});
