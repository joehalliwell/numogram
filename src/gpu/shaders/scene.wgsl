// Unified WebGPU scene shaders: evaluates nested Droste/Bloom XfOp transform stacks on GPU.

struct XfOp {
  // kind == 0: affine (p0 = m00, m01, tx, 0; p1 = m10, m11, ty, 0)
  // kind == 1: fish   (p0 = cx, cy, qx, qy; p1 = s, lam, isInf, 0)
  kind: u32,
  _pad0: u32,
  _pad1: u32,
  _pad2: u32,
  p0: vec4<f32>,
  p1: vec4<f32>,
};

struct WholeXf {
  count: u32,
  _pad0: u32,
  _pad1: u32,
  _pad2: u32,
  ops: array<XfOp, 4>,
};

struct FrameUniforms {
  aspect: f32,
  t: f32,
  dashPhase: f32,
  gridH: f32,
  acquire: vec4<f32>, // post-landing acquisition front: centre.xy, radius, soft (chamber space)
  acquireGain: vec4<f32>, // x: tracking strength inside the front (emergence fade-in)
};

struct DrawStyle {
  color: vec4<f32>,      // rgb + alpha
  color2: vec4<f32>,     // secondary color for radial/linear gradients
  wholeIdx: u32,
  mode: u32,             // 0=solid, 1=dash, 2=currentGrad, 3=lensGrad, 4=screenSpace
  widthScale: f32,
  dashPeriod: f32,
};

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var<storage, read> wholeXfs: array<WholeXf>;
@group(1) @binding(0) var<uniform> style: DrawStyle;

fn applyXf(wholeIdx: u32, pos: vec2<f32>) -> vec2<f32> {
  let xf = wholeXfs[wholeIdx];
  var p = pos;
  for (var i: u32 = 0u; i < xf.count; i = i + 1u) {
    let op = xf.ops[i];
    if (op.kind == 0u) {
      let nx = op.p0.x * p.x + op.p0.y * p.y + op.p0.z;
      let ny = op.p1.x * p.x + op.p1.y * p.y + op.p1.z;
      p = vec2<f32>(nx, ny);
    } else {
      let v = p - op.p0.xy;
      let lam = op.p1.y;
      var fv = v;
      if (op.p1.z < 0.5) {
        let r = length(v);
        let u = r / lam;
        if (r > 1e-6 && u > 1e-3) {
          fv = v * (lam * tanh(u) / r);
        }
      }
      p = op.p0.zw + op.p1.x * fv;
    }
  }
  return p;
}

const CHAMBER_OVERSCAN: f32 = 1.72;

fn toClip(p: vec2<f32>) -> vec4<f32> {
  let x = ((p.x / frame.aspect) * 2.0 - 1.0) / CHAMBER_OVERSCAN;
  let y = (1.0 - p.y * 2.0) / CHAMBER_OVERSCAN;
  return vec4<f32>(x, y, 0.0, 1.0);
}

struct WholeVertIn {
  @location(0) pos: vec2<f32>,
  @location(1) nrm: vec2<f32>,
  @location(2) uv: vec2<f32>,
  @location(3) tag: vec2<f32>,
};

struct SceneVertOut {
  @builtin(position) clipPos: vec4<f32>,
  @location(0) color: vec4<f32>,
  @location(1) uv: vec2<f32>,
  @location(2) mode: f32,
  @location(3) dashPeriod: f32,
  @location(4) chamberP: vec2<f32>,
};

