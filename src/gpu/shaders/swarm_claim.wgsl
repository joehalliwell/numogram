// WebGPU Swarm Step 2 & 3: Survival classification, far-holder marking, and parallel atomic local-claim rings.
// Storage buffers: 7 (<= 8 baseline WebGPU limit).

struct ClaimUniforms {
  w: u32,
  h: u32,
  particleCount: u32,
  useTracked: u32,
  ringPass: u32,   // 0..3 grouped distance rings within TRACK_R=4
  clearLost: u32,  // 1 when lostLeft reached 0
  frameIdx: u32,   // rotates ring probe start per particle to eliminate cardinal bias
  _pad1: u32,
};

@group(0) @binding(0) var<uniform> u: ClaimUniforms;
@group(0) @binding(1) var<storage, read> prio: array<f32>;
@group(0) @binding(2) var<storage, read> wanted: array<u32>;
@group(0) @binding(3) var<storage, read_write> cellHolder: array<atomic<i32>>;
@group(0) @binding(4) var<storage, read> pos: array<vec4<f32>>;         // xy=pos, zw=closeTargetPos
@group(0) @binding(5) var<storage, read_write> tgt: array<atomic<i32>>;
@group(0) @binding(6) var<storage, read_write> lostState: array<vec4<f32>>; // xy=lostVel, z=isLost
@group(0) @binding(7) var<storage, read_write> wasParked: array<u32>;

const VISIBLE: f32 = 0.02;
const TRACK_R: f32 = 4.0;
const FAR_BIT: i32 = 0x40000000;

@compute @workgroup_size(256)
fn classify_particles(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= u.particleCount) {
    return;
  }
  // Per-particle staggered recovery: each particle counts down its own decoherence timer naturally.
  if (lostState[i].z > 0.0) {
    lostState[i].z = max(0.0, lostState[i].z - 1.0);
  }
  wasParked[i] = 0u;

  let c = atomicLoad(&tgt[i]);
  if (c < 0) {
    return;
  }
  let cu = u32(c);
  if (wanted[cu] == 0u) {
    atomicStore(&tgt[i], -1);
    return;
  }

  let pVal = prio[cu];
  if (u.useTracked == 1u && pVal > VISIBLE) {
    let ty = f32(cu / u.w);
    let tx = f32(cu % u.w);
    let d = vec2<f32>(ty, tx) - pos[i].xy;
    if (dot(d, d) > TRACK_R * TRACK_R) {
      atomicStore(&cellHolder[cu], i32(i) | FAR_BIT);
      return;
    }
  } else if (u.useTracked == 1u && pVal <= VISIBLE && lostState[i].z < 0.5) {
    wasParked[i] = 1u;
  }
  atomicStore(&cellHolder[cu], i32(i));
}

// 49 offsets inside TRACK_R = 4 sorted by r^2:
// Pass 0: r^2 <= 1 (5 offsets: 0..4)
// Pass 1: r^2 <= 4 (8 offsets: 5..12)
// Pass 2: r^2 <= 9 (16 offsets: 13..28)
// Pass 3: r^2 <= 16 (20 offsets: 29..48)
var<private> OFFSETS: array<vec2<i32>, 49> = array<vec2<i32>, 49>(
  vec2<i32>(0, 0),
  vec2<i32>(-1, 0), vec2<i32>(1, 0), vec2<i32>(0, -1), vec2<i32>(0, 1),
  vec2<i32>(-1, -1), vec2<i32>(-1, 1), vec2<i32>(1, -1), vec2<i32>(1, 1),
  vec2<i32>(-2, 0), vec2<i32>(2, 0), vec2<i32>(0, -2), vec2<i32>(0, 2),
  vec2<i32>(-2, -1), vec2<i32>(-2, 1), vec2<i32>(2, -1), vec2<i32>(2, 1),
  vec2<i32>(-1, -2), vec2<i32>(-1, 2), vec2<i32>(1, -2), vec2<i32>(1, 2),
  vec2<i32>(-2, -2), vec2<i32>(-2, 2), vec2<i32>(2, -2), vec2<i32>(2, 2),
  vec2<i32>(-3, 0), vec2<i32>(3, 0), vec2<i32>(0, -3), vec2<i32>(0, 3),
  vec2<i32>(-3, -1), vec2<i32>(-3, 1), vec2<i32>(3, -1), vec2<i32>(3, 1),
  vec2<i32>(-1, -3), vec2<i32>(-1, 3), vec2<i32>(1, -3), vec2<i32>(1, 3),
  vec2<i32>(-3, -2), vec2<i32>(-3, 2), vec2<i32>(3, -2), vec2<i32>(3, 2),
  vec2<i32>(-2, -3), vec2<i32>(-2, 3), vec2<i32>(2, -3), vec2<i32>(2, 3),
  vec2<i32>(-4, 0), vec2<i32>(4, 0), vec2<i32>(0, -4), vec2<i32>(0, 4)
);

