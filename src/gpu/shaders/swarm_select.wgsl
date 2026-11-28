// WebGPU Swarm Step 1: Workgroup-shared 2048-bin histogram top-N target selection (O(M), low atomic contention).

struct SelectUniforms {
  cells: u32,
  particleCount: u32,
  jitter: f32,
  _pad: u32,
};

@group(0) @binding(0) var<uniform> u: SelectUniforms;
@group(0) @binding(1) var<storage, read> prio: array<f32>;
@group(0) @binding(2) var<storage, read> noise: array<f32>;
@group(0) @binding(3) var<storage, read_write> hist: array<atomic<u32>>;
@group(0) @binding(4) var<storage, read_write> cut: array<atomic<i32>>; // [0]=cutBin, [1]=remQuota, [2]=nIdle, [3]=nFree
@group(0) @binding(5) var<storage, read_write> wanted: array<u32>;
@group(0) @binding(6) var<storage, read_write> cellHolder: array<atomic<i32>>;

const BINS: u32 = 2048u;

var<workgroup> wgHist: array<atomic<u32>, 2048>;

fn keyBin(c: u32) -> u32 {
  let key = prio[c] + u.jitter * (noise[c] - 0.5);
  let minK = -0.5 * u.jitter;
  let invSpan = f32(BINS - 1u) / (1.0 + u.jitter + 1e-6);
  let raw = i32(floor((key - minK) * invSpan));
  return u32(clamp(raw, 0, i32(BINS - 1u)));
}

@compute @workgroup_size(256)
fn clear_hist(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i < BINS) {
    atomicStore(&hist[i], 0u);
  }
  if (i < 4u) {
    atomicStore(&cut[i], 0);
  }
}

// Each workgroup (256 threads) processes 1024 cells (4 per thread) into L1 shared memory, then flushes non-zero bins.
@compute @workgroup_size(256)
fn build_hist(
  @builtin(workgroup_id) wid: vec3<u32>,
  @builtin(local_invocation_id) lid: vec3<u32>,
) {
  let tid = lid.x;
  for (var k: u32 = 0u; k < 8u; k = k + 1u) {
    atomicStore(&wgHist[tid + k * 256u], 0u);
  }
  workgroupBarrier();

  let base = wid.x * 1024u + tid;
  for (var k: u32 = 0u; k < 4u; k = k + 1u) {
    let c = base + k * 256u;
    if (c < u.cells) {
      let b = keyBin(c);
      atomicAdd(&wgHist[b], 1u);
    }
  }
  workgroupBarrier();

  for (var k: u32 = 0u; k < 8u; k = k + 1u) {
    let b = tid + k * 256u;
    let cnt = atomicLoad(&wgHist[b]);
    if (cnt > 0u) {
      atomicAdd(&hist[b], cnt);
    }
  }
}

@compute @workgroup_size(1)
fn find_cutoff() {
  var acc: u32 = 0u;
  var cutBin: i32 = 0;
  for (var b: i32 = i32(BINS) - 1; b >= 0; b = b - 1) {
    let cnt = atomicLoad(&hist[u32(b)]);
    if (acc + cnt >= u.particleCount) {
      cutBin = b;
      break;
    }
    acc = acc + cnt;
  }
  let rem = i32(u.particleCount) - i32(acc);
  atomicStore(&cut[0], cutBin);
  atomicStore(&cut[1], max(0, rem));
}

@compute @workgroup_size(256)
fn mark_wanted(@builtin(global_invocation_id) gid: vec3<u32>) {
  let c = gid.x;
  if (c >= u.cells) {
    return;
  }
  let b = i32(keyBin(c));
  let cutBin = atomicLoad(&cut[0]);
  var isWanted: u32 = 0u;
  if (b > cutBin) {
    isWanted = 1u;
  } else if (b == cutBin) {
    let prev = atomicSub(&cut[1], 1);
    if (prev > 0) {
      isWanted = 1u;
    }
  }
  wanted[c] = isWanted;
  atomicStore(&cellHolder[c], select(-2, -1, isWanted == 1u));
}
