/** The robot's own state, as the analysis sees it: Kalman estimate, uncertainty, lead and trail. */

import {
  CAMERA_Q_ACC,
  CAMERA_R_MEAS,
  TRACKER_ARM,
  TRACKER_HORIZON,
  TRACKER_LEAD_SECONDS,
  TRACKER_SERVO_SHOW,
  TRACKER_TRAIL_FRAMES,
} from "../config";
import { KalmanTracker2D } from "../core/bloom";
import { applyXfOp } from "../core/droste";
import type { RollState, SceneFrame, Vec2 } from "../core/types";

/** Kalman state in chamber space. */
export interface TrackerReadout {
  readonly pos: Vec2;
  readonly vel: Vec2;
  /** Observed tracking error (KalmanTracker2D.residual), chamber units. */
  readonly residual: number;
}

/** Screen-space (viewport-height units) geometry for one frame. */
export interface TrackerGeometry {
  readonly centre: Vec2;
  /** Crosshair half-length (fixed). */
  readonly arm: number;
  readonly lead: Vec2;
  readonly trail: readonly Vec2[];
  readonly residual: number;
  /** Dotted roll horizon through the crosshair, at the camera roll. */
  readonly horizon: readonly [Vec2, Vec2];
  /** Square-up target ends of the horizon, while the servo is engaged. */
  readonly targetMarks: readonly [Vec2, Vec2] | null;
  readonly roll: RollState;
}

/** Ring of the last TRACKER_TRAIL_FRAMES estimates (chamber space), oldest first. */
export class TrackerTrail {
  private buf: Vec2[] = [];
  push(p: Vec2): void {
    this.buf.push([p[0], p[1]]);
    if (this.buf.length > TRACKER_TRAIL_FRAMES) this.buf.shift();
  }
  clear(): void {
    this.buf = [];
  }
  get points(): readonly Vec2[] {
    return this.buf;
  }
}

export function trackerGeometry(
  frame: SceneFrame,
  r: TrackerReadout,
  trail: readonly Vec2[],
): TrackerGeometry | null {
  // The crosshair is the instrument's boresight: pinned to the viewport centre, never perturbed by the
  // camera (dive pan, judder, landing spring, wander). Lead and trail are the estimate's motion,
  // projected through the camera and drawn relative to it.
  const cam = frame.cameraOp;
  const centre: Vec2 = [frame.aspect / 2, 0.5];
  const at = applyXfOp(cam, r.pos[0], r.pos[1]);
  const proj = (p: Vec2): Vec2 => {
    const q = applyXfOp(cam, p[0], p[1]);
    return [centre[0] + q[0] - at[0], centre[1] + q[1] - at[1]];
  };
  const ends = (a: number): [Vec2, Vec2] => {
    const dx = TRACKER_HORIZON * Math.cos(a);
    const dy = TRACKER_HORIZON * Math.sin(a);
    return [
      [centre[0] - dx, centre[1] - dy],
      [centre[0] + dx, centre[1] + dy],
    ];
  };
  const roll = frame.roll;
  return {
    centre,
    arm: TRACKER_ARM,
    horizon: ends(roll.angle),
    targetMarks: roll.servo >= TRACKER_SERVO_SHOW ? ends(roll.target) : null,
    roll,
    lead: proj([r.pos[0] + r.vel[0] * TRACKER_LEAD_SECONDS, r.pos[1] + r.vel[1] * TRACKER_LEAD_SECONDS]),
    trail: trail.map(proj),
    residual: r.residual,
  };
}

/**
 * A free-standing tracker and trail, for export: there the camera runs on the offline track, so the
 * overlay keeps its own filter on the measured centroid (same tuning as the live camera).
 */
export class TrackerScope {
  private kf: KalmanTracker2D | null = null;
  private readonly trail = new TrackerTrail();

  step(frame: SceneFrame, centroid: Vec2 | undefined, dt: number): TrackerGeometry | null {
    if (frame.kalmanReset) {
      this.kf?.moveTo(frame.kalmanReset[0], frame.kalmanReset[1]);
      this.trail.clear();
    }
    if (!centroid) {
      this.kf?.predict(dt);
      return null;
    }
    if (!this.kf) this.kf = new KalmanTracker2D(centroid[0], centroid[1], CAMERA_Q_ACC, CAMERA_R_MEAS);
    else this.kf.update(centroid[0], centroid[1], dt);
    this.trail.push(this.kf.position);
    return trackerGeometry(
      frame,
      { pos: this.kf.position, vel: this.kf.velocity, residual: this.kf.residual },
      this.trail.points,
    );
  }
}