fn ringRange(passIdx: u32) -> vec2<u32> {
  if (passIdx == 0u) { return vec2<u32>(0u, 5u); }
  if (passIdx == 1u) { return vec2<u32>(5u, 13u); }
  if (passIdx == 2u) { return vec2<u32>(13u, 29u); }
  return vec2<u32>(29u, 49u);
}

@compute @workgroup_size(256)
fn claim_visible_ring(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= u.particleCount || u.useTracked == 0u || lostState[i].z >= 0.5) {
    return;
  }
  let curTgt = atomicLoad(&tgt[i]);
  let parked = wasParked[i] == 1u;
  if (curTgt >= 0 && !parked) {
    return;
  }

  let pxy = pos[i].xy;
  let by = i32(round(pxy.x));
  let bx = i32(round(pxy.y));
  let rng = ringRange(u.ringPass);
  let rLen = rng.y - rng.x;
  let rot = (i + u.frameIdx * 7u) % rLen;

  for (var step: u32 = 0u; step < rLen; step = step + 1u) {
    let k = rng.x + ((step + rot) % rLen);
    let off = OFFSETS[k];
    let qy = by + off.x;
    let qx = bx + off.y;
    if (qy < 0 || qy >= i32(u.h) || qx < 0 || qx >= i32(u.w)) {
      continue;
    }
    let c = u32(qy) * u.w + u32(qx);
    if (wanted[c] == 0u || prio[c] <= VISIBLE) {
      continue;
    }
    let prev = atomicLoad(&cellHolder[c]);
    let isFar = prev >= 0 && (prev & FAR_BIT) != 0;
    if (prev == -1 || isFar) {
      let res = atomicCompareExchangeWeak(&cellHolder[c], prev, i32(i));
      if (res.exchanged) {
        if (prev >= 0 && (prev & FAR_BIT) != 0) {
          let evicted = u32(prev & ~FAR_BIT);
          atomicStore(&tgt[evicted], -1);
        }
        if (parked && curTgt >= 0) {
          let _freed = atomicCompareExchangeWeak(&cellHolder[u32(curTgt)], i32(i), -1);
          wasParked[i] = 0u;
        }
        atomicStore(&tgt[i], i32(c));
        return;
      }
    }
  }
}

@compute @workgroup_size(256)
fn claim_park_ring(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= u.particleCount || u.useTracked == 0u || lostState[i].z >= 0.5) {
    return;
  }
  if (atomicLoad(&tgt[i]) >= 0) {
    return;
  }
  let pxy = pos[i].xy;
  let by = i32(round(pxy.x));
  let bx = i32(round(pxy.y));
  let rng = ringRange(u.ringPass);
  let rLen = rng.y - rng.x;
  let rot = (i + u.frameIdx * 7u) % rLen;

  for (var step: u32 = 0u; step < rLen; step = step + 1u) {
    let k = rng.x + ((step + rot) % rLen);
    let off = OFFSETS[k];
    let qy = by + off.x;
    let qx = bx + off.y;
    if (qy < 0 || qy >= i32(u.h) || qx < 0 || qx >= i32(u.w)) {
      continue;
    }
    let c = u32(qy) * u.w + u32(qx);
    if (wanted[c] == 0u || prio[c] > VISIBLE) {
      continue;
    }
    let prev = atomicLoad(&cellHolder[c]);
    if (prev == -1) {
      let res = atomicCompareExchangeWeak(&cellHolder[c], -1, i32(i));
      if (res.exchanged) {
        atomicStore(&tgt[i], i32(c));
        return;
      }
    }
  }
}
