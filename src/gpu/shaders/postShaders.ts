const POST_UNIFORM_STRUCT = /* wgsl */ `
struct PostUniforms {
  w: u32,
  h: u32,
  wk: u32,
  hk: u32,
  k: u32,
  radius: u32,
  bloom: f32,
  gain: f32,
  floorVal: f32,
  _pad0: u32,
  _pad1: u32,
  _pad2: u32,
};
`;

export const POST_DOWNSAMPLE_WGSL = /* wgsl */ `
${POST_UNIFORM_STRUCT}

@group(0) @binding(0) var<uniform> u: PostUniforms;
@group(0) @binding(1) var sceneTex: texture_2d<f32>;
@group(0) @binding(2) var<storage, read_write> smallBuf: array<vec4<f32>>;

@compute @workgroup_size(16, 16)
fn downsample_4x(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= u.wk || gid.y >= u.hk) {
    return;
  }
  var sum = vec3<f32>(0.0);
  let bx = gid.x * u.k;
  let by = gid.y * u.k;
  let inv = 1.0 / f32(u.k * u.k);
  for (var dy: u32 = 0u; dy < u.k; dy = dy + 1u) {
    for (var dx: u32 = 0u; dx < u.k; dx = dx + 1u) {
      let c = textureLoad(sceneTex, vec2<i32>(i32(bx + dx), i32(by + dy)), 0);
      sum = sum + c.rgb;
    }
  }
  smallBuf[gid.y * u.wk + gid.x] = vec4<f32>(sum * inv, 1.0);
}
`;

export const POST_BLUR_WGSL = /* wgsl */ `
${POST_UNIFORM_STRUCT}

@group(0) @binding(0) var<uniform> u: PostUniforms;
@group(0) @binding(1) var<storage, read> blurIn: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read_write> blurOut: array<vec4<f32>>;

@compute @workgroup_size(16, 16)
fn blur_h(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= u.wk || gid.y >= u.hk) {
    return;
  }
  let r = i32(u.radius);
  let row = gid.y * u.wk;
  var acc = vec3<f32>(0.0);
  for (var dx: i32 = -r; dx <= r; dx = dx + 1) {
    let sx = clamp(i32(gid.x) + dx, 0, i32(u.wk) - 1);
    acc = acc + blurIn[row + u32(sx)].rgb;
  }
  blurOut[row + gid.x] = vec4<f32>(acc / f32(2 * r + 1), 1.0);
}

@compute @workgroup_size(16, 16)
fn blur_v(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= u.wk || gid.y >= u.hk) {
    return;
  }
  let r = i32(u.radius);
  var acc = vec3<f32>(0.0);
  for (var dy: i32 = -r; dy <= r; dy = dy + 1) {
    let sy = clamp(i32(gid.y) + dy, 0, i32(u.hk) - 1);
    acc = acc + blurIn[u32(sy) * u.wk + gid.x].rgb;
  }
  blurOut[gid.y * u.wk + gid.x] = vec4<f32>(acc / f32(2 * r + 1), 1.0);
}
`;

export const POST_COMBINE_WGSL = /* wgsl */ `
${POST_UNIFORM_STRUCT}

@group(0) @binding(0) var<uniform> u: PostUniforms;
@group(0) @binding(1) var srcScene: texture_2d<f32>;
@group(0) @binding(2) var<storage, read> glowTight: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read> glowWide: array<vec4<f32>>;
@group(0) @binding(4) var<storage, read_write> prioOut: array<f32>;

fn bilerpGlow(fx: f32, fy: f32) -> vec3<f32> {
  let maxX = i32(u.wk) - 1;
  let maxY = i32(u.hk) - 1;
  let x0 = clamp(i32(floor(fx)), 0, maxX);
  let y0 = clamp(i32(floor(fy)), 0, maxY);
  let x1 = min(x0 + 1, maxX);
  let y1 = min(y0 + 1, maxY);
  let tx = clamp(fx - f32(x0), 0.0, 1.0);
  let ty = clamp(fy - f32(y0), 0.0, 1.0);

  let i00 = u32(y0) * u.wk + u32(x0);
  let i10 = u32(y0) * u.wk + u32(x1);
  let i01 = u32(y1) * u.wk + u32(x0);
  let i11 = u32(y1) * u.wk + u32(x1);

  let g00 = glowTight[i00].rgb * 0.72 + glowWide[i00].rgb * 0.22;
  let g10 = glowTight[i10].rgb * 0.72 + glowWide[i10].rgb * 0.22;
  let g01 = glowTight[i01].rgb * 0.72 + glowWide[i01].rgb * 0.22;
  let g11 = glowTight[i11].rgb * 0.72 + glowWide[i11].rgb * 0.22;

  return mix(mix(g00, g10, tx), mix(g01, g11, tx), ty);
}

@compute @workgroup_size(16, 16)
fn combine_prio(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= u.w || gid.y >= u.h) {
    return;
  }
  let img = textureLoad(srcScene, vec2<i32>(i32(gid.x), i32(gid.y)), 0).rgb;
  let fx = (f32(gid.x) + 0.5) / f32(u.k) - 0.5;
  let fy = (f32(gid.y) + 0.5) / f32(u.k) - 0.5;
  let glow = bilerpGlow(fx, fy);
  let outRgb = img + glow * u.bloom;
  let lum = max(outRgb.r, max(outRgb.g, outRgb.b));
  let prio = clamp((lum * u.gain - u.floorVal) / (1.0 - u.floorVal), 0.0, 1.0);
  prioOut[gid.y * u.w + gid.x] = prio;
}
`;
