// Fullscreen nearest-neighbour blit of the coarse swarm display grid.
// Supports both direct greyscale (0..255) and translucent optical-depth density mapping.

struct DisplayUniforms {
  w: u32,
  h: u32,
  displayMode: u32, // 0 = direct byte (0..255), 1 = optical depth 1 - exp(-k * density)
  gain: f32,        // rig signal lock gain (0 during quench/blackout, stutters 0..1 on boot & shock re-lock)
  camInv0: vec4<f32>, // m00, m01, tx, aspect
  camInv1: vec4<f32>, // m10, m11, ty, overscan
  shot: vec4<f32>,    // x = photons per unit density (0 = no shot noise), y = frame key (bitcast u32)
  optics: vec4<f32>,  // x = kind (0 off, 1 gloop, 2 defocus, 3 cross, 4 snow), yzw = per-kind params (optics.ts)
};

fn hashD(a: u32, b: u32, c: u32) -> f32 {
  var h: u32 = 2166136261u;
  h = (h ^ a) * 16777619u;
  h = (h ^ b) * 16777619u;
  h = (h ^ c) * 16777619u;
  h = h ^ (h >> 15u);
  h = h * 2246822519u;
  h = h ^ (h >> 13u);
  return f32(h) / 4294967296.0;
}

// Photon counting: a Poisson count of mean density * photons, per cell and frame.
fn shotNoise(density: f32, photons: f32, cell: u32, frameKey: u32) -> f32 {
  let lam = density * photons;
  if (lam <= 0.0) { return 0.0; }
  var n: f32 = 0.0;
  if (lam < 16.0) {
    // inverse-CDF Poisson
    let r = hashD(cell, frameKey, 41u);
    var p = exp(-lam);
    var cdf = p;
    for (var k: u32 = 1u; k < 48u; k = k + 1u) {
      if (r <= cdf) { break; }
      p = p * lam / f32(k);
      cdf = cdf + p;
      n = f32(k);
    }
  } else {
    // Gaussian limit (Irwin-Hall of three uniforms, unit variance)
    let z = (hashD(cell, frameKey, 43u) + hashD(cell, frameKey, 47u) + hashD(cell, frameKey, 53u) - 1.5) * 2.0;
    n = max(0.0, round(lam + sqrt(lam) * z));
  }
  return n / photons;
}

@group(0) @binding(0) var<uniform> u: DisplayUniforms;
@group(0) @binding(1) var<storage, read> displayGrid: array<u32>;

struct VsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn vs_fullscreen(@builtin(vertex_index) vid: u32) -> VsOut {
  var p = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>(3.0, -1.0),
    vec2<f32>(-1.0, 3.0),
  );
  var out: VsOut;
  out.pos = vec4<f32>(p[vid], 0.0, 1.0);
  out.uv = vec2<f32>((p[vid].x + 1.0) * 0.5, (1.0 - p[vid].y) * 0.5);
  return out;
}


fn cellDensity(x: i32, y: i32) -> f32 {
  if (x < 0 || y < 0 || x >= i32(u.w) || y >= i32(u.h)) { return 0.0; }
  return f32(displayGrid[u32(y) * u.w + u32(x)]) / 1000.0;
}

// Normalised Gaussian mean of the density over a disc of `radius` cells (sigma = radius / 2)
fn blurDensity(cx: i32, cy: i32, radius: f32) -> f32 {
  let r = clamp(i32(radius + 0.5), 0, 4);
  let s2 = max(0.25, 0.25 * radius * radius);
  var acc = 0.0;
  var wsum = 0.0;
  for (var dy = -r; dy <= r; dy++) {
    for (var dx = -r; dx <= r; dx++) {
      let d2 = f32(dx * dx + dy * dy);
      if (d2 > radius * radius + 0.5) { continue; }
      let w = exp(-0.5 * d2 / s2);
      acc += w * cellDensity(cx + dx, cy + dy);
      wsum += w;
    }
  }
  return acc / max(wsum, 1e-6);
}

// Each particle stamped as a '+' of `arm` cells: gather the same kernel
fn crossDensity(cx: i32, cy: i32, arm: i32) -> f32 {
  var acc = cellDensity(cx, cy);
  for (var k = 1; k <= clamp(arm, 0, 4); k++) {
    acc += cellDensity(cx + k, cy) + cellDensity(cx - k, cy) + cellDensity(cx, cy + k) + cellDensity(cx, cy - k);
  }
  return acc;
}

@fragment
fn fs_display(in: VsOut) -> @location(0) vec4<f32> {
  let aspect = u.camInv0.w;
  let overscan = u.camInv1.w;
  // Independent camera projection: map viewport coords -> camera-free chamber grid via camInv
  let sx = in.uv.x * aspect;
  let sy = in.uv.y;
  let chX = u.camInv0.x * sx + u.camInv0.y * sy + u.camInv0.z;
  let chY = u.camInv1.x * sx + u.camInv1.y * sy + u.camInv1.z;
  let gx = ((chX / aspect - 0.5) / overscan + 0.5) * f32(u.w);
  let gy = ((chY - 0.5) / overscan + 0.5) * f32(u.h);

  var lvl: f32 = 0.0;
  if (gx >= 0.0 && gx < f32(u.w) && gy >= 0.0 && gy < f32(u.h)) {
    let cx = u32(gx);
    let cy = u32(gy);
    let raw = displayGrid[cy * u.w + cx];
    if (u.displayMode == 1u) {
      let kind = u32(u.optics.x + 0.5);
      var density = f32(raw) / 1000.0;
      if (kind == 1u || kind == 2u) {
        density = blurDensity(i32(cx), i32(cy), u.optics.y);
      } else if (kind == 3u) {
        density = crossDensity(i32(cx), i32(cy), i32(u.optics.y + 0.5));
      }
      if (u.shot.x > 0.0) {
        density = shotNoise(density, u.shot.x, cy * u.w + cx, bitcast<u32>(u.shot.y));
      }
      // Crisp optical-depth density: settled/tracked particles hit bright silver-white (up to 0.88),
      // while flying trails remain delicately translucent and orange overlay still pops cleanly on top.
      lvl = 0.88 * (1.0 - exp(-2.05 * density));
      if (kind == 1u) {
        // Gloop: a hard-edged liquid surface where the mean density clears the threshold
        let th = u.optics.z;
        let edge = smoothstep(th - u.optics.w, th + u.optics.w, density);
        lvl = edge * 0.88 * (1.0 - exp(-2.05 * max(density, th) / max(th, 1e-4) * 0.6));
      } else if (kind == 4u) {
        // Black snow: particles absorb light from a grey ground
        lvl = u.optics.z * exp(-u.optics.w * density);
      }
    } else {
      lvl = f32(raw & 0xFFu) / 255.0;
    }
  }
  let g = max(0.0, u.gain);
  // Normal AGC overshoots (1.0..1.85) brighten particles on black;
  // preamp rail hit (g >= 2.0, peaking 3.0) saturates the entire screen to white.
  let rail = clamp(g - 2.0, 0.0, 1.0);
  lvl = clamp(lvl * g + rail, 0.0, 1.0);
  return vec4<f32>(lvl, lvl, lvl, 1.0);
}
