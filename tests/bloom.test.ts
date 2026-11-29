import { describe, expect, it } from "vitest";
import {
  servoTarget,
  wrapPi,
  BloomScene,
  Garden,
  acquireMask,
  KalmanTracker2D,
  bootGain,
  climaxGain,
  diveCurve,
  kickImpulse,
  kickPump,
  landingBounce,
  precursorEnv,
  shockGain,
  sproutVisibility,
} from "../src/core/bloom";
import { ROUTE, applyXfOp } from "../src/core/droste";
import { Layout } from "../src/core/layout";
import type { XfOp } from "../src/core/types";
import { SYZYGIES, ZONES, current } from "../src/core/model";
import { computeReticle, overlayLocked, resolveReticles } from "../src/overlay/glitch";
import { isHud } from "../src/overlay/overlayRenderer";
import {
  ACQUIRE_BEATS,
  CRISIS_HANDOVER_FRAC,
  ACTIVE_FOLLOW_LEVEL,
  BOOT_SECONDS,
  CAMERA_Q_ACC,
  CAMERA_R_MEAS,
  CAMERA_WANDER,
  CHAMBER_OVERSCAN,
  DIVE_IMPACT_VEL,
  EXPAND_BEATS,
  EXPAND_FROM,
  FPS,
  KICK_PUMP_BARS,
  ACQUIRE_FORM_LAG_BEATS,
  CRISIS_HANDOVER_BEATS,
  LOOP_BEATS,
  LOOP_SECONDS,
  ROLL_SERVO_FRAC,
  SEG_BOUNDS,
  SEG_HOLDS,
  SHOCK_SECONDS,
  LOOP_FRAMES,
  SEG_BEATS,
  envOf,
} from "../src/config";

