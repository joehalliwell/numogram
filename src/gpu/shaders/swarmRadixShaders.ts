// WebGPU Swarm Step 4: Workgroup-batched compaction (256x fewer global atomics), 4-bit GPU Radix Sort, and Pairing.

const COMPACT_UNIFORMS = /* wgsl */ `
struct CompactUniforms {
  w: u32,
  h: u32,
  cells: u32,
  particleCount: u32,
  hilbertOrder: u32,
  t: f32,
  _pad1: u32,
  _pad2: u32,
};

const TWO_PI: f32 = 6.28318530718;

fn hilbert2d(yi_in: u32, xi_in: u32, order: u32) -> u32 {
  var x = xi_in;
  var y = yi_in;
  let n = 1u << order;
  var d: u32 = 0u;
  var s = n >> 1u;
  while (s > 0u) {
    let rx = select(0u, 1u, (x & s) > 0u);
    let ry = select(0u, 1u, (y & s) > 0u);
    d = d + s * s * ((3u * rx) ^ ry);
    if (ry == 0u) {
      if (rx == 1u) {
        x = n - 1u - x;
        y = n - 1u - y;
      }
      let tmp = x;
      x = y;
      y = tmp;
    }
    s = s >> 1u;
  }
  return d;
}

// Smooth sinusoidal warp + gentle rotation before Hilbert ranking (whole cycles per loop).
// Turns axis-aligned quadtree power-of-2 seams into flowing organic curves.
fn warpedHilbert(y: f32, x: f32, u_in: CompactUniforms) -> u32 {
  let ord = min(u_in.hilbertOrder + 1u, 12u);
  let side = f32(1u << ord);
  let m = f32(max(u_in.h, u_in.w));
  let ph = TWO_PI * u_in.t;
  let a = 0.14 * m;
  let un = y / m;
  let vn = x / m;
  let wy = a * (sin(TWO_PI * (1.7 * vn + 0.6 * un) + ph) + 0.6 * sin(TWO_PI * (3.1 * un - 1.3 * vn) - 2.0 * ph));
  let wx = a * (sin(TWO_PI * (1.4 * un - 0.9 * vn) - ph) + 0.6 * sin(TWO_PI * (2.3 * vn + 2.7 * un) + 3.0 * ph));
  let th = TWO_PI * u_in.t;
  let c = cos(th);
  let s = sin(th);
  let dy = (y + wy) - f32(u_in.h) * 0.5;
  let dx = (x + wx) - f32(u_in.w) * 0.5;
  let ry = u32(clamp(i32(round(side * 0.5 + c * dy + s * dx)), 0, i32(side) - 1));
  let rx = u32(clamp(i32(round(side * 0.5 - s * dy + c * dx)), 0, i32(side) - 1));
  return hilbert2d(ry, rx, ord);
}
`;

// Storage buffers: 6 (<= 8 baseline WebGPU limit)
export const SWARM_COMPACT_IDLE_WGSL = /* wgsl */ `
${COMPACT_UNIFORMS}

@group(0) @binding(0) var<uniform> u: CompactUniforms;
@group(0) @binding(1) var<storage, read> pos: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> tgt: array<i32>;
@group(0) @binding(3) var<storage, read> lostState: array<vec4<f32>>;
@group(0) @binding(4) var<storage, read_write> cut: array<atomic<i32>>; // [2]=nIdle
@group(0) @binding(5) var<storage, read_write> idleKeys: array<u32>;
@group(0) @binding(6) var<storage, read_write> idleVals: array<u32>;

var<workgroup> wgCount: atomic<u32>;
var<workgroup> wgBase: u32;

@compute @workgroup_size(256)
fn compact_idle(
  @builtin(global_invocation_id) gid: vec3<u32>,
  @builtin(local_invocation_id) lid: vec3<u32>,
) {
  if (lid.x == 0u) {
    atomicStore(&wgCount, 0u);
  }
  workgroupBarrier();

  let i = gid.x;
  let isEmit = i < u.particleCount && tgt[i] < 0 && lostState[i].z < 0.5;
  var localIdx: u32 = 0u;
  if (isEmit) {
    localIdx = atomicAdd(&wgCount, 1u);
  }
  workgroupBarrier();

  if (lid.x == 0u) {
    let total = atomicLoad(&wgCount);
    if (total > 0u) {
      wgBase = u32(atomicAdd(&cut[2], i32(total)));
    }
  }
  workgroupBarrier();

  if (isEmit) {
    let idx = wgBase + localIdx;
    if (idx < u.particleCount) {
      let pxy = pos[i].xy;
      let py = clamp(pxy.x, -0.35 * f32(u.h), 1.35 * f32(u.h));
      let px = clamp(pxy.y, -0.35 * f32(u.w), 1.35 * f32(u.w));
      idleKeys[idx] = warpedHilbert(py, px, u);
      idleVals[idx] = i;
    }
  }
}
`;

