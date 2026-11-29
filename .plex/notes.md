# numogram

A seamless, looping realtime WebGPU motion-graphics piece of the CCRU numogram (the "decimal
labyrinth"), rendered from its arithmetic rather than drawn by hand.

The piece runs live in the browser at 30 Hz on a 48-second (112-beat at 140 BPM) loop: the
canonical numogram settling with whole-system sprouting, non-active zones atrophying as the next
Time-Circuit zone flourishes in 4-generation recursive branching, a heavy 2D Kalman gimbal tracking
the live intensity-weighted particle center of mass, a smooth 4-beat pre-dive coil into a 1-beat
wormhole dive caught by a stiff damped harmonic spring detent, all resolved by a fixed GPU particle
swarm and read by a crisp, glitching analysis overlay.

```sh
just install   # install pnpm dependencies
just dev       # live WebGPU dev server -> http://localhost:5173
just test      # 148 Vitest unit + WGSL hygiene tests
just build     # strict tsc --noEmit + Vite production bundle -> dist/
```

Zero UI frameworks: strict TypeScript, WebGPU (WGSL compute + render shaders), Canvas 2D aliased
overlay, Web Audio 140 BPM synth (off by default, toggle in `Tab` debug pane), and deterministic
in-browser PNG still & WebCodecs MP4 export (`mp4-muxer`).

### Controls
- `Tab` — toggle the diagnostic & export drawer (transport, particle density, shade mode, `FLICKER`
  toggle, `AUDIO` 140 BPM toggle, scrubber, PNG still / 5 s clip / 48 s seamless loop MP4 export)
- `Space` — pause / resume
- Click / device shake — mechanical isolation-chamber shock & re-lock
- URL params: `?seed=0&transport=tracked-curved&speed=0.1:0.4&density=0.38&flicker=0`

---

## 1. Aesthetic choices and principles

These were arrived at by iteration; the rejected options matter as much as the kept ones.

### The frame
**Exploring a strange hyperbolic space with a low-resolution, noisy, quasi-quantum device, with
crisp analysis superimposed.** Two layers, never confused:

| | The data (the space) | The instrument (the overlay) |
|---|---|---|
| Medium | a fixed GPU swarm of particles | Hershey Simplex stroke text (OpenCV's `FONT_HERSHEY_SIMPLEX`) and 1px lines |
| Colour | monochrome translucent grey → pale | a single orange (`#ff9424`) |
| Opacity | optical-depth density capped below white (`0.88`) | fully on or off; no semi-transparency, no antialiasing |
| Resolution | crisp coarse grid (~580 vertical viewport cells inside a `2.0×` overscanned chamber) | pixel-snapped, extremely crisp |
| Behaviour | flows, whorls, locks tightly on crisis, loses tracking on shock | jitters, drops out, misclassifies |

### Hyperstition: allude, never explain
- No text explains what you are seeing. Titles, taglines and didactic labels (`x+y=9`) were cut.
- What stays is lore and measurement: zone numerals, gate cumulations (1 3 6 10 15 21 28 36 45),
  demon names in lower case (`djynxx`), mesh crossings (`MESH-30 8::2`), and portal-driven
  timeloop logs (`7 > 5 > [1]`).
- The detector's mistakes are numogrammatic: a low-confidence zone is misread as its syzygetic
  twin (`z_3` shows up as `z_6`), and portal entries classify through `[_]` / twin / `[z]`.

### Not Hollywood
- Plain 1px computer-vision detections rather than glossy HUD furniture.
- A little messiness in the labels is good for verité; overlaps are allowed.
- **Labels live in the 2D screen plane.** They follow their element's position but never scale
  with the zoom: one fixed size per kind. Text never rotates; rotation acts on points, not on the
  drawing context.

### Abundance, recursion, and motion
- Post-dive rest settles with balanced sprouting across all 10 zones (mostly delicate subordinate
  echoes, with rare ghostly larger echoes kept sparingly under 20%).
- Across each 32-beat (8-bar) macro cycle, non-active zones die away while the active Time-Circuit
  zone (`7 → 5 → 1 → 7`) flourishes in coherent 4-generation fractal recursion, coils smoothly over
  Bar 8, and detonates into a 1-beat wormhole dive caught by a stiff damped spring detent.
- Particles whorl in flight and move slowly (`0.1:0.4` by default): fast flights read as cheap.
- **Each world is a different material.** A per-segment regime (`REGIMES`) sets whorl handedness and
  curl, flight speed, crisis suction and branch sprawl: `→7` loose and viscous, `→5` counter-handed,
  twitchy and compact, `→1` laminar, slow and sprawling. It changes only across a dive.

### The analysis learns
- The overlay's model of the diagram grows across the loop (`INSIGHT_STAGES`): the first world it only
  detects (reticles, readouts); the second it maps (syzygies, currents) and is confidently wrong once
  (a chord pairing to ten, not nine); the third it decodes (gates, demons, mesh crossings) and withdraws
  the wrong chord. It starts over at the seam. `Tab` → `INSIGHT` (or `?insight=full`) shows it all.
- It also watches the robot: the Kalman estimate as a ±2σ crosshair (`kf σ` readout), a dotted lead to
  where it predicts the mass in 0.5 s, and 1px dots of the last ~2 s of estimates.

### The numogram is arithmetic
Geometry is derived, not decorated: syzygies sum to nine, currents are differences, gates are
digitally reduced triangular numbers. Tests tie every drawn arrow to the arithmetic it depicts.

### Rejected along the way
- **Amber CRT** (bloom, scanlines, chromatic offset): handsome but hackneyed.
- **Flat 1-bit dither**: no particle conservation.
- **Flow advection**: screen-fixed line rasterisation caused ±1-cell churn and grey haze.
- **Superimposed coronal rays / synthetic vortex pull** on activating zones: looked superimposed
  and shredded particles off the recursive branches.
- **Labels scaled with the zoom**, **two-tone overlays**, **explanatory copy**, **auto-starting
  audio or mid-loop gain flicker by default** (both live behind toggles in the `Tab` pane).

---

## 2. Algorithms

### Model (`src/core/model.ts`, `src/core/tx.ts`)
- **Digital reduction**: repeated digit-sum to a single zone.
- **Syzygies** `(9−z, z)`; **current** = difference; **current cycle** by following currents
  (Time-Circuit `7 → 5 → 1`, Warp `3 → 3`, Plex `9 → 9`).
- **Gates**: `Gt(n) = reduce(n(n+1)/2)`.
- **Pandemonium**: 45 demons, one per pair `a > b`, numbered `mesh = a(a−1)/2 + b`. Only the five
  syzygetic demons are named. *The mesh formula matches Mesh-00 (1::0) and Mesh-36 (9::0) but is
  otherwise unverified against a CCRU source.*
- **Tic Xenotation** (Barker): `2 = ':'`, the k-th prime is `'(' tx(k) ')'`, products concatenate;
  a parser inverts it (round-trip tested to 499).

### Geometry (`src/core/layout.ts`)
- The canonical upright diagram is authored in reference coordinates (zone centres, current and
  gate Béziers), rotated 90° counter-clockwise (Warp left, Plex right) and fitted to landscape or
  portrait frames (`16:9`, `16:10`, `21:9`, `9:16`).
- Paths are polylines sampled by arc length, trimmed to zone discs.

### Seamless looping (`src/core/anim.ts`)
- Every tuning knob lives in `src/config.ts`, grouped by subsystem.
- Every frame is a function of loop phase `t ∈ [0, 1)` over `LOOP_SECONDS = 48` (`112` beats at
  `140 BPM`, `1440` exact frames at `30 fps`).
- All motion uses whole numbers of cycles per loop (`wave`, `osc`, `travel` reject non-integers).
- Pseudo-randomness is hashed via `hnoise(seed, …)`; never `Math.random()`.
- **Regimes** (`regime.ts`) are held through each segment and smoothstep-crossfaded from the start of the
  dive to `REGIME_SETTLE_BEATS` after landing, wrapping at the seam. Whorl and speed go to the GPU step
  uniforms (`whorl`, `speedScale`); `pull` softens only the Bars 2–7 peel (the Bar 8 coil restores full
  suction); `spread` scales crisis branch lengths.

### Recursive zoom (`src/core/droste.ts`)
- Each zone holds a **tanh fisheye** miniature of the whole:
  `Φλ(v) = λ·tanh(|v|/λ)·v/|v|`, canted to preview the next stage orientation ~36° shy.
- A **descent** into zone `n` uses log-magnification depth `g ∈ [0, 1)`:
  - `size(g) = size0·(R/size0)^g`, `λ(g) = λrest/(1−g)` (relaxing smoothly to identity);
  - `outer` zooms by `Z = size/size0` while rotating rigidly alongside `child`.
- Visibility and detail thresholds are decided purely from **screen-space size**, never recursion
  depth, so the end of one descent matches the start of the next.

### Bloom, crisis recursion, Kalman tracking & physical detent (`src/core/bloom.ts`)
- **Macro cycle**: 3 dives closing `[7, 5, 1]` over `[48, 32, 32]` beats (Dive 0 includes a 16-beat
  cold-boot / recognition intro; Dives 1–2 are pure 32-beat / 8-bar cycles).
- **4-generation crisis recursion**: Bar 1 settles with balanced whole-system sprouting. Across
  Bars 2–7 non-active zones atrophy while the active node grows coherent, per-frond-salted
  4-generation trees (`Gen 1 → Gen 2 → Gen 3 → Gen 4`) branching from peripheral stamp vertices.
  Across Bar 8 (`beatsBeforeLaunch: 4 → 0`) the entire 4-generation crown smoothly coils inward
  below `TRACK_R` before the 1-beat dive launches out of it.
- **Remerge + post-landing bloom-out**: on the landing frame a one-frame flow carries the particle mass
  from the singularity onto the zone the dive passed through, which sits at screen centre and is the
  zoom pivot. The diagram then unfurls out of it in view, from a partly open start (never a point):
  `sceneZoom` is multiplied by `EXPAND_FROM = 0.35 → 1`
  with a log-space smoothstep over beats `EXPAND_START = 0.5` → `EXPAND_BEATS = 2.5` (sparse emergence,
  forms open by mid Bar 1). Each unfurl frame emits
  a `"carry"` flow, the exact frame-to-frame map `p' = w + (s_k / s_{k-1})·(p − w_prev)`, so the swarm
  is carried open with the geometry instead of flying out to find it (the shader's carry mode keeps
  tracking state; only `"dive"` flows pinch, punch through or drop the overlay).
- **Tracking acquisition (the reverse of crisis loss)**: over beats `ACQUIRE_START = 1.0` →
  `ACQUIRE_BEATS = 4` a radial front (`frame.acquire.r`, masked per fragment in `scene.wgsl`) spreads from
  the remerged zone; priority, and so particles, exist only inside it. Zone reticles follow a lagged
  `formed` radius (`FORM_LAG = 0.75` beats), so each appears once its form has taken shape, outward from
  the remerged zone, never all at once. Tracking also fades in over time: priority inside the front is
  scaled by `gain` (`TRACK_RAMP_START = 0.75` → full 2 beats later), so even the structures nearest the
  singularity emerge gradually, strongest first. While acquiring, idle particles wait at the singularity
  (`frame.fountain`) and fountain out as they are recruited, so every segment has a clear window where
  the whole diagram is formed before the crisis drains it.
- **Current fade-up**: the thick current arrows (bands, heads, flow dots) scale by
  `currentFade = ramp(u, 0, hold)^1.5`, rising from `0` at landing to full by launch. Miniatures and the
  dive child carry `0`, so each world arrives with its currents already at zero.
- **Plunge dive + stiff spring catch**: `diveCurve` is a cubic Hermite in log-depth `g` leaving the
  coil at `DIVE_LAUNCH_VEL = 0.25 / beat` and accelerating all the way down (`g'' > 0`, no braking
  crawl) into `g = 1` at a steep `DIVE_IMPACT_VEL = 1.8 / beat`. Landing has no dip at all: display gain carries
  the dive's overdrive (1.98) straight through and eases it back down to normal by Beat 3, and tracking
  keeps `TRACK_FLOOR = 0.05` so the strongest structure at the singularity stays drawn through landing.
  `landingBounce(b)` is the exact unit-impulse response of a stiff damped harmonic oscillator
  (`SPRING_OMEGA_N = 8.4 rad/beat`, `SPRING_ZETA = 0.75`, a single damped catch shown at `LANDING_KICK = 0.1` of the impact), matched $C^1$ in log-scale and twist
  velocity across the landing and returning to exact `0` at `b = 0` for seam closure.
- **Heavy 2D Kalman camera**: `swarm_step.wgsl` reduces the live intensity-weighted ($\text{prio}^2$)
  center of mass of active particles in chamber space (`2.0×` overscanned chamber). A constant-velocity
  `KalmanTracker2D` (`predict` every tick, `update` only on fresh async GPU packets) tracks that
  center of mass 1:1, with no forced pans: at landing it is moved onto the exit zone (where the landing
  flow carries the mass, and the bloom-out pivot) keeping its momentum (`moveTo`), and simply follows the
  swarm from there. A slow seamless idle wander (`CAMERA_WANDER = 0.025`, Lissajous, whole cycles) is
  layered on top so the frame never rests; it fades in after landing and out through the Bar 8 coil. The offline
  track (`buildKalmanTrack`, used by tests/export) mirrors this with an acquisition- and crisis-weighted
  centroid, sampled by a C1 Catmull-Rom spline that never interpolates across a re-seed. Focus-pull zoom
  engages only after emergence (`FOCUS_ENGAGE_BEATS`). Live and offline share one tuning,
  `CAMERA_Q_ACC = 0.28` / `CAMERA_R_MEAS = 0.2` (half-covers a step in ~1.6 s, no overshoot); the slow
  whole-loop rest twist peaks just under ±7°.
- **Physical camera roll** (`buildAlignTrack`, a periodic per-frame simulation): the dive pumps in angular
  momentum (`ROLL_DIVE_TORQUE`, in the dive's twist direction) that carries through the landing and
  coasts with light friction (`ROLL_FRICTION`); from `ROLL_SERVO_FRAC = 0.05` of the way through each segment a damped
  spring servos the roll to square the camera up `ALIGN_STRENGTH = 0.6` of the way to the world's nearest
  landscape orientation, releasing again before the next dive. The overscan was raised to 2.0 so the
  rolled viewport still has pan headroom. Post-swarm camera projection runs in
  `swarm_display.wgsl`, so camera pan/zoom/twist/bounce causes zero swarm raster churn.
- **Crisis follows the active zone**: the crisis (zone flare, drain of the rest, suction `targetPull`,
  crisis sprouts and branching, flaring current) runs on per-zone weights. The exit zone hosts it from
  landing; at `ACTIVE_HANDOVER = 0.5` (mid-segment) it crossfades to the new target over
  `HANDOVER_BEATS = 2`, the suction centre gliding across so the mass streams to the target.
- **Pass-through wormhole flow**: during the dive the singularity sweeps tens of cells/frame through
  chamber space (the pan unwinds to centre), far past the tracking ceiling. The flow is therefore the
  exact frame-to-frame map `p' = w + zoomRatio·R·(p − w_prev)`, starting on the first dive frame, so
  the dense mass rides the singularity and the camera passes straight through it.

### WebGPU scene & particle swarm (`src/gpu/`)
- **Scene renderer (`sceneRenderer.ts`, `scene.wgsl`, `postShaders.ts`)**: evaluates nested `XfOp`
  stacks on GPU into an offscreen priority texture, then runs 4× downsample + tight/wide box blur +
  priority combine.
- **100% GPU-resident swarm (`swarmEngine.ts`, `swarm_*.wgsl`)**:
  - `tracked-curved` default transport: histogram cutoff selection → local 4-cell tracking claims →
    stream compaction → GPU radix sort by Hilbert key → Hilbert pairing → curved whorl + capture-zone
    integration → 3×3 optical-depth density splat (`swarm_display.wgsl`).
  - Live double-buffered async telemetry exposes resolved/flying counts per zone, live $\text{prio}^2$
    centroid, and diagnostic invariants (`VIS / FLY / PRK`, `NEG / LST / OOB / DRK`).

### Overlay (`src/overlay/glitch.ts`, `src/overlay/overlayRenderer.ts`)
- Pixel-snapped, opaque `#ff9424` 1px boxes, graph edges, and upright screen-plane Hershey Simplex stroke text (`hershey.ts`, laid out by `hersheyText.ts`, stroked 2px, no bold; two sizes only: `TEXT_LARGE` zone numerals, `TEXT_MEDIUM` everything else) on a
  separate Canvas 2D layer driven by live GPU zone telemetry (confidence = `resolved / (resolved + flying)`).
- **Active zone** (`ZoneAnchor.active`): outside startup there is always exactly one: the dive target
  while diving (outer box, then its inset via the zero-gap handoff); otherwise the crisis zone: the zone
  we came through, then the new target once the crisis there has become visible (its level
  `pre · x` reaches `ACTIVE_VISIBLE = 0.2`), so the reticle trails the handover like a detector
  catching up with the flow (beat ~17.3 of 32; ~31 in the long first segment). Its reticle is always drawn, even
  while the rest of the overlay has lost lock, never drops out, keeps a legible minimum size
  (`ACTIVE_MIN_R`), and is drawn as a double box (second box 4px outside the first).
- `overlayLocked(frame)` gates the rest of the layer: lost below `MIN_OVERLAY_GAIN`, at saturation (`>= 2.0`),
  and through the dive's punch-through (Phase B, wormhole `zoomRatio > 1`, from `g > PHASE_SPLIT = 0.2`).
- **Insight** (`frame.insight`, from `BloomScene.insightStages`): `0` suppresses graph edges and lore
  text, `1` adds edges plus one `hypothesis` syzygy edge from `WRONG_CHORDS`, `2` adds lore. `TextOp.role`
  tags lore text.
- **Tracker internals** (`tracker.ts`): `trackerGeometry` projects the Kalman readout (`position`,
  `velocity`, `sigma`) and its `TrackerTrail` through `frame.cameraOp`; all of it is drawn with
  axis-aligned 1px `fillRect`s (no antialiasing). The trail clears on `kalmanReset`. Export runs its own
  `TrackerScope` on the measured centroid, since its camera uses the offline track.

### Export (`src/export/exporter.ts`)
- Deterministic offline WebGPU render-and-capture for PNG stills, 5 s clips, and seamless 48 s MP4
  loops (with Hilbert-matched end-to-start particle loop closure) via WebCodecs + `mp4-muxer`.