describe("bloom garden and scene", () => {
  const lay = new Layout(16 / 9);
  const garden = new Garden(lay, 3);

  it("sprouts are periodic over the loop", () => {
    for (const t of [0.0, 0.13, 0.5, 0.91]) {
      const a = garden.sprouts(t);
      const b = garden.sprouts(t + 1.0);
      expect(a).toHaveLength(b.length);
      for (let i = 0; i < a.length; i++) {
        expect(a[i].zone).toBe(b[i].zone);
        expect(a[i].centre[0]).toBeCloseTo(b[i].centre[0], 5);
        expect(a[i].centre[1]).toBeCloseTo(b[i].centre[1], 5);
        expect(a[i].radius).toBeCloseTo(b[i].radius, 5);
      }
    }
  });

  it("starts a sprout at its zone with zero radius", () => {
    const sp = garden.sprout(4, 1, 2, 0.0);
    expect(sp.centre[0]).toBeCloseTo(lay.pos[4][0], 6);
    expect(sp.centre[1]).toBeCloseTo(lay.pos[4][1], 6);
    expect(sp.radius).toBe(0);
  });

  it("grows then fades every sprout and sprouts abundantly across all zones", () => {
    const life = Array.from({ length: 40 }, (_, i) =>
      garden.sprout(7, 0, 0, (i / 39) * 0.99),
    );
    expect(life[10].radius).toBeGreaterThan(life[1].radius);
    expect(life[life.length - 1].alpha).toBeLessThan(0.2);
    expect(Math.max(...life.map((s) => s.alpha))).toBeCloseTo(1.0, 1);

    const live = garden.sprouts(0.37);
    expect(new Set(live.map((s) => s.zone))).toEqual(new Set(ZONES));
    expect(live.length).toBeGreaterThanOrEqual(25);
  });

  it("keeps the stage upright during holds and applies transient plunge torque only during dives", () => {
    const scene = new BloomScene(1);
    // Exact loop closure: the roll at t = 0 and t = 1 match (it carries the square-up across the seam)
    expect(Math.abs(wrapPi(scene.cameraAngle(0.0) - scene.cameraAngle(1.0)))).toBeLessThan(1e-4);
    // Slow continuous twist & zoom drift even during resting hold (on top of the square-up roll)
    const holdAngles = [0.04, 0.08, 0.14, 0.22].map((t) => scene.cameraAngle(t) - scene.cameraAlign(t));
    expect(Math.max(...holdAngles.map(Math.abs))).toBeGreaterThan(0.02);
    expect(Math.max(...holdAngles.map(Math.abs))).toBeLessThan(0.14);
    // Transient torque twists into the dive and rebounds slightly through 0 (orientation correction) before landing
    let maxPos = 0;
    let maxNeg = 0;
    const act1Span = SEG_BOUNDS[1] - SEG_BOUNDS[0];
    for (let i = 1; i < 200; i++) {
      const a = scene.cameraAngle(SEG_BOUNDS[0] + (i / 200) * act1Span);
      if (a > maxPos) maxPos = a;
      if (a < maxNeg) maxNeg = a;
    }
    expect(maxPos).toBeGreaterThan(0.08);
    expect(maxNeg).toBeLessThan(-0.01); // damped orientation-correction rebound on catch

    // Camera moves independently of chamber-space swarm geometry:
    // 1. Chamber geometry (wholes[0].ops) has ZERO frame-to-frame judder (no ±1-cell churn!)
    // 2. frame.cameraOp carries the live microscopic judder & exact inverse frame.cameraInv
    // 3. frame.wormhole provides radial + angular advection during the 8-beat swoop
    const holdF0 = scene.buildFrame(0.04, 108, 16 / 9, 1, false);
    const holdF1 = scene.buildFrame(0.04, 109, 16 / 9, 1, false);
    expect(holdF0.cameraOp).toEqual(holdF1.cameraOp);
    expect(holdF0.wormhole?.kind).not.toBe("dive"); // holds only ever carry (post-landing unfurl)

    const tPlunge = (SEG_HOLDS[0] + 0.35 * (1 - SEG_HOLDS[0])) * act1Span;
    const plungeF0 = scene.buildFrame(tPlunge, 500, 16 / 9, 1, false);
    const plungeF1 = scene.buildFrame(tPlunge, 501, 16 / 9, 1, false);
    expect(plungeF0.wholes[0].ops).toEqual(plungeF1.wholes[0].ops);
    const delta = Math.hypot(
      plungeF0.cameraOp.tx - plungeF1.cameraOp.tx,
      plungeF0.cameraOp.ty - plungeF1.cameraOp.ty,
    );
    expect(delta).toBeGreaterThan(0.001);
    expect(plungeF0.wormhole).not.toBeNull();
    // Inward suction during dive concentrates particles well inside the frame so they relax outward on landing
    expect(plungeF0.wormhole!.zoomRatio).toBeLessThan(0.98);
    expect(plungeF0.wormhole!.zoomRatio).toBeGreaterThan(0.75);

    // cameraInv is the exact inverse of cameraOp
    const c = plungeF0.cameraOp;
    const ci = plungeF0.cameraInv;
    const px = 1.1;
    const py = 0.37;
    const sx = c.m00 * px + c.m01 * py + c.tx;
    const sy = c.m10 * px + c.m11 * py + c.ty;
    expect(ci.m00 * sx + ci.m01 * sy + ci.tx).toBeCloseTo(px, 6);
    expect(ci.m10 * sx + ci.m11 * sy + ci.ty).toBeCloseTo(py, 6);
  });

  it("follows the 32-beat (8-bar) macro cycle: elastic settle -> whole-section crisis & Kalman tracking -> Bar 8 lock & 1-beat dive", () => {
    const scene = new BloomScene(0);
    const totalFrames = LOOP_SECONDS * 30;
    expect(precursorEnv(0.0, SEG_HOLDS[1], 0.0, 32)).toBe(0);
    expect(precursorEnv(SEG_HOLDS[1], SEG_HOLDS[1], 0.0, 32)).toBeCloseTo(1.0, 5);
    expect(precursorEnv(1.0, SEG_HOLDS[1], 1.0, 32)).toBe(0);

    // Damped physical spring catch: u(0)=0, exact unit initial slope u'(0)=1 (for C1 velocity match),
    // a single firm kick that rings out inside the 0.75-beat black quench, exact 0 by beat 2.6
    expect(landingBounce(0)).toBe(0);
    const slope0 = (landingBounce(1e-4) - landingBounce(0)) / 1e-4;
    expect(slope0).toBeCloseTo(1.0, 2);
    const peak1 = Math.max(...Array.from({ length: 40 }, (_, i) => landingBounce(i * 0.015)));
    expect(peak1).toBeGreaterThan(0.03);
    const afterQuench = Math.max(...Array.from({ length: 120 }, (_, i) => Math.abs(landingBounce(0.75 + i * 0.015))));
    expect(afterQuench).toBeLessThan(0.05 * peak1);
    expect(landingBounce(2.6)).toBe(0);

    // KalmanTracker2D: heavy inertial 2nd-order tracking + predict() coasting between async GPU packets
    const kf = new KalmanTracker2D(0.5, 0.5);
    const step1 = kf.update(1.0, 0.5, 1 / 30);
    expect(step1[0]).toBeGreaterThan(0.5);
    expect(step1[0]).toBeLessThan(0.55);
    const coast = kf.predict(1 / 30);
    expect(coast[0]).toBeGreaterThanOrEqual(step1[0]);
    let cur: [number, number] = coast;
    for (let i = 0; i < 180; i++) cur = kf.update(1.0, 0.5, 1 / 30);
    expect(cur[0]).toBeGreaterThan(0.95);
    expect(cur[1]).toBeCloseTo(0.5, 4);

    // Climax gain curve: sharp Bar 8 & dive overdrive (< 2.0) -> (optional white frame) -> eases from the
    // overdrive straight back down to normal by Beat 3: no dip at all across the landing
    expect(climaxGain(10.0, 10.0, 0.0)).toBe(1.0);
    expect(climaxGain(0.0, 31.0, 0.0)).toBeCloseTo(climaxGain(0.0, 31.0, 1e-6), 2);
    expect(climaxGain(0.0, 31.99, 0.99)).toBeGreaterThan(1.9);
    expect(climaxGain(0.0, 31.99, 0.99)).toBeLessThan(2.0);
    // Landing white flash is optional and off by default; without it the landing continues the overdrive
    expect(climaxGain(31.0, 0.0, 0.0)).toBeCloseTo(climaxGain(0.0, 31.999, 0.9999), 2);
    expect(climaxGain(31.0, 0.0, 0.0, true, 0, false, true)).toBeGreaterThanOrEqual(3.0);
    // Eases monotonically back down to normal through Beats 1-2, never below it
    let prevLand = Infinity;
    for (let lb = 0.0; lb < 2.0; lb += 0.05) {
      const gl = climaxGain(31.0 - lb, lb, 0.0);
      expect(gl).toBeGreaterThanOrEqual(1.0);
      expect(gl).toBeLessThan(2.0); // stays under the white rail
      expect(gl).toBeLessThanOrEqual(prevLand);
      prevLand = gl;
    }
    expect(climaxGain(30.0 - 1e-9, 2.0, 0.0)).toBe(1.0);
    // With stutter=true (gainFlicker), runs the AGC hunting stabilization ramp
    const stutterSamples = Array.from({ length: 40 }, (_, i) =>
      climaxGain(30.8 - i * 0.05, 0.1 + i * 0.05, 0.0, true, 0, true),
    );
    expect(stutterSamples.some((v, i) => i > 0 && v < stutterSamples[i - 1] - 0.05)).toBe(true);

    // Inspect Dive 1 (the second world, target = zone 5): pure 32-beat (8-bar) macro cycle
    const baseBeat = SEG_BEATS[0];

    // Bar 1 (beats 0..2): 1 perfect white frame on Beat 1 -> black quench -> gain stabilization ramp -> full 1.0 on Beat 3
    const fLand0 = scene.buildFrame(baseBeat / LOOP_BEATS, Math.round((baseBeat / LOOP_BEATS) * totalFrames), 16 / 9, 1, false);
    expect(fLand0.signalGain).toBeGreaterThanOrEqual(1.0); // no dip across the landing
    const fLand0Flash = new BloomScene(0, false, true).buildFrame(baseBeat / LOOP_BEATS, Math.round((baseBeat / LOOP_BEATS) * totalFrames), 16 / 9, 1, false);
    expect(fLand0Flash.signalGain).toBeGreaterThanOrEqual(3.0); // opt-in: 1 perfect white frame on Beat 1
    const fLandQuench = scene.buildFrame((baseBeat + 0.25) / LOOP_BEATS, Math.round(((baseBeat + 0.25) / LOOP_BEATS) * totalFrames), 16 / 9, 1, false);
    expect(fLandQuench.signalGain).toBeGreaterThan(0); // picture already returning after one frame
    let prevStabilizeGain = Infinity;
    for (const beatOff of [1.0, 1.6]) {
      const t = (baseBeat + beatOff) / LOOP_BEATS;
      const k = Math.round(t * totalFrames);
      const f = scene.buildFrame(t, k, 16 / 9, 1, false);
      const fNextFrameSameT = scene.buildFrame(t, k + 1, 16 / 9, 1, false);
      expect(f.wholes[0].flareEnv).toBe(0);
      expect(f.turbulence).toBe(0);
      expect(f.cameraOp).toEqual(fNextFrameSameT.cameraOp); // zero judder in rest
      // Overdrive eases back down towards normal (no dip below it)
      expect(f.signalGain).toBeLessThan(prevStabilizeGain);
      expect(f.signalGain).toBeGreaterThan(1.0);
      prevStabilizeGain = f.signalGain;
      expect(f.zoneAnchors.find((a) => a.zone === 5)?.lockLevel ?? 0).toBe(0);
    }
    // Once the diagram has unfurled: balanced whole-system sprouting before the crisis drains it
    {
      const t = (baseBeat + EXPAND_BEATS + 0.5) / LOOP_BEATS;
      const f = scene.buildFrame(t, Math.round(t * totalFrames), 16 / 9, 1, false);
      expect(f.sprouts.length).toBeGreaterThan(80);
      const activeZones = new Set(f.sprouts.filter((s) => s.detail).map((s) => s.zone));
      expect(activeZones.size).toBeGreaterThanOrEqual(8);
    }
    const fStabilized = scene.buildFrame((baseBeat + 8.1) / LOOP_BEATS, Math.round(((baseBeat + 8.1) / LOOP_BEATS) * totalFrames), 16 / 9, 1, false);
    expect(fStabilized.signalGain).toBe(1.0);

    // Slow zoom + twist breathe even during calm rest, while cameraOp scale stays ~1.0 so particles
    // NEVER grow larger as we zoom in (zoom lives in chamber-space geometry), and all 4 viewport
    // corners stay strictly inside the overscanned chamber grid across rest, bounce, and crisis.
    const restRadii: number[] = [];
    const restAngles: number[] = [];
    for (const beatOff of [0.3, 1.0, 2.5, 6.0, 12.0, 18.0, 24.0, 30.5]) {
      const tCalm = (4 + beatOff * 0.45) / LOOP_BEATS;
      const fc = scene.buildFrame(tCalm, Math.round(tCalm * totalFrames), 16 / 9, 1, false);
      restRadii.push(fc.zoneAnchors[0].r);
      restAngles.push(Math.atan2(fc.cameraOp.m10, fc.cameraOp.m00));
      // Constant particle size at rest: post-swarm cameraOp scale is strictly 1.0 (zero particle magnification)
      expect(Math.hypot(fc.cameraOp.m00, fc.cameraOp.m10)).toBeCloseTo(1.0, 5);

      const t = (baseBeat + beatOff) / LOOP_BEATS;
      const f = scene.buildFrame(t, Math.round(t * totalFrames), 16 / 9, 1, false);
      const aspect = 16 / 9;
      const ci = f.cameraInv;
      for (const [sx, sy] of [
        [0, 0],
        [aspect, 0],
        [0, 1],
        [aspect, 1],
      ]) {
        const chX = ci.m00 * sx + ci.m01 * sy + ci.tx;
        const chY = ci.m10 * sx + ci.m11 * sy + ci.ty;
        const gxNorm = (chX / aspect - 0.5) / CHAMBER_OVERSCAN + 0.5;
        const gyNorm = (chY - 0.5) / CHAMBER_OVERSCAN + 0.5;
        expect(gxNorm).toBeGreaterThanOrEqual(0);
        expect(gxNorm).toBeLessThanOrEqual(1);
        expect(gyNorm).toBeGreaterThanOrEqual(0);
        expect(gyNorm).toBeLessThanOrEqual(1);
      }
    }
    expect(Math.max(...restRadii) / Math.min(...restRadii) - 1).toBeGreaterThan(0.02);
    expect(Math.max(...restAngles) - Math.min(...restAngles)).toBeGreaterThan(0.02);

    // Whole-section crisis buildup + early peripheral tracking loss/suction: already active in Bar 3 (beat 11)
    const tEarly = (baseBeat + 11.0) / LOOP_BEATS;
    const fEarly = scene.buildFrame(tEarly, Math.round(tEarly * totalFrames), 16 / 9, 1, false);
    expect(fEarly.wholes[0].flareEnv).toBeGreaterThan(0.05);
    expect(fEarly.wholes[0].flareEnv).toBeLessThan(0.45);
    expect(fEarly.targetPull).not.toBeNull();
    expect(fEarly.targetPull!.strength / fEarly.regime.pull).toBeGreaterThan(0.08); // base peel, as below
    expect(fEarly.zoneAnchors.find((a) => a.zone === 5)?.lockLevel ?? 0).toBe(0);

    const tCrisis = (baseBeat + 23.0) / LOOP_BEATS;
    const fCrisis = scene.buildFrame(tCrisis, Math.round(tCrisis * totalFrames), 16 / 9, 1, false);
    expect(fCrisis.wholes[0].flareEnv).toBeGreaterThan(0.4);
    // After the mid-segment handover the crisis runs on the new target (5)
    expect(current(SYZYGIES[fCrisis.wholes[0].flareCurrentIdx])).toBe(5);
    expect(fCrisis.wholes[0].zoneLums[5]).toBeGreaterThan(1.1);
    expect(fCrisis.turbulence).toBeGreaterThan(0.2);
    // By Bar 6, peripheral tracking loss + suction is already clearly underway (> 0.35)
    expect(fCrisis.targetPull).not.toBeNull();
    // (base peel envelope: outside the Bar 8 coil the regime scales it by exactly regime.pull)
    const basePeel = fCrisis.targetPull!.strength / fCrisis.regime.pull;
    expect(basePeel).toBeGreaterThan(0.35);
    expect(basePeel).toBeLessThan(0.75);
    expect(fCrisis.zoneAnchors.find((a) => a.zone === 5)?.lockLevel ?? 0).toBe(0);

    // Pure 1:1 Kalman tracking centers the active crisis node right near screen center before launch (no fake partial pan)
    const tRest = (baseBeat + EXPAND_BEATS + 1.0) / LOOP_BEATS; // resting, after the unfurl
    const fBar1 = scene.buildFrame(tRest, Math.round(tRest * totalFrames), 16 / 9, 1, false);
    const fPreLaunch = scene.buildFrame((baseBeat + 30.6) / LOOP_BEATS, Math.round(((baseBeat + 30.6) / LOOP_BEATS) * totalFrames), 16 / 9, 1, false);
    const zRest = fBar1.zoneAnchors.find((a) => a.zone === 5)!;
    const zPeak = fPreLaunch.zoneAnchors.find((a) => a.zone === 5)!;
    const distRest = Math.hypot(zRest.x - (16 / 9) * 0.5, zRest.y - 0.5);
    const distPeak = Math.hypot(zPeak.x - (16 / 9) * 0.5, zPeak.y - 0.5);
    // Accounts for the Bar 8 zoom-in onto the filling capsule (chamber residual < 0.05)
    expect(distPeak).toBeLessThan(distRest * 0.3);

    // Bar 8 Beats 1-3 (beats 28.5..31): default gainFlicker=false climbs monotonically into overdrive (no dips);
    // when toggled on, the kick-locked pump lifts on kick beats and dips between kicks (sampled near LFO peak)
    const calmFeverGains: number[] = [];
    for (let i = 0; i < 40; i++) {
      const t = (baseBeat + 28.5 + (i / 40) * 2.4) / LOOP_BEATS;
      calmFeverGains.push(scene.buildFrame(t, Math.round(t * totalFrames), 16 / 9, 0, false).signalGain);
    }
    expect(scene.gainFlicker).toBe(false);
    expect(calmFeverGains[calmFeverGains.length - 1]).toBeGreaterThan(1.65);
    for (let i = 1; i < calmFeverGains.length; i++) {
      expect(calmFeverGains[i]).toBeGreaterThanOrEqual(calmFeverGains[i - 1] - 1e-9);
    }

    const flickerScene = new BloomScene(0, true);
    const feverRatios: number[] = [];
    for (let i = 0; i < 40; i++) {
      const t = (baseBeat + 28.5 + (i / 40) * 2.4) / LOOP_BEATS;
      const gFlk = flickerScene.buildFrame(t, Math.round(t * totalFrames), 16 / 9, 0, false).signalGain;
      feverRatios.push(gFlk / calmFeverGains[i]);
    }
    expect(Math.max(...feverRatios)).toBeGreaterThan(1.0);
    expect(Math.min(...feverRatios)).toBeLessThan(1.0);

    const tPreLockA = (baseBeat + 30.1) / LOOP_BEATS;
    const tPreLockB = (baseBeat + 30.55) / LOOP_BEATS;
    const tLock = (baseBeat + 30.95) / LOOP_BEATS;
    const fPreLockA = scene.buildFrame(tPreLockA, Math.round(tPreLockA * totalFrames), 16 / 9, 1, false);
    const fPreLockB = scene.buildFrame(tPreLockB, Math.round(tPreLockB * totalFrames), 16 / 9, 1, false);
    const fLock = scene.buildFrame(tLock, Math.round(tLock * totalFrames), 16 / 9, 1, false);
    // Zero plateau before launch: crisis intensity & turbulence keep accelerating right up to dive launch
    expect(fPreLockB.wholes[0].flareEnv).toBeGreaterThan(fPreLockA.wholes[0].flareEnv);
    expect(fLock.wholes[0].flareEnv).toBeGreaterThan(fPreLockB.wholes[0].flareEnv);
    expect(fLock.wholes[0].flareEnv).toBeGreaterThan(0.95);
    expect(fLock.turbulence).toBeGreaterThan(1.2);
    expect(fLock.zoneAnchors.find((a) => a.zone === 5)?.lockLevel).toBeGreaterThan(0.85);
    expect(fLock.zoneAnchors.find((a) => a.zone === 0)?.lockLevel ?? 0).toBe(0);

    // Bar 8 Beat 4 (beats 31..32): final inward pinch -> radial pass-through singularity warp
    // pushing gain right up to rail (< 2.0), then Beat 1 fires 1 perfect white frame (3.0) -> quench (0.0).
    const tEarlyDive = (baseBeat + 31.2) / LOOP_BEATS;
    const fEarlyDive = scene.buildFrame(tEarlyDive, Math.round(tEarlyDive * totalFrames), 16 / 9, 1, false);
    expect(fEarlyDive.wormhole).not.toBeNull();
    expect(fEarlyDive.wormhole!.zoomRatio).toBeLessThan(1.0); // compresses...
    expect(fEarlyDive.wormhole!.zoomRatio).toBeGreaterThan(0.85); // ...but never to a point
    const tMidDive = (baseBeat + 31.8) / LOOP_BEATS;
    const fMidDive = scene.buildFrame(tMidDive, Math.round(tMidDive * totalFrames), 16 / 9, 1, false);
    expect(fMidDive.wormhole).not.toBeNull();
    expect(fMidDive.wormhole!.zoomRatio).toBeGreaterThan(1.08);
    expect(fMidDive.turbulence).toBeGreaterThan(1.3);
    expect(fMidDive.signalGain).toBeGreaterThan(1.75);
    expect(fMidDive.signalGain).toBeLessThan(2.0);
    const tNextBeat1 = (baseBeat + 32.01) / LOOP_BEATS;
    const fNextBeat1 = scene.buildFrame(tNextBeat1, Math.round(tNextBeat1 * totalFrames), 16 / 9, 1, false);
    expect(fNextBeat1.turbulence).toBe(0);
    expect(fNextBeat1.wholes[0].flareEnv).toBe(0);
    expect(fNextBeat1.signalGain).toBeGreaterThanOrEqual(1.0); // no dip across the landing
    const tNextQuench = (baseBeat + 32.25) / LOOP_BEATS;
    const fNextQuench = scene.buildFrame(tNextQuench, Math.round(tNextQuench * totalFrames), 16 / 9, 1, false);
    expect(fNextQuench.signalGain).toBeGreaterThan(0); // black for the landing frame only
  });

  it("keeps resting miniature sprouts invisible", () => {
    expect(sproutVisibility(0.13)).toBe(0);
    expect(sproutVisibility(1.0)).toBe(1);
  });

  it("drives timeloop construction from portal crossings ([?] before first dive, closes on return)", () => {
    const scene = new BloomScene(1);
    scene.insightStages = [2, 2, 2]; // lore & topology throughout (staging: insight.test.ts)
    const getHud = (t: number, k: number, loopCount = 0, coldBoot = false) =>
      scene
        .buildFrame(t, k, 16 / 9, loopCount, coldBoot)
        .texts.find((op) => op.anchor === "right" && op.y > 0.9);

    // During initial cold boot (< 2.5s): bottom-right is blank before [?] appears.
    expect(getHud(1.0 / LOOP_SECONDS, 30, 0, true)).toBeUndefined();
    // Before the first dive crosses zone 7's rim (past ~2.5s): shows "[?]".
    expect(getHud(4.5 / LOOP_SECONDS, 135, 0, true)?.text).toBe("[?]");
    expect(getHud(8.0 / LOOP_SECONDS, 240, 0, false)?.text).toBe("[?]");
    expect(scene.buildFrame(8.0 / LOOP_SECONDS, 240, 16 / 9, 0, false).timeloopText).toBe("[?]");

    // After crossing 7's portal (holding at start of dive 1): "[7]" is committed.
    const act2Hold = SEG_BOUNDS[1] + 0.01;
    const act3Hold = SEG_BOUNDS[2] + 0.01;
    const hAfter7 = getHud(act2Hold, Math.round(act2Hold * LOOP_FRAMES), 0);
    expect(hAfter7?.text).toBe("[7]");
    // After crossing 5's portal: "7 > [5]".
    expect(getHud(act3Hold, Math.round(act3Hold * LOOP_FRAMES), 0)?.text).toBe("7 > [5]");
    // After crossing 1's portal (start of loop 1): "7 > 5 > [1]".
    expect(getHud(0.01, 14, 1)?.text).toBe("7 > 5 > [1]");
    // After crossing 7's portal a SECOND time (loop 1 dive 1): loop closes -> "7 > 5 > 1 > [7]".
    expect(getHud(act2Hold, Math.round(act2Hold * LOOP_FRAMES), 1)?.text).toBe("7 > 5 > 1 > [7]");
    // Steady-state loop (loopCount >= 2) is strictly periodic across t = 0 and t = 1 - eps.
    expect(getHud(0.0, 0, 2)?.text).toBe("1 > 7 > 5 > [1]");
    expect(getHud(0.999, 1439, 2)?.text).toBe("1 > 7 > 5 > [1]");

    const frameHold = scene.buildFrame(0.03, 81, 16 / 9, 0, false);
    const joined = frameHold.texts.map((op) => op.text).join(" ");
    for (const forbidden of ["LABYRINTH", "SPROUTS", "=9", "PHASE", "DESCENT"]) {
      expect(joined).not.toContain(forbidden);
    }
    expect(new Set(frameHold.zoneAnchors.map((a) => a.zone))).toEqual(new Set(ZONES));

    // Across portal crossings: ONLY the final/current segment varies (prefix is locked in by the journey).
    // Test both growing trail (loop 0 dive 1: prefix "7 > ") and full 4-step window (loop 1 dive 1: prefix "5 > 1 > 7 > ").
    for (const [loopIdx, expectedPrefix, expectedFinal] of [
      [0, "7 > ", "7 > [5]"],
      [1, "5 > 1 > 7 > ", "5 > 1 > 7 > [5]"],
    ] as const) {
      let stateChanges = 0;
      const seenTails = new Set<string>();
      const totalFrames = LOOP_SECONDS * 30;
      const segSpan = SEG_BOUNDS[2] - SEG_BOUNDS[1];
      const kStart = Math.round((SEG_BOUNDS[1] + (SEG_HOLDS[1] - 0.02) * segSpan) * totalFrames);
      const kEnd = Math.round((SEG_BOUNDS[2] - 0.001) * totalFrames);
      for (let k = kStart; k < kEnd; k += 1) {
        const h = getHud(k / totalFrames, k, loopIdx);
        expect(h).toBeDefined();
        expect(h!.x).toBeCloseTo(hAfter7!.x, 6);
        expect(h!.y).toBeCloseTo(hAfter7!.y, 6);
        expect(h!.text).not.toContain("::");
        expect(h!.text).not.toContain(">>");
        // Once past portal entry (prefix present), the locked prefix NEVER changes or shifts width
        if (h!.text.startsWith(expectedPrefix)) {
          const tail = h!.text.slice(expectedPrefix.length);
          expect(tail).toMatch(/^\[[54_]\]$/);
          seenTails.add(tail);
          if (h!.text !== expectedFinal) stateChanges++;
        } else {
          // Before portal entry (g < 0.45): strictly the prior locked state, never flickering after entry
          expect(seenTails.size).toBe(0);
        }
      }
      expect(stateChanges).toBeGreaterThan(0);
      expect(seenTails.has("[5]")).toBe(true);
    }

    // Labels live in screen plane: gate cumulation sizes stay identical resting vs mid-dive.
    const frameDive = scene.buildFrame(0.28, 756, 16 / 9, 0, false);
    const sizes = new Set<number>();
    for (const f of [frameHold, frameDive]) {
      for (const op of f.texts) {
        if (["Gt-10", "Gt-15", "Gt-21", "Gt-28", "Gt-36", "Gt-45"].includes(op.text)) {
          sizes.add(op.size);
        }
      }
    }
    expect(sizes.size).toBe(1);
    expect(frameHold.texts.some((op) => op.text === "7")).toBe(false);
  });

  it("accelerates across segments with crisp 10-beat swoops", () => {
    expect(SEG_BOUNDS[0]).toBe(0);
    expect(SEG_BOUNDS[SEG_BOUNDS.length - 1]).toBe(1);
    // Monotonically non-increasing segment durations (accelerating pace across the loop)
    for (let i = 1; i < SEG_HOLDS.length; i++) {
      const prevDur = SEG_BOUNDS[i] - SEG_BOUNDS[i - 1];
      const curDur = SEG_BOUNDS[i + 1] - SEG_BOUNDS[i];
      expect(prevDur).toBeGreaterThanOrEqual(curDur - 1e-9);
    }

    // Plunge profile: accelerates all the way down (no decelerating crawl into the landing)
    // and arrives at g=1 with a steep DIVE_IMPACT_VEL that the stiff spring catch absorbs.
    expect(diveCurve(0.0, 0.2)).toBe(0);
    expect(diveCurve(0.2, 0.2)).toBe(0);
    expect(diveCurve(0.6, 0.2)).toBeLessThan(0.4); // back-loaded: under 40% depth at mid-dive
    expect(diveCurve(1.0, 0.2)).toBe(1);
    const impactSlope = (diveCurve(1.0, 0.0) - diveCurve(1.0 - 1e-4, 0.0)) / 1e-4;
    expect(impactSlope).toBeCloseTo(DIVE_IMPACT_VEL, 2);
    expect(DIVE_IMPACT_VEL).toBeGreaterThan(1.5);
    let prev = 0;
    let prevSlope = -Infinity;
    for (let i = 1; i <= 100; i++) {
      const g = diveCurve(i / 100, 0.0);
      const slope = (g - prev) * 100;
      expect(g).toBeGreaterThanOrEqual(prev - 1e-12);
      expect(slope).toBeGreaterThanOrEqual(prevSlope - 1e-9); // never decelerates
      prevSlope = slope;
      prev = g;
    }
  });

  it("ramps cold boot over BOOT_SECONDS (with optional frame-0 flash), and adds AGC stutters when gainFlicker is enabled", () => {
    // Default (gainFlicker = false, whiteFlash = false): smooth monotonic ramp 0 -> 1 over BOOT_SECONDS
    const cleanScene = new BloomScene(0);
    expect(cleanScene.gainFlicker).toBe(false);
    expect(cleanScene.whiteFlash).toBe(false);
    expect(cleanScene.buildFrame(0.0, 0, 16 / 9, 0, true).signalGain).toBe(0);
    // Opt-in (whiteFlash = true): crisp 1-frame startup rail flash on Beat 1 / frame 0
    const flashScene = new BloomScene(0, false, true);
    expect(flashScene.buildFrame(0.0, 0, 16 / 9, 0, true).signalGain).toBeGreaterThan(2.5);
    expect(flashScene.buildFrame((1 / 30) / LOOP_SECONDS, 1, 16 / 9, 0, true).signalGain).toBeLessThan(1.0);
    const barFrames = Math.round(BOOT_SECONDS * 30);
    const cleanRampGains = Array.from({ length: barFrames + 1 }, (_, k) =>
      cleanScene.buildFrame(k / LOOP_FRAMES, k, 16 / 9, 0, true).signalGain,
    );
    expect(cleanRampGains[0]).toBe(0);
    expect(cleanRampGains[barFrames]).toBe(1.0);
    expect(Math.max(...cleanRampGains)).toBeLessThanOrEqual(1.0);
    for (let i = 1; i < cleanRampGains.length; i++) {
      expect(cleanRampGains[i]).toBeGreaterThanOrEqual(cleanRampGains[i - 1] - 1e-9);
    }

    const scene = new BloomScene(0, true);
    scene.insightStages = [2, 2, 2]; // topology & lore gating by boot (staging: insight.test.ts)
    // Pure black display at frame 0 during cold boot (signalGain=0, bootReveal=0, no overlay),
    // while underlying scene priority stays alive so pre-settled particles stay structured.
    expect(bootGain(0, 0)).toBe(0);
    const f0 = scene.buildFrame(0, 0, 16 / 9, 0, true);
    expect(f0.signalGain).toBe(0);
    expect(f0.bootReveal).toBe(0);
    expect(f0.flicker).toBeGreaterThan(0.9);
    // nothing visible: only the HUD, and beat 1 in Tic Xenotation is the empty product
    expect(f0.texts.every(isHud)).toBe(true);
    expect(f0.texts.filter((op) => op.text !== "")).toHaveLength(0);

    // Mid-bar (~0.5 * BOOT_SECONDS): particles are progressively phasing in (0 < bootReveal < 1)
    const fMid = scene.buildFrame((BOOT_SECONDS * 0.5) / LOOP_SECONDS, Math.round(barFrames / 2), 16 / 9, 0, true);
    expect(fMid.bootReveal).toBeGreaterThan(0.1);
    expect(fMid.bootReveal).toBeLessThan(0.9);

    // Frame 0 flash: only fires when whiteFlash is enabled
    expect(bootGain(0, 0, true, true)).toBeGreaterThanOrEqual(3.0);
    expect(bootGain(0, 0, true, false)).toBe(0);

    // Across Bar 1 with gainFlicker on: rising signal with stutter dips
    const midGains = Array.from({ length: barFrames }, (_, i) => bootGain(i / 30, 0));
    expect(Math.max(...midGains)).toBeGreaterThan(0.6);
    expect(midGains.some((g, i) => i > 0 && g < midGains[i - 1] - 0.05)).toBe(true);

    // At end of cold boot (BOOT_SECONDS): locked at full strength on the pure canonical numogram (sprouts held back for recognition)
    expect(bootGain(BOOT_SECONDS, 0)).toBe(1);
    const fBarEnd = scene.buildFrame(BOOT_SECONDS / LOOP_SECONDS, barFrames, 16 / 9, 0, true);
    expect(fBarEnd.inBoot).toBe(false);
    expect(fBarEnd.bootReveal).toBe(1);
    const recogSec = BOOT_SECONDS + 0.4;
    const fRecog = scene.buildFrame(recogSec / LOOP_SECONDS, Math.round(recogSec * 30), 16 / 9, 0, true);
    expect(fRecog.flicker).toBeGreaterThan(0.95);
    expect(fRecog.bootReveal).toBe(1);
    expect(fRecog.texts.length).toBeGreaterThan(0);
    expect(fRecog.sprouts).toHaveLength(0);
    expect(fRecog.graphEdges.filter((e) => e.kind === "syzygy")).toHaveLength(5);
    expect(fRecog.graphEdges.filter((e) => e.kind === "current")).toHaveLength(5);

    // After recognition window: sprouts have erupted abundantly (before crisis drain peaks)
    const bloomSec = BOOT_SECONDS + 2.5;
    const fBloom = scene.buildFrame(bloomSec / LOOP_SECONDS, Math.round(bloomSec * 30), 16 / 9, 0, true);
    expect(fBloom.sprouts.length).toBeGreaterThan(100);
    // Loop export mode (coldBoot = false) skips the boot; t = 0 is a landing, so the diagram blooms out of
    // the singularity and is at full strength with sprouts & graph edges from Beat 3
    const tFull = (EXPAND_BEATS + 0.5) / LOOP_BEATS;
    expect(scene.buildFrame(0, 0, 16 / 9, 2, false).bootReveal).toBe(1);
    const fLoop = scene.buildFrame(tFull, Math.round(tFull * LOOP_FRAMES), 16 / 9, 2, false);
    expect(fLoop.flicker).toBeGreaterThan(0.95);
    expect(fLoop.bootReveal).toBe(1);
    expect(fLoop.sprouts.length).toBeGreaterThan(100);
    expect(fLoop.graphEdges.length).toBeGreaterThanOrEqual(10);

    // Mid-loop shock/shake: 1-frame full-screen white rail flash -> immediate quench -> stuttering re-lock
    expect(shockGain(0.0, 0)).toBe(0); // white flash off by default
    expect(shockGain(0.0, 0, true, true)).toBeGreaterThanOrEqual(3.0);
    expect(shockGain(0.04, 0)).toBe(0);
    expect(shockGain(0.25, 0)).toBe(0);
    expect(shockGain(4.5, 0)).toBe(1);

    const fFlash = scene.buildFrame(0.5, 1350, 16 / 9, 2, true, 0.0, 1);
    expect(fFlash.inBoot).toBe(true);
    expect(fFlash.signalGain).toBe(0);
    const fFlashOn = new BloomScene(0, true, true).buildFrame(0.5, 1350, 16 / 9, 2, true, 0.0, 1);
    expect(fFlashOn.signalGain).toBeGreaterThanOrEqual(3.0);

    const fQuench = scene.buildFrame(0.5, 1350, 16 / 9, 2, true, 0.04, 1);
    expect(fQuench.inBoot).toBe(true);
    expect(fQuench.flicker).toBeGreaterThan(0.9);
    expect(fQuench.signalGain).toBe(0);
    expect(fQuench.bootReveal).toBe(1);
    expect(fQuench.texts.every(isHud)).toBe(true); // only the instrument HUD survives the quench
    expect(fQuench.graphEdges).toHaveLength(0);

    const fRelocked = scene.buildFrame(0.5, 1350, 16 / 9, 2, true, 4.5, 1);
    expect(fRelocked.inBoot).toBe(false);
    expect(fRelocked.flicker).toBeGreaterThan(0.7);
    expect(fRelocked.texts.length).toBeGreaterThan(0);

    // Mid-loop AGC gain stabilization hunts (both dips & overshoots) during plunges and syzygetic surges
    const loopGains: number[] = [];
    for (let k = 0; k < 2700; k += 3) {
      loopGains.push(scene.buildFrame(k / 2700, k, 16 / 9, 2, false).signalGain);
    }
    expect(Math.min(...loopGains)).toBeLessThan(1.0);
    expect(Math.max(...loopGains)).toBeGreaterThan(1.0);
  });

  it("kickPump starts at zero (1.0), peaks at half its LFO period, returns to 1.0 at full period, and decays after each kick", () => {
    const periodBeats = KICK_PUMP_BARS * 4;
    // Initially zero modulation -> exact unity gain
    expect(kickPump(0, 0, 1)).toBeCloseTo(1.0, 9);
    expect(kickPump(periodBeats, 0, 1)).toBeCloseTo(1.0, 9);
    // At half-period (peak LFO): lifts on kick beat and decays monotonically between kicks
    const half = periodBeats / 2;
    const onKick = kickPump(half, 8, 1);
    const midBeat = kickPump(half + 0.35, 8.35, 1);
    const lateBeat = kickPump(half + 0.85, 8.85, 1);
    expect(onKick).toBeGreaterThan(1.0);
    expect(midBeat).toBeLessThan(onKick);
    expect(lateBeat).toBeLessThan(midBeat);
    expect(lateBeat).toBeLessThan(1.0);
  });

  it("kickImpulse fires only on kick onset frames, tracks the 32-bar LFO, and is gated by gainFlicker", () => {
    const periodBeats = KICK_PUMP_BARS * 4;
    expect(kickImpulse(0, 0, 1)).toBe(0);
    expect(kickImpulse(periodBeats, 0, 1)).toBe(0);
    const half = periodBeats / 2;
    expect(kickImpulse(half, 8, 1)).toBeGreaterThan(0.9);
    expect(kickImpulse(half + 0.5, 8.5, 1)).toBe(0);
    const noKickZ = Array.from({ length: 10 }, (_, z) => z).find((z) => envOf(z).groove.kick === "none");
    expect(noKickZ).toBeDefined();
    expect(kickImpulse(half, 8, noKickZ!)).toBe(0);

    const calm = new BloomScene(0, false);
    const flk = new BloomScene(0, true);
    const tKick = half / LOOP_BEATS;
    const fCalm = calm.buildFrame(tKick, Math.round(tKick * LOOP_FRAMES), 16 / 9, 0, false);
    const fFlk = flk.buildFrame(tKick, Math.round(tKick * LOOP_FRAMES), 16 / 9, 0, false);
    expect(fCalm.kickImpulse).toBe(0);
    expect(fFlk.kickImpulse).toBeGreaterThan(0.5);

    // Scene intensity multiplier scales both visual gain pump and swarm kick impulse
    expect(kickPump(half, 8, 1, 0)).toBe(1.0);
    expect(kickImpulse(half, 8, 1, 0)).toBe(0);
    expect(kickPump(half, 8, 1, 0.3) - 1).toBeLessThan(kickPump(half, 8, 1, 1.0) - 1);
    expect(kickImpulse(half, 8, 1, 0.3)).toBeCloseTo(kickImpulse(half, 8, 1, 1.0) * 0.3, 9);
  });

  it("keeps whole and sprout counts within GPU staging caps across all dive phases", () => {
    const scene = new BloomScene(0);
    let maxWholes = 0;
    let maxSprouts = 0;
    for (let i = 0; i < 60; i++) {
      const f = scene.buildFrame(i / 60, i, 16 / 9);
      maxWholes = Math.max(maxWholes, f.wholes.length);
      maxSprouts = Math.max(maxSprouts, f.sprouts.length);
      // Every dive phase must keep a full-opacity child whole alive
      expect(f.wholes.some((w) => w.alpha >= 0.99)).toBe(true);
    }
    expect(maxWholes).toBeLessThan(128);
    expect(maxSprouts).toBeLessThan(4096);
  });

  it("keeps the dive-target reticle and numeral visible with zero gap until the inset takes over", () => {
    const scene = new BloomScene(0);
    for (const aspect of [16 / 9, 9 / 16]) {
      for (let seg = 0; seg < ROUTE.length; seg++) {
        const target = ROUTE[seg];
        const t0 = SEG_BOUNDS[seg];
        const t1 = SEG_BOUNDS[seg + 1];
        const tLaunch = t0 + SEG_HOLDS[seg] * (t1 - t0);
        let sawOuter = false;
        let sawInset = false;
        let handedOff = false;

        // Sample densely across the full 2-beat dive window (plus 1 pre-launch frame)
        for (let step = -1; step < 60; step++) {
          const t =
            step < 0
              ? tLaunch - 0.002
              : tLaunch + ((step + 0.5) / 60) * (t1 - tLaunch);
          const f = scene.buildFrame(t, step + 10, aspect, 1, false);
          // Must stay strictly within GPU MAX_ANCHORS (32) — only depth-0 wholes emit anchors/edges
          expect(f.zoneAnchors.length).toBeLessThanOrEqual(20);
          expect(f.graphEdges.filter((e) => !e.hypothesis).length).toBeLessThanOrEqual(20);
          expect(f.graphEdges.filter((e) => e.hypothesis).length).toBeLessThanOrEqual(2);
          // Simulate ideal lock (high resolved, zero flying) to verify geometric handoff has zero gap
          const telemetryZones = f.zoneAnchors.slice(0, 32).map((anchor) => ({
            anchor,
            resolved: 400,
            coverage: 0.9,
            flying: 0,
          }));
          const active = resolveReticles(telemetryZones, aspect, 0, step);
          const matching = active.filter(
            (r) => r.anchor.zone === target && r.reticle.zoneLabel !== null,
          );
          expect(matching.length).toBeGreaterThanOrEqual(1);
          // Never show both outer diveTarget AND inset target simultaneously once inset takes over
          const hasOuter = matching.some((r) => r.anchor.diveTarget);
          const hasInset = matching.some((r) => !r.anchor.diveTarget);
          expect(hasOuter && hasInset).toBe(false);
          if (hasOuter) sawOuter = true;
          if (hasInset) {
            sawInset = true;
            if (sawOuter) handedOff = true;
          }
        }
        expect(sawOuter).toBe(true);
        expect(sawInset).toBe(true);
        expect(handedOff).toBe(true);
      }
    }
    // Sanity check computeReticle keeps diveTarget numeral alive at large radius
    const bigDive = computeReticle(
      { zone: 7, x: 0.88, y: 0.5, r: 0.55, alpha: 1.0, diveTarget: true },
      16 / 9,
      { conf: 0.95, dropped: false, label: 7, dx: 0, dy: 0, ds: 0, jit: 0 },
    );
    expect(bigDive).not.toBeNull();
    expect(bigDive!.zoneLabel).toBe("7");

    // Low signal gain hides reticles & zone numbers completely (matches textGate threshold)
    const sampleZones = scene
      .buildFrame(0.05, 72, 16 / 9, 1, false)
      .zoneAnchors.map((anchor) => ({ anchor, resolved: 400, coverage: 0.9, flying: 0 }));
    // ...except the active zone, whose reticle is always shown
    for (const gain of [0.0, 0.4, 0.65, 2.5]) {
      const lowGain = resolveReticles(sampleZones, 16 / 9, 0, 72, gain);
      expect(lowGain.length).toBeGreaterThan(0);
      expect(lowGain.every((r) => r.anchor.active)).toBe(true);
    }
    expect(resolveReticles(sampleZones, 16 / 9, 0, 72, 0.85).some((r) => !r.anchor.active)).toBe(true);

    // During the crescendo (Bar 6 & early Bar 8, before final-beat lock), incoming sucked particles spike `flying`
    // around the active zone: the active zone's reticle & numeral must remain rock-solid while distant zones drop out.
    for (const beatOff of [23.0, 29.5]) {
      const tc = (SEG_BEATS[0] + beatOff) / LOOP_BEATS;
      const kc = Math.round(tc * LOOP_FRAMES);
      const fc = scene.buildFrame(tc, kc, 16 / 9, 1, false);
      const floodZones = fc.zoneAnchors.map((anchor) => ({
        anchor,
        resolved: 400,
        coverage: 0.7,
        flying: 20000, // heavy incoming suction stream around every zone
      }));
      const reticles = resolveReticles(floodZones, 16 / 9, 0, kc, fc.signalGain);
      const crisisZone = beatOff < 16 ? 7 : 5; // exit zone hosts the crisis until the mid-segment handover
      const activeHit = reticles.find((r) => r.anchor.zone === crisisZone);
      expect(activeHit).toBeDefined();
      expect(activeHit!.reticle.zoneLabel).toBe(String(crisisZone));
      expect(activeHit!.glitch.conf).toBeGreaterThan(0.85);
      expect(activeHit!.glitch.jit).toBeLessThan(0.05);
      // Distant zones under the same heavy flying/tracking loss drop out
      expect(reticles.some((r) => r.anchor.zone === 0)).toBe(false);
    }

    // At peak crisis (Bar 8), drained non-active zones drop their reticles while the active target stays locked
    const tPeak = (SEG_BEATS[0] + 30.8) / LOOP_BEATS;
    const fPeak = scene.buildFrame(tPeak, Math.round(tPeak * LOOP_FRAMES), 16 / 9, 1, false);
    const peakZones = fPeak.zoneAnchors.map((anchor) => ({
      anchor,
      resolved: 400,
      coverage: 0.9,
      flying: 0,
    }));
    const peakReticles = resolveReticles(peakZones, 16 / 9, 0, Math.round(tPeak * LOOP_FRAMES), fPeak.signalGain);
    expect(peakReticles.some((r) => r.anchor.zone === 5)).toBe(true);
    expect(peakReticles.some((r) => r.anchor.zone === 0)).toBe(false);
  });

  it("emits complete demon and MESH labels immediately without typing-out prefixes", () => {
    const scene = new BloomScene(0);
    scene.insightStages = [2, 2, 2];
    let checkedDemon = false;
    let checkedMesh = false;
    const phases = scene.schedule.crossings.length;

    for (let k = 0; k < phases; k++) {
      const c = scene.schedule.crossings[k];
      // Early in the crossing window (local = 0.08, well inside old 0.35 typing ramp, env > 0.5)
      const t = (k + 0.08) / phases;
      const f = scene.buildFrame(t, Math.round(t * 2700), 16 / 9, 1, false);
      if (c.syzygetic && c.name) {
        const expected = c.name.toLowerCase();
        const hit = f.texts.find((op) => op.text === expected);
        if (hit) checkedDemon = true;
        // Must never emit a partial prefix of the demon name
        const partial = f.texts.find(
          (op) =>
            op.size === 0.022 &&
            op.text !== expected &&
            expected.startsWith(op.text),
        );
        expect(partial).toBeUndefined();
      } else {
        const expected = `MESH-${String(c.mesh).padStart(2, "0")}  ${c.pair[0]}::${c.pair[1]} ${c.name.toLowerCase()}`;
        const hit = f.texts.find((op) => op.text === expected);
        if (hit) checkedMesh = true;
        const partial = f.texts.find(
          (op) =>
            op.size === 0.015 &&
            op.text !== expected &&
            expected.startsWith(op.text),
        );
        expect(partial).toBeUndefined();
      }
    }
    expect(checkedDemon).toBe(true);
    expect(checkedMesh).toBe(true);
  });

  it("keeps every zone inside the viewport at rest and the loop seam seamless", () => {
    const scene = new BloomScene(0);
    const totalFrames = LOOP_SECONDS * 30;
    const angles: number[] = [];

    for (let seg = 0; seg < SEG_HOLDS.length; seg++) {
      const tHold = SEG_BOUNDS[seg] + 7.0 / LOOP_BEATS; // resting: after acquisition + camera hand-back
      // Stage fit is checked with a centred tracker: where the swarm's mass is doesn't change the fit
      const f = scene.buildFrame(tHold, Math.round(tHold * totalFrames), 16 / 9, 1, false, undefined, 0, [0.5 * (16 / 9), 0.5]);
      const z0 = f.zoneAnchors.find((a) => a.zone === 0)!;
      const z6 = f.zoneAnchors.find((a) => a.zone === 6)!;
      angles.push(Math.atan2(z6.y - z0.y, z6.x - z0.x));

      // All 10 zones stay strictly inside the viewport in both landscape and portrait
      for (const aspect of [16 / 9, 9 / 16]) {
        const fa = scene.buildFrame(tHold, Math.round(tHold * totalFrames), aspect, 1, false, undefined, 0, [0.5 * aspect, 0.5]);
        for (const a of fa.zoneAnchors) {
          expect(a.x - a.r).toBeGreaterThan(-0.02);
          expect(a.x + a.r).toBeLessThan(aspect + 0.02);
          expect(a.y - a.r).toBeGreaterThan(-0.02);
          expect(a.y + a.r).toBeLessThan(1.02);
        }
      }
    }


    // Exact loop seam: t = 0 is the t = 1 - eps world (same canonical orientation & layout) collapsed
    // uniformly into the singularity by EXPAND_FROM, ready to bloom out.
    const fStart = scene.buildFrame(0, 0, 16 / 9, 2, false);
    const fEnd = scene.buildFrame(1 - 1e-6, totalFrames - 1, 16 / 9, 2, false);
    const mapWhole = (ops: readonly XfOp[], p: readonly [number, number]) =>
      ops.reduce<[number, number]>((q, op) => applyXfOp(op, q[0], q[1]), [p[0], p[1]]);
    const seamLay = new Layout(16 / 9);
    const vec = (ops: readonly XfOp[]) => {
      const c = mapWhole(ops, seamLay.centre);
      const z = mapWhole(ops, seamLay.pos[7]);
      return [z[0] - c[0], z[1] - c[1]];
    };
    const vs = vec(fStart.wholes[0].ops);
    const ve = vec(fEnd.wholes[0].ops);
    expect(Math.atan2(vs[1], vs[0])).toBeCloseTo(Math.atan2(ve[1], ve[0]), 3);
    expect(Math.hypot(vs[0], vs[1]) / Math.hypot(ve[0], ve[1])).toBeCloseTo(EXPAND_FROM, 2);

    // Every dive keeps GPU WholeXf ops <= 4 and applies a crisp slight wormhole twist (not a wild spin)
    for (let seg = 0; seg < SEG_HOLDS.length; seg++) {
      const tLaunch = SEG_BOUNDS[seg] + SEG_HOLDS[seg] * (SEG_BOUNDS[seg + 1] - SEG_BOUNDS[seg]);
      const tSpan = SEG_BOUNDS[seg + 1] - tLaunch;
      const diveFrames = Math.max(1, Math.round(tSpan * totalFrames));
      let totalRot = 0;
      for (let k = 1; k < diveFrames; k++) {
        const t = tLaunch + (k / diveFrames) * tSpan;
        const f = scene.buildFrame(t, Math.round(t * totalFrames), 16 / 9, 1, false);
        for (const w of f.wholes) expect(w.ops.length).toBeLessThanOrEqual(4);
        if (f.wormhole) totalRot += f.wormhole.rotDelta;
      }
      expect(Math.abs(totalRot)).toBeGreaterThan(0.3);
      expect(Math.abs(totalRot)).toBeLessThan(1.1);
    }
  });

  it("keeps Droste echoes subordinate to primary forms, with only rare ghostly larger echoes", () => {
    const scene = new BloomScene(0);
    const totalFrames = LOOP_SECONDS * 30;
    const tStable = 10.0 / LOOP_SECONDS; // stable hold after sprout boot
    const f = scene.buildFrame(tStable, Math.round(tStable * totalFrames), 16 / 9, 1, false);
    expect(f.sprouts.length).toBeGreaterThan(50);

    // Sample across Bar 1 calm holds (before crisis buildup starts) to check common small sprouts vs rare large echoes
    let totalMainSprouts = 0;
    let largeEchoCount = 0;
    for (const beat of SEG_BOUNDS.slice(0, -1).flatMap((b) => [b * LOOP_BEATS + 1.0, b * LOOP_BEATS + 2.5])) {
      const t = beat / LOOP_BEATS;
      const fs = scene.buildFrame(t, Math.round(t * totalFrames), 16 / 9, 1, false);
      const pR = Math.min(...fs.zoneAnchors.map((a) => a.r));
      for (const sp of fs.sprouts) {
        expect(sp.alpha).toBeLessThanOrEqual(0.55);
        if (sp.detail) {
          totalMainSprouts++;
          if (sp.screenR >= pR * 0.92) {
            largeEchoCount++;
            // Any rare larger echo must stay ghostly & strictly weaker than primary forms
            expect(sp.alpha).toBeLessThanOrEqual(0.32);
            expect(sp.screenR).toBeLessThan(pR * 2.2);
          }
        }
      }
    }
    // Sparing: at least 1 rare larger echo exists across the loop, but strictly <= 20% of main sprouts
    expect(largeEchoCount).toBeGreaterThanOrEqual(1);
    expect(largeEchoCount / Math.max(1, totalMainSprouts)).toBeLessThanOrEqual(0.2);

    // Primary whole is at full strength (1.0); nested resting lens miniatures (wholes[1..])
    // stay whisper-faint (<= 0.30) with no depth-2 sub-pixel mush so zone interiors stay crisp & hollow
    expect(f.wholes[0].alpha).toBe(1.0);
    expect(f.wholes.length).toBe(11);
    for (let i = 1; i < f.wholes.length; i++) {
      expect(f.wholes[i].sigma).toBeLessThan(0.25);
      expect(f.wholes[i].alpha).toBeLessThanOrEqual(0.3);
    }
  });

  it("flourishes cleanly on the active node while others die away, ramping tracking loss and inward suction into the capsule", () => {
    const scene = new BloomScene(0);
    const totalFrames = LOOP_SECONDS * 30;
    const baseBeat = SEG_BEATS[0]; // Dive 1 -> target zone 5
    const tCalm = (baseBeat + 2.5) / LOOP_BEATS;
    const tFlourish = (baseBeat + 26.5) / LOOP_BEATS; // Bar 7, crisis handed over to 5: lush flourishing
    const tLaunchEdge = (baseBeat + 30.98) / LOOP_BEATS; // Bar 8 final beat right before dive

    const fCalm = scene.buildFrame(tCalm, Math.round(tCalm * totalFrames), 16 / 9, 1, false);
    const fFlourish = scene.buildFrame(tFlourish, Math.round(tFlourish * totalFrames), 16 / 9, 1, false);
    const fLaunchEdge = scene.buildFrame(tLaunchEdge, Math.round(tLaunchEdge * totalFrames), 16 / 9, 1, false);

    const calmTargetMain = fCalm.sprouts.filter((s) => s.detail && s.zone === 5);
    const flourishTargetMain = fFlourish.sprouts.filter((s) => s.detail && s.zone === 5);
    const peakTargetMain = fLaunchEdge.sprouts.filter((s) => s.detail && s.zone === 5);
    const peakOtherMain = fLaunchEdge.sprouts.filter((s) => s.detail && s.zone !== 5);

    // Density & deeper recursion: target zone emits coherent branching fronds + multi-generation buds/twigs
    expect(peakTargetMain.length).toBeGreaterThanOrEqual(calmTargetMain.length + 5);
    const peakBuds = fLaunchEdge.sprouts.filter((s) => !s.detail);
    expect(peakBuds.length).toBeGreaterThan(150);
    expect(peakBuds.length).toBeLessThan(900);
    // Deep recursion check during open Bar 7 flourishing: spans small twigs (< 0.008) up to primary fronds (> 0.025)
    const flourishBuds = fFlourish.sprouts.filter((s) => !s.detail);
    const minBranchR = Math.min(...flourishBuds.map((s) => s.radius));
    const maxMainR = Math.max(...flourishTargetMain.map((s) => s.radius));
    expect(minBranchR).toBeLessThan(0.008);
    expect(maxMainR).toBeGreaterThan(0.025);
    // Temporal coherence: undistorted sprout geometry moves smoothly frame-to-frame (suction acts on particles, not jerky geometry)
    const tNext = tLaunchEdge + 1 / totalFrames;
    const fNext = scene.buildFrame(tNext, Math.round(tNext * totalFrames), 16 / 9, 1, false);
    const nextMain = fNext.sprouts.filter((s) => s.detail && s.zone === 5);
    if (nextMain.length > 0) {
      const motions = peakTargetMain
        .map((s) => Math.min(...nextMain.map((n) => Math.hypot(n.cx - s.cx, n.cy - s.cy))))
        .sort((a, b) => a - b);
      expect(motions[Math.floor(motions.length / 2)]).toBeLessThan(0.003);
    }
    // Strength: target zone sprouts flourish far stronger than atrophied sprouts elsewhere
    const maxTargetAlpha = Math.max(...peakTargetMain.map((s) => s.alpha));
    const maxOtherAlpha = Math.max(0, ...peakOtherMain.map((s) => s.alpha));
    expect(maxTargetAlpha).toBeGreaterThan(0.85);
    expect(maxOtherAlpha).toBeLessThan(0.12);
    expect(maxTargetAlpha).toBeGreaterThan(maxOtherAlpha * 6);

    // Undistorted geometry: sprouts and diagram stay at natural scale (no artificial contraction/squashing)
    const lay = scene.getLayout(16 / 9).lay;
    const z5 = lay.pos[5];
    const meanReach = (arr: typeof peakTargetMain) =>
      arr.reduce((acc, s) => acc + Math.hypot(s.cx - z5[0], s.cy - z5[1]), 0) /
      Math.max(1, arr.length);
    expect(meanReach(flourishTargetMain)).toBeGreaterThan(0.12);
    expect(meanReach(peakTargetMain)).toBeGreaterThan(0.11);

    // Alternate-universe miniature inside the active capsule ignites (> 0.75) as suction concentrates particles into it
    const activeMiniAlphas = fLaunchEdge.wholes.slice(1).map((w) => w.alpha);
    expect(Math.max(0, ...activeMiniAlphas)).toBeGreaterThan(0.75);

    // Monotonic tracking loss & inward suction ramp: null in Bar 1 -> strong by Bar 7 -> peak (> 0.9) at Bar 8 launch
    expect(fCalm.targetPull).toBeNull();
    expect(fFlourish.targetPull).not.toBeNull();
    expect(fFlourish.targetPull!.strength).toBeGreaterThan(0.35);
    expect(fFlourish.targetPull!.strength).toBeLessThan(0.8);
    expect(fLaunchEdge.targetPull).not.toBeNull();
    expect(fLaunchEdge.targetPull!.strength).toBeGreaterThan(0.9);
    expect(fLaunchEdge.targetPull!.strength).toBeGreaterThan(fFlourish.targetPull!.strength);

    // Zoom-in happens in chamber-space geometry so the active capsule grows on screen while post-swarm
    // cameraOp scale stays 1.0 (particles NEVER get bigger as we zoom in!)
    const zFlourish = fFlourish.zoneAnchors.find((a) => a.zone === 5)!;
    const zLaunch = fLaunchEdge.zoneAnchors.find((a) => a.zone === 5)!;
    expect(zLaunch.r).toBeGreaterThan(zFlourish.r * 1.18);
    expect(Math.hypot(fFlourish.cameraOp.m00, fFlourish.cameraOp.m10)).toBeCloseTo(1.0, 5);
    expect(Math.hypot(fLaunchEdge.cameraOp.m00, fLaunchEdge.cameraOp.m10)).toBeCloseTo(1.0, 5);

    // Two-phase singularity transit during the 1-beat dive (Bar 8 Beat 4):
    // Phase A (g ~ 0.25): final violent pinch (targetPull stays locked at 1.0, wormholeZoom < 0.88)
    // Phase B (g ~ 0.80): camera punches THROUGH the singularity (targetPull releases, wormholeZoom > 1.08)
    const tDivePinch = (baseBeat + 31.22) / LOOP_BEATS;
    const tDivePunch = (baseBeat + 31.78) / LOOP_BEATS;
    const fDivePinch = scene.buildFrame(tDivePinch, Math.round(tDivePinch * totalFrames), 16 / 9, 1, false);
    const fDivePunch = scene.buildFrame(tDivePunch, Math.round(tDivePunch * totalFrames), 16 / 9, 1, false);
    expect(fDivePinch.targetPull).not.toBeNull();
    expect(fDivePinch.targetPull!.strength).toBeGreaterThan(0.95);
    expect(fDivePinch.wormhole).not.toBeNull();
    expect(fDivePinch.wormhole!.zoomRatio).toBeLessThan(1.0);
    expect(fDivePunch.targetPull).toBeNull();
    expect(fDivePunch.wormhole).not.toBeNull();
    expect(fDivePunch.wormhole!.zoomRatio).toBeGreaterThan(1.08);
  });
  it("carries the dense mass with the moving singularity so the dive passes straight through it", () => {
    // The singularity sweeps up to ~90 cells/frame across the chamber during the 1-beat dive
    // (pan unwinds to chamber centre), far beyond the ~2 cells/frame particle tracking ceiling.
    // The wormhole flow must therefore be the exact frame-to-frame map of the singularity:
    // p' = w + zoomRatio * R * (p - wPrev), so a mass sitting on it rides it to screen centre.
    const A = 16 / 9;
    const N = LOOP_FRAMES;
    const scene = new BloomScene(0);
    for (let seg = 0; seg < 3; seg++) {
      const target = ROUTE[seg % ROUTE.length];
      const span = SEG_BOUNDS[seg + 1] - SEG_BOUNDS[seg];
      const kLaunch = Math.floor((SEG_BOUNDS[seg] + SEG_HOLDS[seg] * span) * N);
      const gAt = (k: number) => diveCurve((k / N - SEG_BOUNDS[seg]) / span, SEG_HOLDS[seg]);
      let k = kLaunch;
      while (gAt(k + 1) <= 0) k++;
      const hold = scene.buildFrame(k / N, k, A, 1, false);
      const node = hold.zoneAnchors.find((z) => z.zone === target && z.chamberX !== undefined)!;
      let m: [number, number] = [node.chamberX!, node.chamberY!];
      let last = hold;
      for (k = k + 1; gAt(k) > 0 && gAt(k) < 1; k++) {
        const f = scene.buildFrame(k / N, k, A, 1, false);
        const w = f.wormhole;
        expect(w).not.toBeNull();
        const px = w!.prevX ?? w!.x;
        const py = w!.prevY ?? w!.y;
        const c = Math.cos(w!.rotDelta);
        const sn = Math.sin(w!.rotDelta);
        const rx = m[0] - px;
        const ry = m[1] - py;
        m = [w!.x + w!.zoomRatio * (c * rx - sn * ry), w!.y + w!.zoomRatio * (sn * rx + c * ry)];
        expect(Math.hypot(m[0] - w!.x, m[1] - w!.y)).toBeLessThan(1e-6);
        last = f;
      }
      // ...and the camera's screen centre lands on the mass (within plunge judder)
      const ci = last.cameraInv;
      const det = ci.m00 * ci.m11 - ci.m01 * ci.m10;
      const dx = m[0] - ci.tx;
      const dy = m[1] - ci.ty;
      const sx = (ci.m11 * dx - ci.m01 * dy) / det - 0.5 * A;
      const sy = (-ci.m10 * dx + ci.m00 * dy) / det - 0.5;
      expect(Math.hypot(sx, sy)).toBeLessThan(0.02);
    }
  });
  it("drops the overlay out as the camera punches through the singularity", () => {
    // Phase A (pinch) keeps the target locked; Phase B (zoomRatio > 1, punch-through) loses lock
    // entirely until the post-landing gain ramp brings the overlay back.
    const A = 16 / 9;
    const N = LOOP_FRAMES;
    const scene = new BloomScene(0);
    for (let seg = 0; seg < 3; seg++) {
      const target = ROUTE[seg % ROUTE.length];
      const span = SEG_BOUNDS[seg + 1] - SEG_BOUNDS[seg];
      const kLaunch = Math.floor((SEG_BOUNDS[seg] + SEG_HOLDS[seg] * span) * N);
      let pinchLocked = 0;
      let punchFrames = 0;
      for (let k = kLaunch; k < Math.round(SEG_BOUNDS[seg + 1] * N); k++) {
        const f = scene.buildFrame(k / N, k, A, 1, false);
        if (!f.wormhole) continue;
        const zones = f.zoneAnchors.map((anchor) => ({ anchor, resolved: 400, coverage: 0.9, flying: 0 }));
        const shown = overlayLocked(f)
          ? resolveReticles(zones, A, 0, k, f.signalGain).filter((r) => r.anchor.zone === target)
          : [];
        if (f.wormhole.zoomRatio < 1) {
          expect(overlayLocked(f)).toBe(true);
          expect(shown.length).toBeGreaterThan(0);
          pinchLocked++;
        } else {
          expect(overlayLocked(f)).toBe(false);
          punchFrames++;
        }
      }
      expect(pinchLocked).toBeGreaterThan(0);
      expect(punchFrames).toBeGreaterThan(0);
    }
    // Steady state is locked; saturation and quench are not
    const rest = scene.buildFrame(0.2, 288, A, 1, false);
    expect(overlayLocked(rest)).toBe(true);
    expect(overlayLocked({ ...rest, signalGain: 2.5 })).toBe(false);
    expect(overlayLocked({ ...rest, signalGain: 0.4 })).toBe(false);
  });
  it("fades the thick current arrows up over each segment, starting every new world at zero", () => {
    const A = 16 / 9;
    const N = LOOP_FRAMES;
    const scene = new BloomScene(0);
    for (let seg = 0; seg < 3; seg++) {
      const segBeats = (SEG_BOUNDS[seg + 1] - SEG_BOUNDS[seg]) * LOOP_BEATS;
      const launchBeat = SEG_HOLDS[seg] * segBeats;
      const at = (beat: number) => {
        const t = SEG_BOUNDS[seg] + beat / LOOP_BEATS;
        return scene.buildFrame(t, Math.round(t * N), A, 1, false);
      };
      let prev = -1;
      for (let beat = 0.25; beat < launchBeat; beat += 0.5) {
        const f = at(beat);
        const root = f.wholes[0];
        expect(root.flareCurrentIdx).toBeGreaterThanOrEqual(0);
        expect(root.currentFade).toBeGreaterThanOrEqual(prev);
        prev = root.currentFade;
        // Miniatures are future worlds: their currents wait until they become the root
        for (const w of f.wholes.slice(1)) expect(w.currentFade).toBe(0);
      }
      expect(at(1.0).wholes[0].currentFade).toBeLessThan(0.05); // subdued at the start
      const mid = at(launchBeat / 2).wholes[0].currentFade;
      expect(mid).toBeGreaterThan(0.25);
      expect(mid).toBeLessThan(0.45);
      expect(at(launchBeat - 0.05).wholes[0].currentFade).toBeGreaterThan(0.98); // full by the dive
      // During the dive the child (next root) already carries zero, so landing is continuous
      const dive = at(launchBeat + 0.5);
      const children = dive.wholes.filter((w) => w.flareCurrentIdx < 0);
      expect(children.length).toBeGreaterThan(0);
      for (const w of children) expect(w.currentFade).toBe(0);
    }
  });
  it("never drives the screen to white unless the photosensitivity-gated flash is enabled", () => {
    // signalGain >= 2.0 is the preamp rail: swarm_display.wgsl washes the whole screen toward white.
    const A = 16 / 9;
    const N = LOOP_FRAMES;
    const bootFrames = Math.min(N, Math.ceil(BOOT_SECONDS * FPS) + 5);
    const shockFrames = Math.ceil(SHOCK_SECONDS * FPS) + 5;
    for (const flicker of [false, true]) {
      const scene = new BloomScene(0, flicker);
      let peak = 0;
      for (let k = 0; k < bootFrames; k++) {
        peak = Math.max(peak, scene.buildFrame(k / N, k, A, 0, true).signalGain); // every cold-boot frame
      }
      for (let k = 0; k < N; k++) {
        peak = Math.max(peak, scene.buildFrame(k / N, k, A, 1, false).signalGain); // every steady-loop frame
      }
      for (let i = 0; i < shockFrames; i++) {
        const sec = i / FPS;
        peak = Math.max(peak, scene.buildFrame(0.5, 720 + i, A, 2, true, sec, 1).signalGain); // every shock-relock frame
      }
      expect(peak).toBeLessThan(2.0);
    }
  }, 15_000);
  it("expands the tracked diagram out of the singularity during the post-landing ramp", () => {
    // At landing the particle mass sits concentrated at the singularity, remerged onto the zone we
    // passed through. The fresh diagram grows out of it over Beats 1-2 and is full scale from Beat 3.
    const A = 16 / 9;
    const N = LOOP_FRAMES;
    const scene = new BloomScene(0);
    // Diagram size (translation-invariant: the camera also hands back from the remerged zone meanwhile)
    const spread = (t: number) => {
      const f = scene.buildFrame(t, Math.round(t * N), A, 1, false);
      const pts = f.zoneAnchors.filter((a) => a.chamberX !== undefined);
      let m = 0;
      for (const a of pts) {
        for (const b of pts) m = Math.max(m, Math.hypot(a.chamberX! - b.chamberX!, a.chamberY! - b.chamberY!));
      }
      return m;
    };
    for (const seg of [1, 2]) {
      const land = SEG_BOUNDS[seg];
      const at = (beat: number) => land + beat / LOOP_BEATS;
      const full = spread(at(EXPAND_BEATS + 1.0));
      expect(spread(at(0.05))).toBeLessThan(0.5 * full); // starts partly open
      let prev = 0;
      for (let b = 0.1; b <= EXPAND_BEATS; b += 0.1) {
        const sp = spread(at(b));
        expect(sp).toBeGreaterThanOrEqual(prev - 0.01 * full); // spring & pan add tiny wobble
        prev = sp;
      }
      expect(spread(at(EXPAND_BEATS + 0.05))).toBeGreaterThan(0.95 * full);
    }
  });
  it("remerges centred on the zone it passed through, then acquires tracking outward from it", () => {
    // The reverse of the crisis: tracking starts locked on the zone we came through (at screen centre)
    // and an acquisition front spreads out from it until the whole diagram is tracked by Bar 2.
    expect(acquireMask(0, 0.3, 0.05)).toBe(1);
    expect(acquireMask(0.3, 0.3, 0.05)).toBe(0);
    expect(acquireMask(0.27, 0.3, 0.05)).toBeGreaterThan(0);
    expect(acquireMask(0.27, 0.3, 0.05)).toBeLessThan(1);

    const A = 16 / 9;
    const N = LOOP_FRAMES;
    const lay = new Layout(A);
    const scene = new BloomScene(0);
    const toScreen = (f: ReturnType<BloomScene["buildFrame"]>, p: readonly [number, number]) => {
      const ci = f.cameraInv;
      const det = ci.m00 * ci.m11 - ci.m01 * ci.m10;
      const dx = p[0] - ci.tx;
      const dy = p[1] - ci.ty;
      return [(ci.m11 * dx - ci.m01 * dy) / det - 0.5 * A, (-ci.m10 * dx + ci.m00 * dy) / det - 0.5];
    };
    const mapWhole = (ops: readonly XfOp[], p: readonly [number, number]) =>
      ops.reduce<[number, number]>((q, op) => applyXfOp(op, q[0], q[1]), [p[0], p[1]]);

    for (const seg of [1, 2]) {
      const zone = ROUTE[seg - 1]; // the zone the previous dive passed through
      const kLand = Math.ceil(SEG_BOUNDS[seg] * N - 1e-9);
      const prev = scene.buildFrame((kLand - 1) / N, kLand - 1, A, 1, false);
      const land = scene.buildFrame(kLand / N, kLand, A, 1, false);
      // Landing frame: carry the particle mass from the singularity onto the zone, and re-seed the camera there
      expect(prev.wormhole).not.toBeNull();
      expect(land.kalmanReset).not.toBeNull();
      expect(land.wormhole).not.toBeNull();
      expect(land.wormhole!.zoomRatio).toBe(1);
      expect(land.wormhole!.prevX).toBeCloseTo(prev.wormhole!.x, 6);
      expect(land.wormhole!.prevY).toBeCloseTo(prev.wormhole!.y, 6);
      const zc = mapWhole(land.wholes[0].ops, lay.pos[zone]);
      expect(Math.hypot(zc[0] - land.wormhole!.x, zc[1] - land.wormhole!.y)).toBeLessThan(1e-6);
      expect(land.kalmanReset![0]).toBeCloseTo(land.wormhole!.x, 6); // tracker re-seeds on the remerged mass
      expect(land.kalmanReset![1]).toBeCloseTo(land.wormhole!.y, 6);

      const at = (beat: number) => {
        const tt = SEG_BOUNDS[seg] + beat / LOOP_BEATS;
        return scene.buildFrame(tt, Math.round(tt * N), A, 1, false);
      };
      // The zone sits at screen centre while the diagram blooms out of it
      for (const b of [0.05, 0.15, 0.3]) {
        const f = at(b);
        const s = toScreen(f, mapWhole(f.wholes[0].ops, lay.pos[zone]));
        expect(Math.hypot(s[0], s[1])).toBeLessThan(0.15); // on screen, near centre (camera may drift/roll)
      }
      // Acquisition front: centred on the zone, growing, switched off once Bar 1 completes
      let prevR = 0;
      for (let b = 0.1; b < ACQUIRE_BEATS + ACQUIRE_FORM_LAG_BEATS; b += 0.3) {
        const f = at(b);
        expect(f.acquire).not.toBeNull();
        const zc2 = mapWhole(f.wholes[0].ops, lay.pos[zone]);
        expect(Math.hypot(f.acquire!.x - zc2[0], f.acquire!.y - zc2[1])).toBeLessThan(1e-6);
        expect(f.acquire!.r).toBeGreaterThanOrEqual(prevR * 0.99); // chamber scale breathes slightly
        expect(f.acquire!.formed).toBeLessThanOrEqual(f.acquire!.r + 1e-9); // forms trail the front
        prevR = f.acquire!.r;
      }
      expect(at(ACQUIRE_BEATS).acquire!.r).toBeGreaterThan(3 * at(0.5).acquire!.r);
      expect(at(ACQUIRE_BEATS + ACQUIRE_FORM_LAG_BEATS + 0.1).acquire).toBeNull();
      // Reticles appear as each zone's form takes shape: outward from the remerged zone, in order of
      // distance, spread over time (never all at once), and all present once the window closes.
      const firstSeen = new Map<number, number>();
      const windowEnd = ACQUIRE_BEATS + ACQUIRE_FORM_LAG_BEATS;
      for (let b = 0.05; b <= windowEnd + 0.3; b += 0.05) {
        for (const a of at(b).zoneAnchors) {
          if (a.alpha >= 0.35 && !firstSeen.has(a.zone)) firstSeen.set(a.zone, b);
        }
      }
      expect(firstSeen.size).toBe(10);
      const p0 = lay.pos[zone];
      const order = [...firstSeen.entries()]
        .map(([z, b]) => ({ z, b, d: Math.hypot(lay.pos[z][0] - p0[0], lay.pos[z][1] - p0[1]) }))
        .sort((x, y) => x.d - y.d);
      expect(order[0].z).toBe(zone);
      for (let i = 1; i < order.length; i++) expect(order[i].b).toBeGreaterThanOrEqual(order[i - 1].b - 0.051);
      expect(order[order.length - 1].b - order[0].b).toBeGreaterThan(1.0);
      expect(at(windowEnd + 0.05).acquire).toBeNull();
    }
  });
  it("re-emerges without visible landing-spring ringing", () => {
    const A = 16 / 9;
    const N = LOOP_FRAMES;
    const lay = new Layout(A);
    const scene = new BloomScene(0);
    for (const seg of [1, 2]) {
      const zone = ROUTE[seg - 1];
      const k0 = Math.ceil(SEG_BOUNDS[seg] * N - 1e-9);
      const kEnd = Math.floor((SEG_BOUNDS[seg] + ACQUIRE_BEATS / LOOP_BEATS) * N);
      const speeds: number[] = [];
      let prev: number[] | null = null;
      for (let k = k0; k <= kEnd; k++) {
        const f = scene.buildFrame(k / N, k, A, 1, false);
        const c = f.cameraOp;
        const zc = f.wholes[0].ops.reduce<[number, number]>(
          (q, op) => applyXfOp(op, q[0], q[1]),
          [lay.pos[zone][0], lay.pos[zone][1]],
        );
        const sp = [c.m00 * zc[0] + c.m01 * zc[1] + c.tx, c.m10 * zc[0] + c.m11 * zc[1] + c.ty];
        if (f.signalGain > 0.05) {
          // The landing spring's kick moves nothing visibly: what matters on screen is its scale error
          // times the diagram's on-screen size (collapsed to a dot at the pivot while the kick fires)
          let rad = 0;
          for (const p of lay.pos) {
            const q = f.wholes[0].ops.reduce<[number, number]>((a, op) => applyXfOp(op, a[0], a[1]), [p[0], p[1]]);
            rad = Math.max(rad, Math.hypot(q[0] - zc[0], q[1] - zc[1]));
          }
          expect(Math.abs(Math.hypot(c.m00, c.m10) - 1) * rad).toBeLessThan(0.01);
          if (prev) speeds.push(Math.hypot(sp[0] - prev[0], sp[1] - prev[1]));
        }
        prev = sp;
      }
      // (Camera motion itself follows the swarm tracker; its continuity is checked in the emergence test)
      expect(speeds.length).toBeGreaterThan(0);
    }
  });
  it("unfurls the diagram on the far side of the singularity, carrying the particle mass with it", () => {
    const A = 16 / 9;
    const N = LOOP_FRAMES;
    const lay = new Layout(A);
    const scene = new BloomScene(0);
    const mapWhole = (ops: readonly XfOp[], p: readonly [number, number]) =>
      ops.reduce<[number, number]>((q, op) => applyXfOp(op, q[0], q[1]), [p[0], p[1]]);
    for (const seg of [1, 2]) {
      const zone = ROUTE[seg - 1];
      const k0 = Math.ceil(SEG_BOUNDS[seg] * N - 1e-9);
      const kEnd = Math.floor((SEG_BOUNDS[seg] + EXPAND_BEATS / LOOP_BEATS) * N);
      const size = (f: ReturnType<BloomScene["buildFrame"]>) => {
        const a = mapWhole(f.wholes[0].ops, lay.pos[zone]);
        let m = 0;
        for (const p of lay.pos) {
          const q = mapWhole(f.wholes[0].ops, p);
          m = Math.max(m, Math.hypot(q[0] - a[0], q[1] - a[1]));
        }
        return m;
      };
      const full = size(scene.buildFrame((kEnd + 2) / N, kEnd + 2, A, 1, false));
      let prev = scene.buildFrame(k0 / N, k0, A, 1, false);
      let sizeAtHalfGain = -1;
      for (let k = k0 + 1; k <= kEnd; k++) {
        const f = scene.buildFrame(k / N, k, A, 1, false);
        // The swarm rides the unfurl: the flow is the exact frame-to-frame map of the geometry
        const w = f.wormhole;
        expect(w).not.toBeNull();
        expect(w!.kind).toBe("carry");
        for (const p of lay.pos) {
          const a = mapWhole(prev.wholes[0].ops, p);
          const b = mapWhole(f.wholes[0].ops, p);
          const c = [w!.x + w!.zoomRatio * (a[0] - w!.prevX), w!.y + w!.zoomRatio * (a[1] - w!.prevY)];
          expect(Math.hypot(c[0] - b[0], c[1] - b[1])).toBeLessThan(1e-6);
        }
        // Carrying is not a punch-through: the overlay keeps lock (gain permitting)
        if (f.signalGain >= 0.68 && f.signalGain < 2.0) expect(overlayLocked(f)).toBe(true);
        if (sizeAtHalfGain < 0 && f.signalGain >= 0.5) sizeAtHalfGain = size(f);
        prev = f;
      }
      // Most of the unfurl happens in view, not hidden in the black quench
      expect(sizeAtHalfGain).toBeGreaterThan(0);
      expect(sizeAtHalfGain).toBeLessThan(0.5 * full);
    }
  });
  it("forms the unfurled diagram quickly after the sparse emergence", () => {
    const A = 16 / 9;
    const N = LOOP_FRAMES;
    const scene = new BloomScene(0);
    for (const seg of [1, 2]) {
      const at = (beat: number) => {
        const tt = SEG_BOUNDS[seg] + beat / LOOP_BEATS;
        return scene.buildFrame(tt, Math.round(tt * N), A, 1, false);
      };
      expect(at(1.0).wholes[0].sigma).toBeLessThan(0.75); // still opening
      expect(at(2.0).wholes[0].sigma).toBeGreaterThan(0.3); // forms well under way by Beat 3
      expect(at(EXPAND_BEATS + 0.05).wholes[0].sigma).toBeGreaterThan(0.95);
    }
  });
  it("fountains particles from the singularity so the whole diagram is seen in every segment", () => {
    const A = 16 / 9;
    const N = LOOP_FRAMES;
    const scene = new BloomScene(0);
    for (let seg = 0; seg < 3; seg++) {
      const segBeats = (SEG_BOUNDS[seg + 1] - SEG_BOUNDS[seg]) * LOOP_BEATS;
      const at = (beat: number) => {
        const tt = SEG_BOUNDS[seg] + beat / LOOP_BEATS;
        return scene.buildFrame(tt, Math.round(tt * N), A, 1, false);
      };
      // Recruits fountain out of the singularity (the remerged zone) while tracking is acquired
      const fa = at(1.5);
      expect(fa.fountain).not.toBeNull();
      expect(fa.fountain![0]).toBeCloseTo(fa.acquire!.x, 9);
      expect(fa.fountain![1]).toBeCloseTo(fa.acquire!.y, 9);
      expect(at(12).fountain).toBeNull();
      // A clear window (>= 4 beats) where the whole diagram is acquired, every reticle is up and the
      // crisis has not started draining
      let run = 0;
      let best = 0;
      for (let b = 0.25; b < segBeats - 2; b += 0.25) {
        const f = at(b);
        const allUp = f.zoneAnchors.length >= 10 && f.zoneAnchors.every((a) => a.alpha >= 0.35);
        const clear = f.acquire === null && allUp && f.wholes[0].flareEnv < 0.05;
        run = clear ? run + 0.25 : 0;
        best = Math.max(best, run);
      }
      expect(best).toBeGreaterThanOrEqual(4);
    }
  });
  it("ramps tracking up gently on emergence, even for the structures nearest the singularity", () => {
    const A = 16 / 9;
    const N = LOOP_FRAMES;
    const scene = new BloomScene(0);
    for (const seg of [1, 2]) {
      const at = (beat: number) => {
        const tt = SEG_BOUNDS[seg] + beat / LOOP_BEATS;
        return scene.buildFrame(tt, Math.round(tt * N), A, 1, false);
      };
      // Strongest structure visible straight away, the rest still fading in over two beats
      expect(at(0.1).acquire!.gain).toBeGreaterThanOrEqual(0.02);
      expect(at(0.25).acquire!.gain).toBeLessThan(0.3);
      const g125 = at(1.25).acquire!.gain;
      expect(g125).toBeGreaterThan(0.5);
      expect(g125).toBeLessThan(0.95);
      expect(at(2.05).acquire!.gain).toBe(1);
      let prev = 0;
      for (let b = 0.1; b < 3.0; b += 0.1) {
        const gn = at(b).acquire!.gain;
        expect(gn).toBeGreaterThanOrEqual(prev);
        prev = gn;
      }
    }
  });
  it("keeps the dive moving into the blackout: a short pinch, then a punch-through that rushes to landing", () => {
    // A long pinch crushes the cloud to a dot and a late, weak punch leaves it near-motionless for the
    // final frames (reads as a freeze). The punch-through must own at least half the dive and accelerate.
    const A = 16 / 9;
    const N = LOOP_FRAMES;
    const scene = new BloomScene(0);
    for (let seg = 0; seg < 3; seg++) {
      const span = SEG_BOUNDS[seg + 1] - SEG_BOUNDS[seg];
      const kLaunch = Math.floor((SEG_BOUNDS[seg] + SEG_HOLDS[seg] * span) * N);
      const zr: number[] = [];
      for (let k = kLaunch; k < Math.ceil(SEG_BOUNDS[seg + 1] * N - 1e-9); k++) {
        const w = scene.buildFrame(k / N, k, A, 1, false).wormhole;
        if (w && w.kind === "dive") zr.push(w.zoomRatio);
      }
      const pinch = zr.filter((z) => z < 1).length;
      const punch = zr.filter((z) => z > 1).length;
      expect(pinch).toBeGreaterThan(0);
      expect(punch).toBeGreaterThanOrEqual(pinch);
      for (let i = zr.length - punch + 1; i < zr.length; i++) expect(zr[i]).toBeGreaterThan(zr[i - 1]);
    }
  });
  it("always has an active zone whose reticle is visible, except at startup", () => {
    const A = 16 / 9;
    const N = LOOP_FRAMES;
    const scene = new BloomScene(0);
    const segOf = (t: number) => (t < SEG_BOUNDS[1] ? 0 : t < SEG_BOUNDS[2] ? 1 : 2);
    for (let k = 0; k < N; k++) {
      const t = k / N;
      const f = scene.buildFrame(t, k, A, 1, false);
      const act = f.zoneAnchors.filter((a) => a.active);
      expect(act.length).toBeGreaterThan(0);
      expect(new Set(act.map((a) => a.zone)).size).toBe(1);
      // Worst-case telemetry (nothing settled yet) and whatever state the overlay is in
      const zones = f.zoneAnchors.map((anchor) => ({ anchor, resolved: 0, coverage: 0, flying: 0 }));
      const shown = resolveReticles(zones, A, 0, k, f.signalGain, overlayLocked(f));
      expect(shown.some((r) => r.anchor.active && r.reticle.zoneLabel !== null)).toBe(true);
      // While the overlay is unlocked (quench, gain ramp, punch-through) only the active zone shows
      if (!overlayLocked(f)) expect(shown.every((r) => r.anchor.active)).toBe(true);
      // Which zone: the dive target while diving, the zone we came through after landing, then the new target
      const seg = segOf(t);
      if (f.wormhole?.kind === "dive") expect(act[0].zone).toBe(ROUTE[seg]);
      else {
        // The reticle follows the crisis once it becomes visible on the new target
        const lvl = f.zoneAnchors.find((a) => a.zone === ROUTE[seg] && !a.diveTarget)?.activeLevel ?? 0;
        expect(Number.isFinite(ACTIVE_FOLLOW_LEVEL)).toBe(true);
        if (lvl < ACTIVE_FOLLOW_LEVEL - 0.01) expect(act[0].zone).toBe(ROUTE[(seg + 2) % 3]);
        else if (lvl > ACTIVE_FOLLOW_LEVEL + 0.01) expect(act[0].zone).toBe(ROUTE[seg]);
      }
    }
    // Startup: no active zone while the rig is still locking on
    const boot = scene.buildFrame(1.0 / LOOP_SECONDS, 30, A, 0, true);
    expect(boot.inBoot).toBe(true);
    expect(boot.zoneAnchors.some((a) => a.active)).toBe(false);
  });
  it("emerges near centre on the exit zone", () => {
    const A = 16 / 9;
    const N = LOOP_FRAMES;
    const lay = new Layout(A);
    const scene = new BloomScene(0);
    const mapWhole = (ops: readonly XfOp[], p: readonly [number, number]) =>
      ops.reduce<[number, number]>((q, op) => applyXfOp(op, q[0], q[1]), [p[0], p[1]]);
    for (const seg of [1, 2]) {
      const zone = ROUTE[seg - 1];
      const off = (beat: number) => {
        const tt = SEG_BOUNDS[seg] + beat / LOOP_BEATS;
        const f = scene.buildFrame(tt, Math.round(tt * N), A, 1, false);
        const c = f.cameraOp;
        const zc = mapWhole(f.wholes[0].ops, lay.pos[zone]);
        return Math.hypot(c.m00 * zc[0] + c.m01 * zc[1] + c.tx - 0.5 * A, c.m10 * zc[0] + c.m11 * zc[1] + c.ty - 0.5);
      };
      // The tracker is seeded on the exit zone, where the landing flow put the particle mass
      for (let b = 0.05; b <= 0.3; b += 0.05) expect(off(b)).toBeLessThan(0.15); // near centre, not pinned
    }
  });
  it("never goes black at a landing", () => {
    // Black = no display gain, or tracking too weak for even full-priority structure to clear the
    // swarm's VISIBLE (0.02) threshold, so nothing is drawn.
    const A = 16 / 9;
    const N = LOOP_FRAMES;
    const scene = new BloomScene(0);
    for (const seg of [0, 1, 2]) {
      const kLand = Math.ceil(SEG_BOUNDS[seg] * N - 1e-9);
      let black = 0;
      for (let k = kLand; k < kLand + 30; k++) {
        const f = scene.buildFrame(k / N, k, A, 1, false);
        const tracking = f.acquire ? f.acquire.gain : 1;
        if (f.signalGain <= 0 || tracking < 0.02) black++;
      }
      expect(black).toBe(0);
    }
  });
  it("marks the active zone with a double box, every other reticle single", () => {
    const A = 16 / 9;
    const scene = new BloomScene(0);
    for (const t of [0.05, 0.3, 0.6, 0.9]) {
      const k = Math.round(t * LOOP_FRAMES);
      const f = scene.buildFrame(t, k, A, 1, false);
      const zones = f.zoneAnchors.map((anchor) => ({ anchor, resolved: 400, coverage: 0.9, flying: 0 }));
      const shown = resolveReticles(zones, A, 0, k, f.signalGain, overlayLocked(f));
      expect(shown.some((r) => r.anchor.active)).toBe(true);
      for (const r of shown) expect(r.reticle.double).toBe(Boolean(r.anchor.active));
    }
  });
  it("runs the crisis on the active zone: the exit zone first, then the new target after the handover", () => {
    const A = 16 / 9;
    const N = LOOP_FRAMES;
    const lay = new Layout(A);
    const scene = new BloomScene(0);
    const mapWhole = (ops: readonly XfOp[], p: readonly [number, number]) =>
      ops.reduce<[number, number]>((q, op) => applyXfOp(op, q[0], q[1]), [p[0], p[1]]);
    const curInto = (z: number) => SYZYGIES.findIndex((s) => current(s) === z);
    for (const seg of [1, 2]) {
      const exit = ROUTE[seg - 1];
      const target = ROUTE[seg];
      const segBeats = (SEG_BOUNDS[seg + 1] - SEG_BOUNDS[seg]) * LOOP_BEATS;
      const h0 = CRISIS_HANDOVER_FRAC * segBeats;
      const at = (beat: number) => {
        const tt = SEG_BOUNDS[seg] + beat / LOOP_BEATS;
        return scene.buildFrame(tt, Math.round(tt * N), A, 1, false);
      };
      const check = (beat: number, crisis: number, calm: number) => {
        const f = at(beat);
        const root = f.wholes[0];
        const pc = mapWhole(root.ops, lay.pos[crisis]);
        expect(f.targetPull).not.toBeNull();
        expect(Math.hypot(f.targetPull!.x - pc[0], f.targetPull!.y - pc[1])).toBeLessThan(1e-6);
        expect(root.zoneLums[crisis]).toBeGreaterThan(root.zoneLums[calm]);
        expect(root.currentFlare[curInto(crisis)]).toBeCloseTo(1, 6);
        expect(root.currentFlare[curInto(calm)]).toBeCloseTo(0, 6);
        const lvl = (z: number) => f.zoneAnchors.find((a) => a.zone === z && !a.diveTarget)?.activeLevel ?? 0;
        expect(lvl(crisis)).toBeGreaterThan(0);
        expect(lvl(calm)).toBe(0);
      };
      check(10, exit, target);
      check(h0 - 0.5, exit, target);
      check(h0 + CRISIS_HANDOVER_BEATS + 0.25, target, exit);
      // The reticle trails the handover: still on the exit zone as the crossfade starts...
      expect(at(h0 + 0.1).zoneAnchors.find((a) => a.active)?.zone).toBe(exit);
      // ...and on the target once its crisis is visible there
      expect(at(h0 + CRISIS_HANDOVER_BEATS + 1.0).zoneAnchors.find((a) => a.active)?.zone).toBe(target);
      // Mid-crossfade the suction glides between the two
      const mid = at(h0 + CRISIS_HANDOVER_BEATS / 2);
      const pe = mapWhole(mid.wholes[0].ops, lay.pos[exit]);
      const pt = mapWhole(mid.wholes[0].ops, lay.pos[target]);
      const span = Math.hypot(pt[0] - pe[0], pt[1] - pe[1]);
      expect(Math.hypot(mid.targetPull!.x - pe[0], mid.targetPull!.y - pe[1])).toBeLessThan(0.9 * span);
      expect(Math.hypot(mid.targetPull!.x - pt[0], mid.targetPull!.y - pt[1])).toBeLessThan(0.9 * span);
    }
  });

  it("drives the camera purely from the swarm tracker after landing (no forced pans)", () => {
    const A = 16 / 9;
    const N = LOOP_FRAMES;
    const scene = new BloomScene(0);
    const seg = 1;
    const segBeats = (SEG_BOUNDS[seg + 1] - SEG_BOUNDS[seg]) * LOOP_BEATS;
    // Near the layout centre, so the chamber-wall guard (a legitimate physical limit under roll) stays out of it
    const tracked: [number, number] = [0.5 * A + 0.02, 0.5 - 0.01];
    for (let b = 0.5; b < CRISIS_HANDOVER_FRAC * segBeats; b += 0.5) {
      const tt = SEG_BOUNDS[seg] + b / LOOP_BEATS;
      const k = Math.round(tt * N);
      const f = scene.buildFrame(tt, k, A, 1, false, undefined, 0, tracked);
      const ci = f.cameraInv; // screen -> chamber: the screen centre sits on the tracked mass, give or take
      const sx = 0.5 * A; //    only the camera's idle wander (no other forced pan)
      const sy = 0.5;
      const ex = ci.m00 * sx + ci.m01 * sy + ci.tx - tracked[0];
      const ey = ci.m10 * sx + ci.m11 * sy + ci.ty - tracked[1];
      expect(Math.hypot(ex, ey)).toBeLessThanOrEqual(CAMERA_WANDER * Math.SQRT2 + 1e-9);
    }
  });
  it("drives a heavy, inertial camera with a gentle rotational drift", () => {
    // Heavy: a sudden shift in the swarm's mass takes >= 1.5 s to half-cover, with no overshoot
    const kf = new KalmanTracker2D(0, 0, CAMERA_Q_ACC, CAMERA_R_MEAS);
    let t50 = -1;
    let peak = 0;
    for (let i = 1; i <= 300; i++) {
      const [x] = kf.update(1, 0, 1 / 30);
      peak = Math.max(peak, x);
      if (t50 < 0 && x >= 0.5) t50 = i / 30;
    }
    expect(t50).toBeGreaterThanOrEqual(1.5);
    expect(peak).toBeLessThanOrEqual(1.01);
    // Drift: the slow whole-loop twist reaches beyond 6.3 degrees, and is exactly 0 at the seam
    const scene = new BloomScene(0);
    let maxTwist = 0;
    for (let k = 0; k < LOOP_FRAMES; k += 3) maxTwist = Math.max(maxTwist, Math.abs(scene.cameraAngle(k / LOOP_FRAMES)));
    expect(maxTwist).toBeGreaterThan((6.3 * Math.PI) / 180);
    expect(Math.abs(wrapPi(scene.cameraAngle(0) - scene.cameraAngle(1 - 1e-9)))).toBeLessThan(1e-6); // seamless mod 2 pi
  });
  it("keeps camera momentum through landings and never collapses the swarm to a point", () => {
    // Moving the tracker onto the landed mass keeps its momentum exactly
    const kfA = new KalmanTracker2D(0, 0, CAMERA_Q_ACC, CAMERA_R_MEAS);
    const kfB = new KalmanTracker2D(0, 0, CAMERA_Q_ACC, CAMERA_R_MEAS);
    for (let i = 0; i < 60; i++) {
      kfA.update(i / 60, 0, 1 / 30);
      kfB.update(i / 60, 0, 1 / 30);
    }
    kfB.moveTo(0.3, -0.2);
    const a0 = kfA.position;
    const a1 = kfA.predict(1 / 30);
    const b1 = kfB.predict(1 / 30);
    expect(b1[0] - 0.3).toBeCloseTo(a1[0] - a0[0], 12);
    expect(a1[0] - a0[0]).toBeGreaterThan(0); // and it was moving
    const A = 16 / 9;
    const N = LOOP_FRAMES;
    const scene = new BloomScene(0);
    for (const seg of [1, 2]) {
      // Emergence starts from a partly open diagram, not a point
      const land = SEG_BOUNDS[seg] + 0.05 / LOOP_BEATS;
      expect(scene.buildFrame(land, Math.round(land * N), A, 1, false).wholes[0].sigma).toBeGreaterThan(0.3);
      // The dive's pinch squeezes the cloud but keeps at least half its radius
      const span = SEG_BOUNDS[seg + 1] - SEG_BOUNDS[seg];
      const kL = Math.floor((SEG_BOUNDS[seg] + SEG_HOLDS[seg] * span) * N);
      let squeeze = 1;
      for (let k = kL; k < Math.ceil(SEG_BOUNDS[seg + 1] * N - 1e-9); k++) {
        const w = scene.buildFrame(k / N, k, A, 1, false).wormhole;
        if (w && w.kind === "dive" && w.zoomRatio < 1) squeeze *= w.zoomRatio;
      }
      expect(squeeze).toBeGreaterThan(0.5);
    }
  });
  it("rolls physically: the dive pumps in spin that coasts past landing, then a late servo squares up", () => {
    const scene = new BloomScene(0);
    const N = LOOP_FRAMES;
    const bpf = LOOP_BEATS / N;
    for (let seg = 0; seg < 3; seg++) {
      const segBeats = (SEG_BOUNDS[seg + 1] - SEG_BOUNDS[seg]) * LOOP_BEATS;
      const at = (b: number) => scene.cameraAlign(SEG_BOUNDS[seg] + b / LOOP_BEATS);
      const vel = (b: number) => (at(b + bpf) - at(b)) / bpf;
      const launch = SEG_HOLDS[seg] * segBeats;
      const s0 = ROLL_SERVO_FRAC * segBeats;
      // The dive pumps in angular momentum, which carries through the landing, except into the first
      // segment: the loop (like a cold boot) starts with the camera roll at rest
      const kickedOut = (seg + 1) % 3 !== 0;
      if (kickedOut) expect(Math.abs(vel(segBeats - 0.05))).toBeGreaterThan(0.05);
      else expect(Math.abs(vel(segBeats - 0.05))).toBeLessThan(0.01);
      if (seg !== 0) expect(Math.abs(vel(0.1))).toBeGreaterThan(0.05);
      else expect(Math.abs(vel(0.1))).toBeLessThan(0.01);
      // Free coast until late in the segment: friction only, so the spin just bleeds away
      let prevSpeed = Infinity;
      for (let b = 0.3; b < s0 - 0.5; b += 0.25) {
        const sp = Math.abs(vel(b));
        expect(sp).toBeLessThanOrEqual(prevSpeed + 1e-9);
        prevSpeed = sp;
      }
      // The late servo has squared the camera to this world's stage (mod 2 pi) before the next dive
      expect(Math.abs(wrapPi(at(launch - 0.3) - scene.alignTarget()))).toBeLessThan(0.01);
    }
    // (Torque is continuous by construction: sin-shaped dive torque, smoothstep servo engage/release.
    //  How hard the kick is, is a tuning choice, so it is deliberately not pinned here.)
    // Seamless across the loop seam (orientation is mod 2 pi: the roll may wind whole turns)
    expect(Math.abs(wrapPi(scene.cameraAlign(0) - scene.cameraAlign(1 - 1e-9)))).toBeLessThan(1e-3);
  });

  it("servos orientation mod 2 pi: never unwinds rotation the dive put in", () => {
    for (const want of [0, 0.25, -0.4]) {
      for (let a = -9; a <= 9; a += 0.37) {
        const tg = servoTarget(a, want);
        expect(Math.abs(tg - a)).toBeLessThanOrEqual(Math.PI + 1e-9); // nearest equivalent orientation
        expect(Math.abs(wrapPi(tg - want))).toBeLessThan(1e-9); // ...that is the target, mod 2 pi
      }
    }
  });
});
