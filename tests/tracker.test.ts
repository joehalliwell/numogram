import { describe, expect, it } from "vitest";
import { SCORE } from "../src/score";
import { BloomScene, KalmanTracker2D, servoTarget } from "../src/core/bloom";
import type { AffineOp, SceneFrame } from "../src/core/types";
import { TrackerScope, TrackerTrail, trackerGeometry } from "../src/overlay/tracker";
import {
  LOOP_BEATS,
  SEG_BEATS,
  SEG_BOUNDS,
  SEG_HOLDS,
  TRACKER_ARM,
  TRACKER_HORIZON,
  TRACKER_LEAD_SECONDS,
  TRACKER_SERVO_SHOW,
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
  const scene = new BloomScene(SCORE, 0);
  const k = 900; // settled, overlay locked
  const base = scene.buildFrame(k / 1440, k, 16 / 9, 2, false);
  const frame: SceneFrame = { ...base, cameraOp: affine(2, 0.1, -0.05) };
  const readout = { pos: [0.4, 0.5] as [number, number], vel: [0.2, -0.1] as [number, number], residual: 0.01 };

  it("pins the crosshair to the viewport centre whatever the camera does; lead and trail are relative to it", () => {
    const centre: [number, number] = [frame.aspect / 2, 0.5];
    for (const cameraOp of [affine(2, 0.1, -0.05), affine(1, 0.3, 0.2), affine(0.5, -0.2, 0.1)]) {
      const g = trackerGeometry({ ...frame, cameraOp }, readout, [
        [0.3, 0.5],
        [0.35, 0.5],
      ])!;
      expect(g.centre[0]).toBeCloseTo(centre[0], 12);
      expect(g.centre[1]).toBeCloseTo(centre[1], 12);
      const s = cameraOp.m00;
      // the lead: the estimate's predicted displacement, at the camera's scale, from the centre
      expect(g.lead[0]).toBeCloseTo(centre[0] + s * 0.2 * TRACKER_LEAD_SECONDS, 12);
      expect(g.lead[1]).toBeCloseTo(centre[1] - s * 0.1 * TRACKER_LEAD_SECONDS, 12);
      // the trail: past estimates' displacement from the current one, from the centre
      expect(g.trail).toHaveLength(2);
      expect(g.trail[0][0]).toBeCloseTo(centre[0] + s * (0.3 - 0.4), 12);
      expect(g.trail[0][1]).toBeCloseTo(centre[1], 12);
    }
  });

  it("keeps the crosshair a fixed size; only the readout carries the residual", () => {
    for (const residual of [1e-6, 0.01, 10]) {
      const g = trackerGeometry(frame, { ...readout, residual }, [])!;
      expect(g.arm).toBe(TRACKER_ARM);
      expect(g.residual).toBe(residual);
    }
  });

  it("draws the roll as a horizon through the crosshair, and the servo target only while servoing", () => {
    const roll = { angle: 0.3, target: -0.1, servo: 1 };
    const g = trackerGeometry({ ...frame, roll }, readout, [])!;
    const [a, b] = g.horizon;
    expect(a[0]).toBeCloseTo(g.centre[0] - TRACKER_HORIZON * Math.cos(0.3), 12);
    expect(a[1]).toBeCloseTo(g.centre[1] - TRACKER_HORIZON * Math.sin(0.3), 12);
    expect(b[0]).toBeCloseTo(g.centre[0] + TRACKER_HORIZON * Math.cos(0.3), 12);
    expect(g.targetMarks).not.toBeNull();
    expect(g.targetMarks![1][0]).toBeCloseTo(g.centre[0] + TRACKER_HORIZON * Math.cos(-0.1), 12);
    expect(g.targetMarks![1][1]).toBeCloseTo(g.centre[1] + TRACKER_HORIZON * Math.sin(-0.1), 12);
    const idle = trackerGeometry({ ...frame, roll: { ...roll, servo: TRACKER_SERVO_SHOW / 2 } }, readout, [])!;
    expect(idle.targetMarks).toBeNull();
  });

  it("stays on screen when the analysis loses lock (it is instrument HUD)", () => {
    expect(trackerGeometry({ ...frame, signalGain: 0 }, readout, [])).not.toBeNull();
    expect(trackerGeometry({ ...frame, inBoot: true }, readout, [])).not.toBeNull();
  });
});

describe("free-standing tracker scope (export)", () => {
  it("follows the measured centroid, grows its trail, and clears it on a landing re-seed", () => {
    const scene = new BloomScene(SCORE, 0);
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

describe("the roll servo is exposed on every frame", () => {
  const scene = new BloomScene(SCORE, 0);
  it("frame.roll.angle is the physical camera roll; the target is the servo's square-up goal", () => {
    for (let k = 0; k < 1440; k += 11) {
      const t = k / 1440;
      const f = scene.buildFrame(t, k, 16 / 9, 2, false);
      expect(f.roll.angle).toBeCloseTo(scene.cameraAlign(t), 9);
      expect(f.roll.servo).toBeGreaterThanOrEqual(0);
      expect(f.roll.servo).toBeLessThanOrEqual(1);
      expect(f.roll.target).toBeCloseTo(servoTarget(f.roll.angle, scene.alignTarget()), 9);
    }
  });
  it("servo is engaged mid-segment and released through every dive", () => {
    SEG_BEATS.forEach((len, s) => {
      const start = SEG_BOUNDS[s] * LOOP_BEATS;
      const mid = (start + len / 2) / LOOP_BEATS;
      expect(scene.buildFrame(mid, Math.round(mid * 1440), 16 / 9, 2, false).roll.servo).toBeGreaterThan(0.9);
      const dive = (start + SEG_HOLDS[s] * len + 0.5) / LOOP_BEATS;
      expect(scene.buildFrame(dive, Math.round(dive * 1440), 16 / 9, 2, false).roll.servo).toBe(0);
    });
  });
});