// Storage buffers: 5 (<= 8 baseline WebGPU limit)
export const SWARM_COMPACT_FREE_WGSL = /* wgsl */ `
${COMPACT_UNIFORMS}

@group(0) @binding(0) var<uniform> u: CompactUniforms;
@group(0) @binding(1) var<storage, read> cellHolder: array<i32>;
@group(0) @binding(2) var<storage, read> hcell: array<u32>;
@group(0) @binding(3) var<storage, read_write> cut: array<atomic<i32>>; // [3]=nFree
@group(0) @binding(4) var<storage, read_write> freeKeys: array<u32>;
@group(0) @binding(5) var<storage, read_write> freeVals: array<u32>;

var<workgroup> wgCount: atomic<u32>;
var<workgroup> wgBase: u32;

@compute @workgroup_size(256)
fn compact_free(
  @builtin(global_invocation_id) gid: vec3<u32>,
  @builtin(local_invocation_id) lid: vec3<u32>,
) {
  if (lid.x == 0u) {
    atomicStore(&wgCount, 0u);
  }
  workgroupBarrier();

  let c = gid.x;
  let isEmit = c < u.cells && cellHolder[c] == -1;
  var localIdx: u32 = 0u;
  if (isEmit) {
    localIdx = atomicAdd(&wgCount, 1u);
  }
  workgroupBarrier();

  if (lid.x == 0u) {
    let total = atomicLoad(&wgCount);
    if (total > 0u) {
      wgBase = u32(atomicAdd(&cut[3], i32(total)));
    }
  }
  workgroupBarrier();

  if (isEmit) {
    let idx = wgBase + localIdx;
    if (idx < u.particleCount) {
      let cy = f32(c / u.w);
      let cx = f32(c % u.w);
      let _keep = hcell[c];
      freeKeys[idx] = warpedHilbert(cy, cx, u);
      freeVals[idx] = c;
    }
  }
}
`;