@vertex
fn vs_whole(in: WholeVertIn) -> SceneVertOut {
  var out: SceneVertOut;
  let localP = in.pos + in.nrm * style.widthScale;
  var screenP = localP;
  if (style.mode != 4u) {
    screenP = applyXf(style.wholeIdx, localP);
  }
  out.clipPos = toClip(screenP);
  out.chamberP = screenP;
  var col = style.color;
  if (style.mode == 2u) {
    // Current tapered gradient along u (0..1)
    let u = in.uv.x;
    var aFactor: f32;
    if (u < 0.7) {
      aFactor = mix(0.03, 0.45, u / 0.7);
    } else {
      aFactor = mix(0.45, 0.80, (u - 0.7) / 0.3);
    }
    col = vec4<f32>(style.color.rgb, style.color.a * aFactor);
  } else if (style.mode == 3u) {
    // Lens dark glass radial gradient (u=0 centre -> u=1 rim)
    col = mix(style.color, style.color2, clamp(in.uv.x, 0.0, 1.0));
  }
  out.color = col;
  out.uv = in.uv;
  out.mode = f32(style.mode);
  out.dashPeriod = style.dashPeriod;
  return out;
}

@fragment
fn fs_scene(in: SceneVertOut) -> @location(0) vec4<f32> {
  var col = in.color;
  if (in.mode > 0.5 && in.mode < 1.5 && in.dashPeriod > 0.0) {
    // Marching ants: distinct clumps separated by dark gaps so tracked particles form moving packets
    let phase = fract((in.uv.y - frame.dashPhase * in.dashPeriod) / in.dashPeriod);
    if (phase > 0.36) {
      discard;
    }
    let env = sin(3.14159265 * (phase / 0.36));
    col.a = col.a * (0.55 + 0.45 * env);
  }
  // Post-landing tracking acquisition: priority exists only inside the spreading front
  let acqD = distance(in.chamberP, frame.acquire.xy);
  col.a = col.a * frame.acquireGain.x * (1.0 - smoothstep(frame.acquire.z - frame.acquire.w, frame.acquire.z, acqD));
  return vec4<f32>(col.rgb * col.a, col.a);
}

// --- Instanced Sprout / Bud Stems ---

struct SproutInstance {
  wholeIdx: u32,
  zone: u32,
  detail: u32,
  _pad: u32,
  centerRadAng: vec4<f32>, // cx, cy, radius, angle
  alphaPopGrowScreenR: vec4<f32>, // alpha, pop, grow, screenR
  stemOriginCtrl: vec4<f32>, // ox, oy, cx, cy
  stemEndWidth: vec4<f32>, // ex, ey, passWidth, passAlpha
};

@group(1) @binding(0) var<storage, read> sprouts: array<SproutInstance>;
@group(1) @binding(1) var<uniform> stemPass: vec4<f32>; // (widthMult, alphaMult, isCore, 0)

fn evalQuad(a: vec2<f32>, c: vec2<f32>, b: vec2<f32>, s: f32) -> vec2<f32> {
  let u = 1.0 - s;
  return u * u * a + 2.0 * u * s * c + s * s * b;
}

@vertex
fn vs_stem(
  @location(0) uSide: vec2<f32>,
  @builtin(instance_index) instIdx: u32,
) -> SceneVertOut {
  var out: SceneVertOut;
  let sp = sprouts[instIdx];
  let grow = sp.alphaPopGrowScreenR.z;
  let s = uSide.x * grow;
  let o = sp.stemOriginCtrl.xy;
  let c = sp.stemOriginCtrl.zw;
  let e = sp.stemEndWidth.xy;
  let p = evalQuad(o, c, e, s);
  let pNext = evalQuad(o, c, e, min(grow, s + 0.02));
  let pPrev = evalQuad(o, c, e, max(0.0, s - 0.02));
  var tanVec = pNext - pPrev;
  let tLen = length(tanVec);
  var nrm = vec2<f32>(0.0, 1.0);
  if (tLen > 1e-6) {
    tanVec = tanVec / tLen;
    nrm = vec2<f32>(-tanVec.y, tanVec.x);
  }
  let baseW = select(0.00125, 0.003, sp.detail == 1u);
  let halfW = baseW * stemPass.x;
  let sp0 = applyXf(sp.wholeIdx, p);
  let sp1 = applyXf(sp.wholeIdx, p + nrm * halfW);
  let d = sp1 - sp0;
  let dLen = length(d);
  let screenNrm = select(vec2<f32>(0.0, 0.0), d / dLen, dLen > 1e-6);
  let finalP = sp0 + screenNrm * (uSide.y * halfW);

  let isCore = stemPass.z > 0.5;
  let rgb = select(vec3<f32>(1.0, 0.64, 0.2), vec3<f32>(1.0, 0.88, 0.68), isCore);
  let alpha = min(1.0, sp.alphaPopGrowScreenR.x * stemPass.y * sp.alphaPopGrowScreenR.y);
  out.clipPos = toClip(finalP);
  out.chamberP = finalP;
  out.color = vec4<f32>(rgb, alpha);
  out.uv = vec2<f32>(uSide.x, 0.0);
  out.mode = 0.0;
  out.dashPeriod = 0.0;
  return out;
}

