// WebGPU Swarm Step 5: Tracking-loss bursts, motion + swirl integration, display grid scatter,
// and workgroup-reduced atomic telemetry (cuts global atomic contention by ~256x on Intel Arc).

struct StepUniforms {
  w: u32,
  h: u32,
  particleCount: u32,
  useTracked: u32,
  captureWhorl: u32,
  anchorCount: u32,
  loseTrigger: u32,
  seed: u32,
  t: f32,
  vMin: f32,
  whorl: f32,
  closeBlend: f32,
  losePickHash: f32,
  loseRadius: f32,
  loseBurst: f32,
  loseSpin: f32,
  shadeMode: u32, // 0=1bit, 1=particle, 2=particle-fly, 3=1bit-fly, 4=mono, 5=wide, 6=density (3x3 translucent), 7=density-crisp (1-cell translucent)
  shockY: f32,
  shockX: f32,
  shockNonce: u32,
  loseFrames: f32,
  bootReveal: f32,
  pullY: f32,
  pullX: f32,
  pullStrength: f32,
  overscan: f32,
  wormholeY: f32,
  wormholeX: f32,
  wormholeZoom: f32,
  wormholeRot: f32,
  wormholePrevY: f32,
  wormholePrevX: f32,
  wormholeMode: u32, // 0 = dive (pinch / punch-through), 1 = carry (rigid, with the unfurling geometry)
  _padM: u32,
  fountainOn: u32,   // 1 while tracking is acquired after landing
  fountainY: f32,
  fountainX: f32,
  speedScale: f32,  // per-segment regime flight speed
  quantumSmear: f32, // superposition spread of unobserved particles (cells); 0 = classical
  kickImpulse: f32,  // kick-locked acoustic perturbation impulse (cells/frame); 0 outside kick onset
};

struct ZoneAnchorGpu {
  x: f32,
  y: f32,
  r: f32,
  w: f32, // observation weight: 1 where the detector drew this zone's reticle last frame
};

@group(0) @binding(0) var<uniform> u: StepUniforms;
@group(0) @binding(1) var<storage, read> prio: array<f32>;
@group(0) @binding(2) var<storage, read_write> pos: array<vec4<f32>>;       // xy=pos, zw=closeTargetPos
@group(0) @binding(3) var<storage, read_write> tgt: array<i32>;
@group(0) @binding(4) var<storage, read_write> lostState: array<vec4<f32>>; // xy=lostVel, z=isLost
@group(0) @binding(5) var<storage, read> params: array<vec4<f32>>;          // x=vMax, y=ease, z=curl
@group(0) @binding(6) var<storage, read_write> displayGrid: array<atomic<u32>>;
@group(0) @binding(7) var<storage, read_write> telemetry: array<atomic<u32>>;
@group(0) @binding(8) var<uniform> anchors: array<ZoneAnchorGpu, 32>;

const VISIBLE: f32 = 0.02;
const TRACK_R: f32 = 4.0;
const CAPTURE_R: f32 = 16.0;
const TWO_PI: f32 = 6.28318530718;
const FLY_FLAG: u32 = 0x100u;
const QUANTUM_STATES: u32 = 3u; // mirrors config.ts
const QUANTUM_OBSERVE_SOFT: f32 = 0.4; // mirrors config.ts
const QUANTUM_GROUND: f32 = 0.6; // mirrors config.ts
const QUANTUM_BOUND: f32 = 0.35; // mirrors config.ts

var<workgroup> wgTel: array<atomic<u32>, 75>;

fn hash01(a: u32, b: u32, c: u32) -> f32 {
  var h: u32 = 2166136261u;
  h = (h ^ a) * 16777619u;
  h = (h ^ b) * 16777619u;
  h = (h ^ c) * 16777619u;
  h = h ^ (h >> 15u);
  h = h * 2246822519u;
  h = h ^ (h >> 13u);
  return f32(h) / 4294967296.0;
}

fn swirlAt(p: vec2<f32>) -> f32 {
  let yn = p.x / f32(u.h);
  let xn = p.y / f32(u.w);
  let ph = TWO_PI * u.t;
  let f = sin(TWO_PI * (1.3 * xn + 0.4 * yn) + ph)
        + sin(TWO_PI * (-0.5 * xn + 1.7 * yn) - 2.0 * ph)
        + sin(TWO_PI * (2.1 * xn - 1.1 * yn) + 3.0 * ph);
  return tanh(1.2 * f);
}

