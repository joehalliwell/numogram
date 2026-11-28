// Fullscreen nearest-neighbour blit of the coarse swarm display grid.
// Supports both direct greyscale (0..255) and translucent optical-depth density mapping.

struct DisplayUniforms {
  w: u32,
  h: u32,
  displayMode: u32, // 0 = direct byte (0..255), 1 = optical depth 1 - exp(-k * density)
  gain: f32,        // rig signal lock gain (0 during quench/blackout, stutters 0..1 on boot & shock re-lock)
  camInv0: vec4<f32>, // m00, m01, tx, aspect
  camInv1: vec4<f32>, // m10, m11, ty, overscan
};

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
      let density = f32(raw) / 1000.0;
      // Crisp optical-depth density: settled/tracked particles hit bright silver-white (up to 0.88),
      // while flying trails remain delicately translucent and orange overlay still pops cleanly on top.
      lvl = 0.88 * (1.0 - exp(-2.05 * density));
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