// Storage buffers: 6 (<= 8 baseline WebGPU limit)
export const SWARM_RADIX_WGSL = /* wgsl */ `
struct RadixUniforms {
  maxCount: u32,
  numBlocks: u32,
  shift: u32,
  countSlot: u32, // 2 for nIdle, 3 for nFree
};

@group(0) @binding(0) var<uniform> u: RadixUniforms;
@group(0) @binding(1) var<storage, read> cut: array<i32>;
@group(0) @binding(2) var<storage, read> keysIn: array<u32>;
@group(0) @binding(3) var<storage, read> valsIn: array<u32>;
@group(0) @binding(4) var<storage, read_write> keysOut: array<u32>;
@group(0) @binding(5) var<storage, read_write> valsOut: array<u32>;
@group(0) @binding(6) var<storage, read_write> blockHist: array<u32>;

var<workgroup> localHist: array<atomic<u32>, 16>;
var<workgroup> sKey: array<u32, 256>;
var<workgroup> sVal: array<u32, 256>;
var<workgroup> sDig: array<u32, 256>;
var<workgroup> sValid: array<u32, 256>;
var<workgroup> sRank: array<u32, 256>;
var<workgroup> bucketTotals: array<u32, 16>;

@compute @workgroup_size(256)
fn radix_hist(
  @builtin(workgroup_id) wid: vec3<u32>,
  @builtin(local_invocation_id) lid: vec3<u32>,
) {
  let tid = lid.x;
  if (tid < 16u) {
    atomicStore(&localHist[tid], 0u);
  }
  workgroupBarrier();

  let count = u32(max(0, cut[u.countSlot]));
  let idx = wid.x * 256u + tid;
  if (idx < count && idx < u.maxCount) {
    let d = (keysIn[idx] >> u.shift) & 15u;
    atomicAdd(&localHist[d], 1u);
  }
  workgroupBarrier();

  if (tid < 16u && wid.x < u.numBlocks) {
    blockHist[tid * u.numBlocks + wid.x] = atomicLoad(&localHist[tid]);
  }
}

@compute @workgroup_size(16)
fn radix_scan(@builtin(local_invocation_id) lid: vec3<u32>) {
  let d = lid.x;
  let base = d * u.numBlocks;
  var sum: u32 = 0u;
  for (var b: u32 = 0u; b < u.numBlocks; b = b + 1u) {
    let v = blockHist[base + b];
    blockHist[base + b] = sum;
    sum = sum + v;
  }
  bucketTotals[d] = sum;
  workgroupBarrier();

  var globalOff: u32 = 0u;
  for (var k: u32 = 0u; k < d; k = k + 1u) {
    globalOff = globalOff + bucketTotals[k];
  }
  for (var b: u32 = 0u; b < u.numBlocks; b = b + 1u) {
    blockHist[base + b] = blockHist[base + b] + globalOff;
  }
}

@compute @workgroup_size(256)
fn radix_scatter(
  @builtin(workgroup_id) wid: vec3<u32>,
  @builtin(local_invocation_id) lid: vec3<u32>,
) {
  let tid = lid.x;
  let count = min(u32(max(0, cut[u.countSlot])), u.maxCount);
  let idx = wid.x * 256u + tid;
  if (idx < count) {
    let k = keysIn[idx];
    sKey[tid] = k;
    sVal[tid] = valsIn[idx];
    sDig[tid] = (k >> u.shift) & 15u;
    sValid[tid] = 1u;
  } else {
    sValid[tid] = 0u;
  }
  workgroupBarrier();

  if (tid < 16u) {
    var rank: u32 = 0u;
    for (var i: u32 = 0u; i < 256u; i = i + 1u) {
      if (sValid[i] == 1u && sDig[i] == tid) {
        sRank[i] = rank;
        rank = rank + 1u;
      }
    }
  }
  workgroupBarrier();

  if (sValid[tid] == 1u && wid.x < u.numBlocks) {
    let d = sDig[tid];
    let dst = blockHist[d * u.numBlocks + wid.x] + sRank[tid];
    if (dst < u.maxCount) {
      keysOut[dst] = sKey[tid];
      valsOut[dst] = sVal[tid];
    }
  }
}
`;

// Storage buffers: 4 (<= 8 baseline WebGPU limit)
export const SWARM_PAIR_WGSL = /* wgsl */ `
struct PairUniforms {
  particleCount: u32,
  _pad0: u32,
  _pad1: u32,
  _pad2: u32,
};

@group(0) @binding(0) var<uniform> u: PairUniforms;
@group(0) @binding(1) var<storage, read> cut: array<i32>; // [2]=nIdle, [3]=nFree
@group(0) @binding(2) var<storage, read> idleVals: array<u32>;
@group(0) @binding(3) var<storage, read> freeVals: array<u32>;
@group(0) @binding(4) var<storage, read_write> tgt: array<i32>;

@compute @workgroup_size(256)
fn pair_hilbert(@builtin(global_invocation_id) gid: vec3<u32>) {
  let k = gid.x;
  let nIdle = min(u32(max(0, cut[2])), u.particleCount);
  let nFree = min(u32(max(0, cut[3])), u.particleCount);
  let m = min(nIdle, nFree);
  if (k >= m) {
    return;
  }
  var iIdx = k;
  if (m < nIdle && m > 1u) {
    iIdx = u32((f32(k) * f32(nIdle - 1u)) / f32(m - 1u));
  }
  var fIdx = k;
  if (m < nFree && m > 1u) {
    fIdx = u32((f32(k) * f32(nFree - 1u)) / f32(m - 1u));
  }
  let p = idleVals[iIdx];
  let c = freeVals[fIdx];
  tgt[p] = i32(c);
}
`;