@compute @workgroup_size(256)
fn clear_display(@builtin(global_invocation_id) gid: vec3<u32>) {
  let c = gid.x;
  if (c < u.w * u.h) {
    atomicStore(&displayGrid[c], 0u);
  }
  if (c < 80u) {
    atomicStore(&telemetry[c], 0u);
  }
}

@compute @workgroup_size(1)
fn pick_lose_centre() {
  if (u.loseTrigger != 1u) {
    return;
  }
  let start = u32(u.losePickHash * f32(u.particleCount)) % u.particleCount;
  let stride: u32 = 97u;
  for (var step: u32 = 0u; step < 2048u; step = step + 1u) {
    let i = (start + step * stride) % u.particleCount;
    let c = tgt[i];
    if (c >= 0 && prio[u32(c)] > 0.5) {
      let p = pos[i].xy;
      atomicStore(&telemetry[68], u32(max(0.0, p.x * 16.0)));
      atomicStore(&telemetry[69], u32(max(0.0, p.y * 16.0)));
      atomicStore(&telemetry[70], 1u);
      return;
    }
  }
}

@compute @workgroup_size(256)
fn apply_lose(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= u.particleCount || u.loseTrigger == 0u) {
    return;
  }

  // Mode 2: Global rig shock ("door slam") — pumps phonon + acoustic shear energy across the whole chamber.
  if (u.loseTrigger == 2u) {
    let ls = lostState[i];
    let alreadyLost = ls.z >= 0.5;
    if (tgt[i] < 0 && !alreadyLost) {
      return;
    }
    let sKey = u.seed ^ u.shockNonce;
    if (!alreadyLost && hash01(sKey, i, 709u) > 0.94) {
      return;
    }
    let d = pos[i].xy - vec2<f32>(u.shockY, u.shockX);
    let r = length(d);
    let out = select(vec2<f32>(1.0, 0.0), d / r, r > 1e-4);
    let tanVec = vec2<f32>(-out.y, out.x);
    let ang = TWO_PI * hash01(sKey, i, 703u);
    let thermal = 2.5 + 8.5 * hash01(sKey, i, 704u);
    let refDist = max(1.0, 0.2 * f32(u.h));
    let waveAmp = (0.7 + 0.6 * cos(r * 0.045)) * (1.0 + 1.4 / (1.0 + r / refDist));
    let kick = u.loseBurst * (
      vec2<f32>(sin(ang), cos(ang)) * thermal +
      waveAmp * (out * 4.5 + u.loseSpin * tanVec * 6.5)
    );
    let newVel = select(kick, ls.xy + kick * 0.7, alreadyLost);
    let dur = max(4.0, u.loseFrames * (0.25 + 1.35 * hash01(sKey, i, 708u)));
    lostState[i] = vec4<f32>(newVel.x, newVel.y, max(ls.z, dur), 0.0);
    tgt[i] = -1;
    return;
  }

  // Mode 1: Localized autonomous tracking loss.
  if (atomicLoad(&telemetry[70]) == 0u || tgt[i] < 0) {
    return;
  }
  let cy = f32(atomicLoad(&telemetry[68])) / 16.0;
  let cx = f32(atomicLoad(&telemetry[69])) / 16.0;
  let d = pos[i].xy - vec2<f32>(cy, cx);
  let r = length(d);
  if (r >= u.loseRadius) {
    return;
  }
  let out = d / max(r, 1e-6);
  let tanVec = vec2<f32>(-out.y, out.x);
  let a = 0.5 + 2.0 * hash01(u.seed, i, 701u);
  let b = 1.5 + 2.5 * hash01(u.seed, i, 702u);
  let vel = u.loseBurst * (out * a + u.loseSpin * tanVec * b);
  let dur = max(2.0, u.loseFrames * (0.5 + 0.9 * hash01(u.seed, i, 708u)));
  lostState[i] = vec4<f32>(vel.x, vel.y, dur, 0.0);
  tgt[i] = -1;
}

