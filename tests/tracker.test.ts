import { describe, expect, it } from "vitest";
import { BloomScene, KalmanTracker2D } from "../src/core/bloom";
import type { AffineOp, SceneFrame } from "../src/core/types";
import { TrackerScope, TrackerTrail, trackerGeometry } from "../src/overlay/tracker";
import {
  TRACKER_ARM_MAX,
  TRACKER_ARM_MIN,
  TRACKER_LEAD_SECONDS,
  TRACKER_ERR_K,
  TRACKER_TRAIL_FRAMES,
} from "../src/config";

const affine = (s: number, tx: number, ty: number): AffineOp => ({
  kind: "affine",
  m00: s,
  m01: 0,
  m10: 0,
  m11: s,
  tx,
  ty,
});

describe("Kalman tracker exposes its internals", () => {
  it("uncertainty grows while coasting and shrinks on a measurement", () => {
    const kf = new KalmanTracker2D(0.5, 0.5, 0.28, 0.2);
    const s0 = kf.sigma;
    for (let i = 0; i < 30; i++) kf.predict(1 / 30);
    const sCoast = kf.sigma;
    expect(sCoast).toBeGreaterThan(s0);
    kf.update(0.5, 0.5, 1 / 30);
    expect(kf.sigma).toBeLessThan(sCoast);
  });
  it("residual (smoothed innovation RMS) reads the tracking error, unlike the converged covariance", () => {
    const still = new KalmanTracker2D(0.5, 0.5, 0.28, 0.2);
    const jitter = new KalmanTracker2D(0.5, 0.5, 0.28, 0.2);
    for (let i = 0; i < 120; i++) {
      still.update(0.5, 0.5, 1 / 30);
      jitter.update(0.5 + (i % 2 ? 0.04 : -0.04), 0.5, 1 / 30);
    }
    // Same tuning, same update rate: the covariance has converged to the same fixed point...
    expect(jitter.sigma).toBeCloseTo(still.sigma, 9);
    // ...but the residual tells a still mass from a jittering one
    expect(still.residual).toBeLessThan(1e-6);
    expect(jitter.residual).toBeGreaterThan(0.03);
    // and it relaxes once the measurement settles
    const r0 = jitter.residual;
    for (let i = 0; i < 60; i++) jitter.update(0.5, 0.5, 1 / 30);
    expect(jitter.residual).toBeLessThan(r0 / 2);
  });
  it("velocity follows a moving measurement", () => {
    const kf = new KalmanTracker2D(0, 0, 0.28, 0.2);
    for (let i = 0; i < 90; i++) kf.update(0.01 * i, -0.005 * i, 1 / 30);
    const [vx, vy] = kf.velocity;
    expect(vx).toBeGreaterThan(0);
    expect(vy).toBeLessThan(0);
  });
});

describe("tracker trail", () => {
  it("keeps only the last TRACKER_TRAIL_FRAMES estimates, oldest first, and clears", () => {
    const trail = new TrackerTrail();
    for (let i = 0; i < TRACKER_TRAIL_FRAMES + 10; i++) trail.push([i, 0]);
    expect(trail.points).toHaveLength(TRACKER_TRAIL_FRAMES);
    expect(trail.points[0][0]).toBe(10);
    expect(trail.points[TRACKER_TRAIL_FRAMES - 1][0]).toBe(TRACKER_TRAIL_FRAMES + 9);
    trail.clear();
    expect(trail.points).toHaveLength(0);
  });
});

describe("tracker overlay geometry", () => {
  const scene = new BloomScene(0);
  const k = 900; // settled, overlay locked
  const base = scene.buildFrame(k / 1440, k, 16 / 9, 2, false);
  const frame: SceneFrame = { ...base, cameraOp: affine(2, 0.1, -0.05) };
  const readout = { pos: [0.4, 0.5] as [number, number], vel: [0.2, -0.1] as [number, number], residual: 0.01 };

  it("projects estimate, lead and trail from chamber space through the camera", () => {
    const g = trackerGeometry(frame, readout, [
      [0.3, 0.5],
      [0.35, 0.5],
    ])!;
    expect(g).not.toBeNull();
    expect(g.centre[0]).toBeCloseTo(2 * 0.4 + 0.1, 12);
    expect(g.centre[1]).toBeCloseTo(2 * 0.5 - 0.05, 12);
    expect(g.lead[0]).toBeCloseTo(2 * (0.4 + 0.2 * TRACKER_LEAD_SECONDS) + 0.1, 12);
    expect(g.lead[1]).toBeCloseTo(2 * (0.5 - 0.1 * TRACKER_LEAD_SECONDS) - 0.05, 12);
    expect(g.trail).toHaveLength(2);
    expect(g.trail[0][0]).toBeCloseTo(2 * 0.3 + 0.1, 12);
  });

  it("draws the arms at k residuals in screen units, clamped to a legible range", () => {
    expect(trackerGeometry(frame, readout, [])!.arm).toBeCloseTo(
      Math.min(TRACKER_ARM_MAX, Math.max(TRACKER_ARM_MIN, TRACKER_ERR_K * 0.01 * 2)),
      12,
    );
    expect(trackerGeometry(frame, { ...readout, residual: 1e-6 }, [])!.arm).toBe(TRACKER_ARM_MIN);
    expect(trackerGeometry(frame, { ...readout, residual: 10 }, [])!.arm).toBe(TRACKER_ARM_MAX);
  });

  it("disappears with the rest of the overlay (lost lock, boot)", () => {
    expect(trackerGeometry({ ...frame, signalGain: 0 }, readout, [])).toBeNull();
    expect(trackerGeometry({ ...frame, inBoot: true }, readout, [])).toBeNull();
  });
});

describe("free-standing tracker scope (export)", () => {
  it("follows the measured centroid, grows its trail, and clears it on a landing re-seed", () => {
    const scene = new BloomScene(0);
    const frame = scene.buildFrame(900 / 1440, 900, 16 / 9, 2, false);
    const scope = new TrackerScope();
    let g = null;
    for (let i = 0; i < 10; i++) g = scope.step({ ...frame, kalmanReset: null }, [0.8 + 0.01 * i, 0.5], 1 / 30);
    expect(g!.trail.length).toBe(10);
    expect(g!.lead[0]).toBeGreaterThan(g!.centre[0]); // moving right: the lead points ahead
    const landed = scope.step({ ...frame, kalmanReset: [0.9, 0.5] }, [0.9, 0.5], 1 / 30);
    expect(landed!.trail.length).toBe(1);
  });
});
