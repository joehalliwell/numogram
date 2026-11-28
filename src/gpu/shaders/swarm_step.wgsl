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
  _padE: u32,
  _padF: u32,
};

struct ZoneAnchorGpu {
  x: f32,
  y: f32,
  r: f32,
  _pad: f32,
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
      var w: u32 = 18u;
      if (r2 == 0) {
        w = 280u;
      } else if (r2 == 1) {
        w = 55u;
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

    // Wormhole radial + angular advection: outer particles physically rush past you down the throat,
    // and any particle swept past the overscanned chamber rim recycles seamlessly into the emerging
    // Droste interior so the post-dive scene arrives at full density and never empties out.
    if (u.wormholeZoom > 1.0001 || abs(u.wormholeRot) > 0.0001) {
      let wCenter = vec2<f32>(u.wormholeY, u.wormholeX);
      let rel = p - wCenter;
      let cr = cos(u.wormholeRot);
      let sr = sin(u.wormholeRot);
      let rotRel = vec2<f32>(cr * rel.x + sr * rel.y, -sr * rel.x + cr * rel.y);
      p = wCenter + rotRel * u.wormholeZoom;
      let margin = 10.0;
      let inRim = p.x >= -margin && p.x <= f32(u.h) + margin && p.y >= -margin && p.y <= f32(u.w) + margin;
      if (!inRim) {
        let fb = u32(u.t * 1440.0);
        let ang = TWO_PI * hash01(u.seed ^ fb, i, 921u);
        let rad = sqrt(hash01(u.seed ^ fb, i, 922u)) * 0.32 * f32(u.h);
        let spawn = wCenter + vec2<f32>(sin(ang) * rad, cos(ang) * rad);
        p = clamp(spawn, vec2<f32>(2.0, 2.0), vec2<f32>(f32(u.h) - 2.0, f32(u.w) - 2.0));
        tgt[i] = -1;
        lostState[i] = vec4<f32>(0.0, 0.0, 0.0, 0.0);
      } else {
        p = clamp(p, tankMin, tankMax);
      }
      pos[i] = vec4<f32>(p.x, p.y, pRec.z, pRec.w);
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
      lostState[i] = vec4<f32>(v.x, v.y, ls.z, 0.0);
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
          if (u.pullStrength > 0.01) {
            let toTgt = vec2<f32>(u.pullY, u.pullX) - nextP;
            let tDist = length(toTgt);
            let pullRad = 0.72 * f32(u.h);
            if (tDist > 5.0 && tDist < pullRad) {
              let falloff = (1.0 - tDist / pullRad) * u.pullStrength;
              let inDir = toTgt / tDist;
              let tanDir = vec2<f32>(-inDir.y, inDir.x);
              let pullMag = select(0.95, 4.8, !tracking) * falloff;
              nextP = nextP + (inDir * 0.76 + tanDir * 0.55) * pullMag;
            }
          }
          p = clamp(nextP, tankMin, tankMax);
          pos[i] = vec4<f32>(p.x, p.y, pRec.z, pRec.w);
        } else if (u.pullStrength > 0.05 && resSpd == 0.0) {
          // Observable anomaly: strip strong spiraling streamers from across the chamber AND
          // boil particles right around the target zone rim so it visibly seethes before lock-on.
          let toTgt = vec2<f32>(u.pullY, u.pullX) - p;
          let tDist = length(toTgt);
          let pullRad = 0.70 * f32(u.h);
          let boilRad = 0.16 * f32(u.h);
          let frameBucket = u32(u.t * 1440.0);
          if (tDist > 3.0 && tDist < boilRad) {
            let rRoll = hash01(u.seed ^ frameBucket, i, 814u);
            if (rRoll < 0.42 * u.pullStrength) {
              let inDir = toTgt / tDist;
              let tanDir = vec2<f32>(-inDir.y, inDir.x);
              let sgn = select(-1.0, 1.0, hash01(u.seed, i, 815u) > 0.3);
              let radKick = (hash01(u.seed ^ frameBucket, i, 816u) - 0.55) * 5.5;
              let spd = (3.8 + 5.6 * hash01(u.seed, i, 817u)) * u.pullStrength;
              let vel = tanDir * (sgn * spd) + inDir * radKick;
              let dur = 7.0 + 12.0 * hash01(u.seed, i, 818u);
              lostState[i] = vec4<f32>(vel.x, vel.y, dur, 0.0);
              tgt[i] = -1;
            }
          } else if (tDist >= boilRad && tDist < pullRad) {
            let falloff = (1.0 - tDist / pullRad) * u.pullStrength;
            if (hash01(u.seed ^ frameBucket, i, 811u) < 0.34 * falloff) {
              let inDir = toTgt / tDist;
              let tanDir = vec2<f32>(-inDir.y, inDir.x);
              let spd = (4.6 + 5.2 * hash01(u.seed, i, 812u)) * (0.65 + 0.65 * falloff);
              let vel = (inDir * 0.75 + tanDir * 0.64) * spd;
              let dur = 16.0 + 16.0 * hash01(u.seed, i, 813u);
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
      let settleR = select(0.5, 2.2, u.wormholeZoom > 1.003);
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

    if (isVis) {
      atomicAdd(&wgTel[0], 1u);
      let cy = i32(round(drawPos.x));
      let cx = i32(round(drawPos.y));
      if (cy >= 0 && cy < i32(u.h) && cx >= 0 && cx < i32(u.w)) {
        let cell = u32(cy) * u.w + u32(cx);
        if (u.shadeMode == 6u) {
          splatDensitySoft(cy, cx, 100u);
        } else if (u.shadeMode == 7u) {
          atomicAdd(&displayGrid[cell], 450u);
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
      let fy = i32(round(drawPos.x));
      let fx = i32(round(drawPos.y));
      if (fy >= 0 && fy < i32(u.h) && fx >= 0 && fx < i32(u.w)) {
        let cell = u32(fy) * u.w + u32(fx);
        if (u.shadeMode == 6u) {
          splatDensitySoft(fy, fx, 80u);
        } else if (u.shadeMode == 7u) {
          atomicAdd(&displayGrid[cell], 360u);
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