fn splatDensitySoft(cy: i32, cx: i32, scale: u32) {
  let ih = i32(u.h);
  let iw = i32(u.w);
  for (var dy: i32 = -1; dy <= 1; dy = dy + 1) {
    let py = cy + dy;
    if (py < 0 || py >= ih) { continue; }
    for (var dx: i32 = -1; dx <= 1; dx = dx + 1) {
      let px = cx + dx;
      if (px < 0 || px >= iw) { continue; }
      let r2 = dx * dx + dy * dy;
      var w: u32 = 20u;
      if (r2 == 0) {
        w = 720u;
      } else if (r2 == 1) {
        w = 85u;
      }
      atomicAdd(&displayGrid[u32(py) * u.w + u32(px)], (w * scale) / 100u);
    }
  }
}

@compute @workgroup_size(256)
fn step_and_scatter(
  @builtin(global_invocation_id) gid: vec3<u32>,
  @builtin(local_invocation_id) lid: vec3<u32>,
) {
  if (lid.x < 75u) {
    atomicStore(&wgTel[lid.x], 0u);
  }
  workgroupBarrier();

  let i = gid.x;
  if (i < u.particleCount) {
    let pRec = pos[i];
    var p = pRec.xy;
    let tankMin = vec2<f32>(-0.5 * f32(u.h), -0.5 * f32(u.w));
    let tankMax = vec2<f32>(1.5 * f32(u.h), 1.5 * f32(u.w));

    // Recover any non-finite / NaN position immediately so a particle can never vanish permanently.
    if (!(p.x >= tankMin.x && p.x <= tankMax.x && p.y >= tankMin.y && p.y <= tankMax.y)) {
      let fb0 = u32(u.t * 1440.0);
      p = vec2<f32>(
        hash01(u.seed ^ fb0, i, 931u) * f32(u.h),
        hash01(u.seed ^ fb0, i, 932u) * f32(u.w),
      );
      tgt[i] = -1;
      lostState[i] = vec4<f32>(0.0, 0.0, 0.0, 0.0);
      pos[i] = vec4<f32>(p.x, p.y, pRec.z, pRec.w);
    }

    // Two-phase singularity transit during the 1-beat dive:
    // Phase A (wormholeZoom < 1.0): final violent inward pinch crushes the cloud into a pinpoint.
    // Phase B (wormholeZoom > 1.0001): camera punches THROUGH the singularity — outer shell whips
    // radially past the viewport edges (and wraps straight back into the inner core) while the dense
    // inner core stays concentrated well within the frame ready to relax out on Beat 1.
    let wCenter = vec2<f32>(u.wormholeY, u.wormholeX);
    let wPrev = vec2<f32>(u.wormholePrevY, u.wormholePrevX);
    if (abs(u.wormholeZoom - 1.0) > 0.0001 || abs(u.wormholeRot) > 0.0001 ||
        any(abs(wCenter - wPrev) > vec2<f32>(0.0001))) {
      // Exact frame-to-frame map of the moving singularity: wPrev -> wCenter, so the dense mass rides it.
      let rel = p - wPrev;
      let cr = cos(u.wormholeRot);
      let sr = sin(u.wormholeRot);
      let rotRel = vec2<f32>(cr * rel.x + sr * rel.y, -sr * rel.x + cr * rel.y);
      if (u.wormholeMode == 1u) {
        // Carry: ride the unfurling diagram exactly, keeping each particle's tracking state
        p = clamp(wCenter + rotRel * u.wormholeZoom, tankMin, tankMax);
      } else if (u.wormholeZoom > 1.0001) {
        let passLayer = hash01(u.seed, i, 927u);
        let rDist = length(rel);
        let isOuterShell = passLayer < 0.48 || rDist > 0.055 * f32(u.h);
        let warpZ = select(
          1.0 + (u.wormholeZoom - 1.0) * 0.22,
          mix(u.wormholeZoom, 1.0 + (u.wormholeZoom - 1.0) * 1.45, passLayer),
          isOuterShell,
        );
        p = wCenter + rotRel * warpZ;
        let visLimY = 0.34 * f32(u.h);
        let visLimX = 0.34 * f32(u.w);
        let inPassRim =
          abs(p.x - wCenter.x) <= visLimY &&
          abs(p.y - wCenter.y) <= visLimX &&
          p.x >= 2.0 &&
          p.x <= f32(u.h) - 2.0 &&
          p.y >= 2.0 &&
          p.y <= f32(u.w) - 2.0;
        if (!inPassRim) {
          let fb = u32(u.t * 1440.0);
          let ang = TWO_PI * hash01(u.seed ^ fb, i, 921u);
          let rad = sqrt(hash01(u.seed ^ fb, i, 922u)) * 0.14 * f32(u.h);
          let spawn = wCenter + vec2<f32>(sin(ang) * rad, cos(ang) * rad);
          p = clamp(spawn, vec2<f32>(2.0, 2.0), vec2<f32>(f32(u.h) - 2.0, f32(u.w) - 2.0));
          tgt[i] = -1;
        }
        // Release gravitational trap on pass-through so particles relax outward onto the fresh diagram on Beat 1
        lostState[i] = vec4<f32>(0.0, 0.0, 0.0, 0.0);
      } else {
        p = clamp(wCenter + rotRel * u.wormholeZoom, tankMin, tankMax);
        let prevLs = lostState[i];
        lostState[i] = vec4<f32>(prevLs.x * 0.72, prevLs.y * 0.72, prevLs.z, 0.0);
      }
      pos[i] = vec4<f32>(p.x, p.y, pRec.z, pRec.w);
    }

    // Post-landing fountain: idle particles (not aimed at visible structure, not lost) wait at the
    // singularity, so as the acquisition front recruits them they spray outward from it.
    if (u.fountainOn == 1u) {
      let fc = tgt[i];
      let fAimed = fc >= 0 && prio[u32(max(0, fc))] > VISIBLE;
      if (!fAimed && lostState[i].z < 0.5) {
        let fb = u32(u.t * 1440.0);
        let fAng = TWO_PI * hash01(u.seed ^ fb, i, 941u);
        let fRad = 1.5 * sqrt(hash01(u.seed ^ fb, i, 942u));
        p = clamp(
          vec2<f32>(u.fountainY, u.fountainX) + vec2<f32>(sin(fAng), cos(fAng)) * fRad,
          vec2<f32>(0.0, 0.0),
          vec2<f32>(f32(u.h) - 1.0, f32(u.w) - 1.0),
        );
        pos[i] = vec4<f32>(p.x, p.y, pRec.z, pRec.w);
      }
    }

    let before = p;
    let ls = lostState[i];
    let isLost = ls.z >= 0.5;

    if (isLost) {
      var v = ls.xy;
      let a = 0.25 * swirlAt(p);
      let ca = cos(a);
      let sa = sin(a);
      v = vec2<f32>(ca * v.x - sa * v.y, sa * v.x + ca * v.y) * 0.91;
      var remDur = ls.z;
      if (u.pullStrength > 0.01) {
        let pClamped = clamp(u.pullStrength, 0.0, 1.0);
        let pinch = clamp((pClamped - 0.55) / 0.45, 0.0, 1.0);
        let toTgt = vec2<f32>(u.pullY, u.pullX) - p;
        let tDist = length(toTgt);
        // Gravitational core shrinks from the capsule rim (0.036h) down to a razor-tight singularity (0.008h)
        let coreR = mix(0.036, 0.008, pinch * pinch) * f32(u.h);
        if (tDist > coreR) {
          let inDir = toTgt / tDist;
          let tanDir = vec2<f32>(-inDir.y, inDir.x);
          // Damp outward radial velocity so particles cannot slingshot back out of the gravity well
          let vRad = dot(v, inDir);
          if (vRad < 0.0) {
            v = v - inDir * vRad * (0.45 * pClamped);
          }
          let accel = (2.2 + 7.4 * pClamped) * pClamped;
          let radW = mix(0.90, 0.96, pinch);
          let tanW = mix(0.36, 0.22, pinch);
          v = v + (inDir * radW + tanDir * tanW) * accel;
          if (pClamped > 0.55) {
            remDur = max(remDur, 8.0);
          }
        } else {
          if (pinch > 0.12) {
            // Trap incoming cloud inside the tight spinning singularity instead of releasing back to outer zones
            let inDir = select(vec2<f32>(0.0, 0.0), toTgt / max(tDist, 1e-4), tDist > 1e-3);
            let tanDir = vec2<f32>(-inDir.y, inDir.x);
            v = v * mix(0.50, 0.30, pinch) + (inDir * 0.55 + tanDir * 0.75) * (0.4 + 0.85 * pinch);
            remDur = max(remDur, 6.0);
          } else {
            v = v * 0.50;
            remDur = min(remDur, 2.0);
          }
        }
      }
      lostState[i] = vec4<f32>(v.x, v.y, remDur, 0.0);
      // Larger containment tank: particles drift freely past the viewport edges instead of piling on borders.
      p = clamp(p + v, tankMin, tankMax);
      pos[i] = vec4<f32>(p.x, p.y, pRec.z, pRec.w);
    } else {
      // Smooth ballistic momentum carry-over: residual shock velocity bleeds gently into steering
      var resV = ls.xy;
      var resSpd = length(resV);
      if (resSpd > 0.05) {
        let ra = 0.18 * swirlAt(p);
        let rca = cos(ra);
        let rsa = sin(ra);
        resV = vec2<f32>(rca * resV.x - rsa * resV.y, rsa * resV.x + rca * resV.y) * 0.86;
        lostState[i] = vec4<f32>(resV.x, resV.y, 0.0, 0.0);
        resSpd = length(resV);
      } else if (resSpd > 0.0) {
        resV = vec2<f32>(0.0, 0.0);
        resSpd = 0.0;
        lostState[i] = vec4<f32>(0.0, 0.0, 0.0, 0.0);
      }

      // Kick-locked acoustic perturbation: jolts particles radially + along the swirl field on kick
      // onset frames (scaled by the 32-bar LFO; 0 when flicker/flashing is off or during dives/fountain).
      if (u.kickImpulse > 0.01 && u.fountainOn == 0u && abs(u.wormholeZoom - 1.0) <= 0.0001) {
        let kickBucket = u32(u.t * 1440.0);
        let kd = p - vec2<f32>(0.5 * f32(u.h), 0.5 * f32(u.w));
        let kr = length(kd);
        let kOut = select(vec2<f32>(1.0, 0.0), kd / kr, kr > 1e-4);
        let kTan = vec2<f32>(-kOut.y, kOut.x);
        let kAng = TWO_PI * hash01(u.seed ^ kickBucket, i, 731u);
        let kRnd = 0.45 + 0.85 * hash01(u.seed ^ kickBucket, i, 732u);
        let kJolt = u.kickImpulse * (
          vec2<f32>(sin(kAng), cos(kAng)) * kRnd +
          kOut * 0.55 +
          kTan * (0.45 * swirlAt(p))
        );
        resV = resV + kJolt;
        resSpd = length(resV);
        let detachProb = clamp(u.kickImpulse * 0.025, 0.0, 0.035);
        if (tgt[i] >= 0 && hash01(u.seed ^ kickBucket, i, 733u) < detachProb) {
          let kDur = 2.0 + 2.5 * hash01(u.seed ^ kickBucket, i, 734u);
          lostState[i] = vec4<f32>(resV.x, resV.y, kDur, 0.0);
          tgt[i] = -1;
        } else {
          lostState[i] = vec4<f32>(resV.x, resV.y, 0.0, 0.0);
        }
      }

      let c = tgt[i];
      if (c >= 0) {
        let cu = u32(c);
        let dest = vec2<f32>(f32(cu / u.w), f32(cu % u.w));
        let d = dest - p;
        let dist = length(d);
        if (dist > 0.0 || resSpd > 0.0) {
          let pm = params[i]; // x=vMax, y=ease, z=curl
          let minStep = min(u.vMin, pm.x);
          var stride = select(0.0, min(clamp(pm.y * dist, minStep, pm.x), dist), dist > 0.0);
          let hasMomentum = resSpd > 0.6;
          let tracking = u.useTracked == 1u && !hasMomentum && dist <= TRACK_R;
          let capture = u.useTracked == 1u && !hasMomentum && dist > TRACK_R && dist <= CAPTURE_R;
          stride = min(stride * u.speedScale, dist);
          if (capture) {
            stride = max(stride, 0.6 * dist);
          }
          if (tracking) {
            stride = dist;
          }
          var dir = select(vec2<f32>(0.0, 0.0), d / max(dist, 1e-6), dist > 0.0);
          let baseSwirl = swirlAt(p);
          var swirlVal = baseSwirl;
          if (u.useTracked == 1u) {
            let cl = clamp(baseSwirl, -0.999, 0.999);
            let atanhVal = 0.5 * log((1.0 + cl) / (1.0 - cl));
            swirlVal = tanh(atanhVal + pm.z);
          }
          var bend = u.whorl * clamp((dist - 2.0) / 20.0, 0.0, 1.0) * swirlVal;
          if (u.useTracked == 1u) {
            if (u.captureWhorl == 1u) {
              if (capture) {
                bend = u.whorl * swirlVal * clamp((dist - TRACK_R) / CAPTURE_R, 0.0, 1.0);
              }
              if (tracking) {
                bend = 0.0;
              }
            } else if (tracking || capture) {
              bend = 0.0;
            }
          }
          if (bend != 0.0) {
            let cb = cos(bend);
            let sb = sin(bend);
            dir = vec2<f32>(cb * dir.x - sb * dir.y, sb * dir.x + cb * dir.y);
          }
          let inertia = clamp(resSpd / 4.5, 0.0, 0.85);
          var nextP = p + dir * stride * (1.0 - inertia) + resV;
          if (u.pullStrength > 0.01 && !tracking) {
            // Smooth centripetal suction on flying/streaming particles pulling them into the singularity
            let pClamped = clamp(u.pullStrength, 0.0, 1.0);
            let pinch = clamp((pClamped - 0.55) / 0.45, 0.0, 1.0);
            let toTgt = vec2<f32>(u.pullY, u.pullX) - nextP;
            let tDist = length(toTgt);
            let pullRad = 0.92 * f32(u.h);
            if (tDist > 3.0 && tDist < pullRad) {
              let falloff = (1.0 - tDist / pullRad) * pClamped;
              let inDir = toTgt / tDist;
              let tanDir = vec2<f32>(-inDir.y, inDir.x);
              let pullMag = (5.2 + 4.8 * pinch) * falloff;
              nextP = nextP + (inDir * 0.88 + tanDir * 0.30) * pullMag;
            }
          }
          p = clamp(nextP, tankMin, tankMax);
          pos[i] = vec4<f32>(p.x, p.y, pRec.z, pRec.w);
        }

        // Distance-gated peripheral tracking loss: starts early on the distant periphery (Bars 3-7)
        // while safeR protects the active node's flourishing branches, then collapses down to the
        // pinpoint singularity (0.010h) in Bar 8 so the entire cloud implodes into the capsule core.
        if (u.pullStrength > 0.01 && resSpd == 0.0) {
          let toTgt = vec2<f32>(u.pullY, u.pullX) - p;
          let tDist = length(toTgt);
          let pClamped = clamp(u.pullStrength, 0.0, 1.0);
          let pinch = clamp((pClamped - 0.58) / 0.42, 0.0, 1.0);
          let safeR = mix(0.30, 0.010, pow(pClamped, 1.25)) * f32(u.h);
          let outerR = mix(0.72, 0.30, pinch) * f32(u.h);
          if (tDist > safeR) {
            let distFrac = clamp((tDist - safeR) / max(1.0, outerR - safeR), 0.0, 1.0);
            let distExp = mix(2.0, 0.65, pinch);
            let peelProb = mix(0.55, 0.94, pinch) * pow(distFrac, distExp) * pClamped;
            let frameBucket = u32(u.t * 1440.0);
            if (hash01(u.seed ^ frameBucket, i, 811u) < peelProb) {
              let inDir = toTgt / tDist;
              let tanDir = vec2<f32>(-inDir.y, inDir.x);
              let spd = (4.8 + 8.5 * hash01(u.seed, i, 812u)) * (0.50 + 0.90 * distFrac) * pClamped;
              let vel = (inDir * 0.92 + tanDir * 0.30) * spd;
              let dur = 18.0 + 24.0 * hash01(u.seed, i, 813u);
              lostState[i] = vec4<f32>(vel.x, vel.y, dur, 0.0);
              tgt[i] = -1;
            }
          }
        }
      }
    }

    let stepLen = length(p - before);
    if (stepLen > 0.0) {
      atomicAdd(&wgTel[2], 1u);
      atomicAdd(&wgTel[3], u32(stepLen * 1000.0));
    }

    var drawPos = p;
    if (u.closeBlend > 0.0) {
      drawPos = mix(p, pRec.zw, u.closeBlend);
    }

    let c = tgt[i];
    let aimed = c >= 0 && prio[u32(max(0, c))] > VISIBLE;
    var settled = false;
    if (c >= 0) {
      let cu = u32(c);
      let dest = vec2<f32>(f32(cu / u.w), f32(cu % u.w));
      // Relax settle tolerance during fast wormhole advection to eliminate ±1-cell raster haze
      let settleR = select(0.5, 2.2, abs(u.wormholeZoom - 1.0) > 0.003);
      settled = length(dest - p) < settleR;
    }

    let pVal = select(0.0, prio[u32(max(0, c))], c >= 0);
    let revealRank = clamp(params[i].w * 0.72 + (1.0 - clamp(pVal, 0.0, 1.0)) * 0.28, 0.0, 1.0);
    let revealed = u.bootReveal >= 0.999 || revealRank <= u.bootReveal;

    let isVis = revealed && settled && aimed;
    let isFly = revealed && ((!settled && aimed) || isLost);

    if (c < 0) {
      atomicAdd(&wgTel[68], 1u);
    } else if (!aimed) {
      atomicAdd(&wgTel[71], 1u);
    }
    if (isLost) {
      atomicAdd(&wgTel[69], 1u);
    }
    if (!(drawPos.x >= 0.0 && drawPos.x < f32(u.h) && drawPos.y >= 0.0 && drawPos.y < f32(u.w))) {
      atomicAdd(&wgTel[70], 1u);
    }

    // Superposition: an unobserved particle is drawn at one of QUANTUM_STATES candidate cells around it,
    // a different one each frame; inside a drawn reticle (anchor .w = observed) it collapses to its
    // true cell. Only the drawn cell moves: tracking, telemetry and the centroid keep drawPos.
    var sp = drawPos;
    if (u.quantumSmear > 0.0) {
      let aspectQ = f32(u.w) / f32(u.h);
      let qy = (drawPos.x / f32(u.h) - 0.5) * u.overscan + 0.5;
      let qx = (drawPos.y / f32(u.w) - 0.5) * u.overscan * aspectQ + 0.5 * aspectQ;
      var obs: f32 = 0.0;
      let qCnt = min(u.anchorCount, 32u);
      for (var a: u32 = 0u; a < qCnt; a = a + 1u) {
        let anc = anchors[a];
        if (anchors[a].w <= 0.0) { continue; }
        let d = length(vec2<f32>(qx - anc.x, qy - anc.y));
        obs = max(obs, anchors[a].w * (1.0 - smoothstep(anc.r, anc.r * (1.0 + QUANTUM_OBSERVE_SOFT), d)));
      }
      // Bound (settled) particles are far more localised than free (flying) ones
      let spread = u.quantumSmear * (1.0 - obs) * select(1.0, QUANTUM_BOUND, isVis);
      let frameKey = bitcast<u32>(u.t);
      let roll = hash01(i, frameKey, 23u);
      // Ground state: most frames the particle is drawn home, so fine structure reads through
      if (spread > 0.05 && roll >= QUANTUM_GROUND) {
        // Excited: one of QUANTUM_STATES candidate cells, chosen by the remaining probability mass
        let state = min(
          u32((roll - QUANTUM_GROUND) / (1.0 - QUANTUM_GROUND) * f32(QUANTUM_STATES)),
          QUANTUM_STATES - 1u
        );
        let oy = (hash01(i, state, 31u) * 2.0 - 1.0) * spread;
        let ox = (hash01(i, state, 37u) * 2.0 - 1.0) * spread;
        sp = drawPos + vec2<f32>(oy, ox);
      }
    }

    if (isVis) {
      atomicAdd(&wgTel[0], 1u);
      let cy = i32(round(sp.x));
      let cx = i32(round(sp.y));
      if (cy >= 0 && cy < i32(u.h) && cx >= 0 && cx < i32(u.w)) {
        let cell = u32(cy) * u.w + u32(cx);
        if (u.shadeMode == 6u) {
          splatDensitySoft(cy, cx, 100u);
        } else if (u.shadeMode == 7u) {
          atomicAdd(&displayGrid[cell], 900u);
        } else {
          let pTone = params[i].w;
          var lvl: u32;
          if (u.shadeMode == 0u || u.shadeMode == 3u) {
            lvl = 185u;
          } else if (u.shadeMode == 1u) {
            lvl = u32(70.0 + 140.0 * pTone);
          } else if (u.shadeMode == 2u) {
            lvl = u32(85.0 + 130.0 * pTone);
          } else if (u.shadeMode == 5u) {
            lvl = u32(clamp(48.0 + 207.0 * pow(max(0.0, prio[cell]), 0.72), 0.0, 255.0));
          } else {
            lvl = u32(clamp(140.0 + 115.0 * prio[cell], 0.0, 255.0));
          }
          atomicMax(&displayGrid[cell], lvl);
        }
      }
    } else if (isFly) {
      atomicAdd(&wgTel[1], 1u);
      let fy = i32(round(sp.x));
      let fx = i32(round(sp.y));
      if (fy >= 0 && fy < i32(u.h) && fx >= 0 && fx < i32(u.w)) {
        let cell = u32(fy) * u.w + u32(fx);
        if (u.shadeMode == 6u) {
          splatDensitySoft(fy, fx, 48u);
        } else if (u.shadeMode == 7u) {
          atomicAdd(&displayGrid[cell], 380u);
        } else {
          let pTone = params[i].w;
          var flyLvl: u32 = 105u;
          if (u.shadeMode == 0u) {
            flyLvl = 185u;
          } else if (u.shadeMode == 1u) {
            flyLvl = u32(70.0 + 140.0 * pTone);
          } else if (u.shadeMode == 2u) {
            flyLvl = u32(45.0 + 65.0 * pTone);
          } else if (u.shadeMode == 3u) {
            flyLvl = 95u;
          } else if (u.shadeMode == 5u) {
            flyLvl = 88u;
          }
          atomicMax(&displayGrid[cell], FLY_FLAG | flyLvl);
        }
      }
    }

    if (isVis || isFly) {
      let aspect = f32(u.w) / f32(u.h);
      let ux = clamp(drawPos.y / f32(u.w), 0.0, 1.0);
      let uy = clamp(drawPos.x / f32(u.h), 0.0, 1.0);
      // Intensity-weighted (prio^2) center of mass so the live swarm centroid naturally converges
      // onto the intensifying active node without any fake camera gain multiplier.
      let wInt = max(1u, u32(clamp(pVal * pVal, 0.0, 1.0) * 32.0));
      atomicAdd(&wgTel[72u], u32(ux * 256.0) * wInt);
      atomicAdd(&wgTel[73u], u32(uy * 256.0) * wInt);
      atomicAdd(&wgTel[74u], wInt);
      let py = (drawPos.x / f32(u.h) - 0.5) * u.overscan + 0.5;
      let px = (drawPos.y / f32(u.w) - 0.5) * u.overscan * aspect + 0.5 * aspect;
      let aCnt = min(u.anchorCount, 32u);
      for (var a: u32 = 0u; a < aCnt; a = a + 1u) {
        let anc = anchors[a];
        let dx = px - anc.x;
        let dy = py - anc.y;
        let d2 = dx * dx + dy * dy;
        let r2 = anc.r * anc.r;
        let flyR = anc.r + min(anc.r, 0.08);
        if (isVis && d2 <= r2) {
          atomicAdd(&wgTel[4u + a], 1u);
        }
        if (isFly && d2 <= flyR * flyR) {
          atomicAdd(&wgTel[36u + a], 1u);
        }
      }
    }
  }

  workgroupBarrier();
  if (lid.x < 68u) {
    let val = atomicLoad(&wgTel[lid.x]);
    if (val > 0u) {
      atomicAdd(&telemetry[lid.x], val);
    }
  } else if (lid.x < 75u) {
    let val = atomicLoad(&wgTel[lid.x]);
    if (val > 0u) {
      atomicAdd(&telemetry[lid.x + 4u], val);
    }
  }
}