// --- Instanced Stamp Bodies (all ~600 sprouts & buds in 1 draw call) ---

@vertex
fn vs_stamp(
  in: WholeVertIn,
  @builtin(instance_index) instIdx: u32,
) -> SceneVertOut {
  var out: SceneVertOut;
  let sp = sprouts[instIdx];
  let rad = sp.centerRadAng.z;
  let screenR = sp.alphaPopGrowScreenR.w;
  let group = u32(in.tag.x + 0.5);

  // Skip degenerate/tiny sprouts, dark disc fill on recursive buds (keeps branching crisp), or sub-5px details
  if (rad <= 0.0005 || (group == 0u && sp.detail == 0u) || (group >= 2u && screenR * frame.gridH < 5.0) || (group == 4u && (sp.detail == 0u || screenR * frame.gridH <= 40.0))) {
    out.clipPos = vec4<f32>(2.0, 2.0, 0.0, 1.0);
    out.color = vec4<f32>(0.0);
    out.uv = vec2<f32>(0.0);
    out.mode = 0.0;
    out.dashPeriod = 0.0;
    return out;
  }

  let localP = in.pos + in.nrm;
  let ang = sp.centerRadAng.w;
  let ca = cos(ang);
  let sa = sin(ang);
  let rotP = vec2<f32>(ca * localP.x - sa * localP.y, sa * localP.x + ca * localP.y);
  let diagP = sp.centerRadAng.xy + rad * rotP;
  let screenP = applyXf(sp.wholeIdx, diagP);

  let a = sp.alphaPopGrowScreenR.x;
  let pop = sp.alphaPopGrowScreenR.y;
  // Boost flourishing crisis fronds (a > 0.6) while keeping resting subordinate echoes (a <= 0.48) gentle
  let vivid = smoothstep(0.55, 0.9, a);
  var col = vec4<f32>(0.0);

  if (group == 0u) {
    let c0 = vec3<f32>(0.02, 0.012, 0.004);
    let c1 = vec3<f32>(0.05, 0.03, 0.01);
    col = vec4<f32>(mix(c0, c1, clamp(in.uv.x, 0.0, 1.0)), a * 0.75);
  } else if (group == 1u) {
    col = vec4<f32>(1.0, 0.64, 0.2, min(1.0, a * mix(0.72, 1.0, vivid) * pop));
  } else if (group == 2u) {
    col = vec4<f32>(1.0, 0.88, 0.68, a * mix(0.45, 0.82, vivid));
  } else if (group == 3u) {
    col = vec4<f32>(1.0, 0.64, 0.2, a * mix(0.52, 0.88, vivid));
  } else if (group == 4u) {
    col = vec4<f32>(1.0, 0.64, 0.2, a * mix(0.35, 0.65, vivid));
  } else if (group == 5u) {
    let wv = 0.5 - 0.5 * cos(6.2831853 * (9.0 * frame.t + f32(sp.zone) / 10.0));
    col = vec4<f32>(1.0, 0.64, 0.2, a * (mix(0.28, 0.52, vivid) + 0.16 * wv));
  } else {
    col = vec4<f32>(1.0, 0.88, 0.68, a * mix(0.55, 0.9, vivid));
  }

  out.clipPos = toClip(screenP);
  out.chamberP = screenP;
  out.color = col;
  out.uv = in.uv;
  out.mode = 0.0;
  out.dashPeriod = 0.0;
  return out;
}
