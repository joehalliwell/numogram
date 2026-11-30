# numogram

A seamless, looping realtime WebGPU motion-graphics piece of the CCRU numogram (the "decimal
labyrinth"), rendered from its arithmetic rather than drawn by hand.

The piece runs live in the browser on a beat-locked loop: the canonical numogram settling with
whole-system sprouting, non-active zones atrophying as the next Time-Circuit zone flourishes in
recursive branching, a heavy 2D Kalman gimbal tracking the live intensity-weighted particle centre of
mass, a smooth pre-dive coil into a short wormhole dive caught by a stiff damped harmonic spring
detent, all resolved by a fixed GPU particle swarm and read by a crisp, glitching analysis overlay.

Values live in code, not here: mechanism knobs are in `src/config.ts`, a voice's at the head of its
file in `src/audio/voices/`, a zone's content in its part (`src/score/zones/`). This document names knobs and
says what they do.

```sh
just install   # install pnpm dependencies
just dev       # live WebGPU dev server
just test      # Vitest unit + WGSL hygiene tests
just build     # strict tsc --noEmit + Vite production bundle -> dist/
```

Zero UI frameworks: strict TypeScript, WebGPU (WGSL compute + render shaders), Canvas 2D aliased
overlay, Web Audio synth locked to the loop's tempo (on by default from the first gesture; `M` toggles), and
deterministic in-browser PNG still & WebCodecs MP4 export (`mp4-muxer`).

### Controls
- `Tab` — toggle the diagnostic & export drawer (transport, particle density, shade mode, `FLICKER`,
  `INSIGHT`, `LOG`, `FLASH`, `AUDIO`, scrubber, PNG still / short clip / seamless loop MP4 export)
- `Space` — pause / resume
- `M` — audio on / off
- `L` — the log (beat counter and event lines) on / off
- URL `?mono=1` / `Tab` → `MONO` — monospaced Hershey text (default off)
- `0`–`9` / click a zone — steer the next dive into that zone. The latest pick always wins: it lands at
  once while the pick window is open (once the landing has unfurled, right up to the dive), otherwise
  as soon as the next one opens (`Steering`); a pick after the crisis handover hands the crisis over again. Unsteered with gates open (the default), the route
  journeys (`journeyNext`, `src/core/itinerary.ts`): it heads for the least-visited zone along the
  shortest path over the numogram's links, then picks the next, so every zone (the Plex included)
  comes round. With gates closed (`?gates=0`) each world dives along its syzygy's current: the
  Time-Circuit loops, Warp and Plex loop on themselves.
- Device shake — mechanical isolation-chamber shock & re-lock (clicking off a zone does nothing)
- URL params: `seed`, `transport`, `speed`, `density`, `shade`, `flicker`, `flash`, `audio`, `log`,
  `insight=full|staged` (defaults in `DEFAULTS`)

---

## 1. Aesthetic choices and principles

These were arrived at by iteration; the rejected options matter as much as the kept ones.

### The frame
**Exploring a strange hyperbolic space with a low-resolution, noisy, quasi-quantum device, with
crisp analysis superimposed.** Two layers, never confused:

| | The data (the space) | The instrument (the overlay) |
|---|---|---|
| Medium | a fixed GPU swarm of particles | Hershey Simplex stroke text (OpenCV's `FONT_HERSHEY_SIMPLEX`) and 1px lines |
| Colour | monochrome translucent grey → pale | a single accent colour (`ACCENT`) |
| Opacity | optical-depth density capped below white | fully on or off; no semi-transparency, no antialiasing |
| Resolution | crisp coarse grid of constant viewport cell count, inside an overscanned chamber | pixel-snapped, extremely crisp |
| Behaviour | flows, whorls, locks tightly on crisis, loses tracking on shock | jitters, drops out, misclassifies |

### Quantum
- **Observation collapses the swarm.** Unobserved particles are drawn in superposition, flickering
  between `QUANTUM_STATES` candidate cells within `QUANTUM_SMEAR_CELLS`; inside a reticle the detector
  drew they collapse to their true cell. The always-watched active zone is the crispest thing on screen
  (Zeno); lost lock dissolves the rest into probability. To keep fine detail the spread has a shape: a
  ground state (`QUANTUM_GROUND`: most frames a particle is drawn home, so structure reads through) and
  bound vs free (`QUANTUM_BOUND`: settled particles are far more localised than flying ones).
- **Shot noise.** The display counts photons: each cell's density is a Poisson draw of `QUANTUM_SHOT_PHOTONS`
  per unit density, so dim regions are grainy and dense structure stays smooth.
- **Black snow.** A world can absorb light instead of emitting it: the regime's `snow` mixes the
  display to dark flakes on a `SNOW_GROUND` grey (`SNOW_INK`: higher = darker). Only zone 0, the
  Plex's void, has it. Unlike the rest of the material it changes only after a landing (in within
  `SNOW_RELEASE_BEATS`), so no light leaks in during a dive; out of zone 0's cut it is gone at once,
  so the next world (and its `FLASH` frame) lands fully lit.
- **Blind worlds.** A zone can blind the analysis to parts of the lore (`ZoneEnv.blind`: `gates`,
  `rites`, or `analysis`: everything but its own current and its own reticle, not even the next
  zone's active reticle; the HUD stays): zone 0, flatline and loss of signal, sees nothing but the way out (`frame.sees`).
- **Claustrophobia.** Zone 0 has one numogram link, so one way out unsteered (the user's pick still
  wins); `regime.close` (scene zoom multiplier) presses the camera in and its crown is compact.
  A `straight` zone's exit dies: it fades to black over `DEATH_FADE_BEATS`, then stays pure black
  for `DEATH_DARK_BEATS` (never less than the dive) up to the cut (`deathLevel`, shared by picture and
  sound: the world bus tapers with it, `DEATH_AUDIO_LAG_BEATS` behind, to `DEATH_AUDIO_FLOOR`, so the black holds only the lab's
  metronome and servos; the score is already gated by the swarm's gain).
  The dive still runs, unseen in the black, so the swarm goes through the singularity and the next
  world lands like any other (freezing the world instead left the mass spread out and it swirled in).
  The roll rides that dive's calm variant (no `ROLL_DIVE_TORQUE`), rejoining the
  normal roll at the next launch.
- **Darkness.** In a snow world the ground darkens into the crisis (`SNOW_CRISIS_DARK`; the overdrive
  never brightens it, blackout still does). The landing out of it smashes (`SMASH_*`: a plosive pressure swell from
  `SMASH_SWELL_EIGHTHS` early, the whole mix dipping to `SMASH_DIP_LEVEL` for the last `SMASH_DIP_EIGHTHS`,
  released on Beat 1 into a boom, a blast and a white-noise splash, on the
  world bus so the new world's room and echo carry it; weighted by that world's snow). A visual big bang (radial burst, tiny unfurl) was tried and
  looked worse than the ordinary landing.
- Both change only where particles are *drawn*; tracking, telemetry and the Kalman centroid see the
  true positions. `Tab` → `QUANTUM` (or `?quantum=0`) draws the swarm classically.

### Hyperstition: allude, never explain
- No text explains what you are seeing. Titles, taglines and didactic labels (`x+y=9`) were cut.
- What stays is lore and measurement: zone numerals, gates by cumulation (`Gt-36`), region names
  (`WARP`, `PLEX`, `TORQUE`), demon names in lower case (`djynxx`), mesh crossings with their
  demon and its epithet (`MESH-30 8::2 nammamad` / `mirroracle`), and the instrument's log: its
  beat counter in Tic Xenotation and its event lines. (A portal-driven zone-path log, `7 > 5 > [1]`, was cut.)
- The detector's mistakes are numogrammatic: a low-confidence zone is misread as its syzygetic
  twin (`z_3` shows up as `z_6`), and portal entries classify through `[_]` / twin / `[z]`.

### Not Hollywood
- Plain 1px computer-vision detections rather than glossy HUD furniture.
- A little messiness in the labels is good for verité; overlaps are allowed.
- **Rite paths.** In the lore stage a crossing demon performs one of its rites: the route (verbatim
  from the Pandemonium Matrix) traced in 1px dots along the diagram's own edges (syzygy chords, current
  and gate curves), with a small box at its head, over the crossing window. No label: the path is the
  lore.
- **One case:** everything the overlay writes is lower case; fields are separated by spaces and each
  field is one underscore-joined segment (`mesh_30 8::2 nammamad`, `keeper_of_old_terrors`,
  `torque`, `gt_36`). `overlayCase` lower-cases and turns word hyphens into `_` at draw time;
  a multi-word field is joined with `segment` where the label is built.
- **Labels live in the 2D screen plane.** They follow their element's position but never scale
  with the zoom: one fixed size per kind. Text never rotates; rotation acts on points, not on the
  drawing context.

### Abundance, recursion, and motion
- Post-dive rest settles with balanced sprouting across all ten zones (mostly delicate subordinate
  echoes, with rare ghostly larger echoes kept sparing).
- Across each 8-bar macro cycle, non-active zones die away while the active Time-Circuit zone
  (`7 → 5 → 1 → 7`) flourishes in coherent fractal recursion, coils smoothly over Bar 8, and detonates
  into a wormhole dive caught by a stiff damped spring detent.
- Particles whorl in flight and move slowly by default: fast flights read as cheap.
- **Each world is a different material.** A per-segment regime (`REGIMES`) sets whorl handedness and
  curl, flight speed, crisis suction and branch sprawl, so the three worlds move unlike each other.
  It changes only across a dive.

### The analysis learns
- The overlay's model of the diagram grows across the loop (`INSIGHT_STAGES`): the first world it only
  detects (reticles, readouts); the second it maps (syzygies, currents) and is confidently wrong once
  (a chord pairing to ten, not nine); the third it decodes (gates, demons, mesh crossings) and withdraws
  the wrong chord. It starts over at the seam. `Tab` → `INSIGHT` (or `?insight=staged`) stages it;
  the default is the full overlay throughout.
- It also watches the robot: the Kalman estimate as a fixed boresight crosshair (viewport centre,
  never perturbed) with the observed tracking error
  (`kf` readout), a dotted lead to where it predicts the mass shortly, 1px dots of its recent
  estimates, and the roll servo: a dotted horizon at the camera roll that, while the servo is engaged,
  squares up onto two small target boxes (`rl` readout, `angle > target`).

### The numogram is arithmetic
Geometry is derived, not decorated: syzygies sum to nine, currents are differences, gates are
digitally reduced triangular numbers. Tests tie every drawn arrow to the arithmetic it depicts.

### Rejected along the way
- **Amber CRT** (bloom, scanlines, chromatic offset): handsome but hackneyed.
- **Oscilloscope graticule** (dotted division grid on the glass): better without it.
- **Flat 1-bit dither**: no particle conservation.
- **Gloop** (blur + threshold into liquid blobs) and **cross sprites** (each cell stamped as a `+`):
  tried as display optics, both bad.
- **Flow advection**: screen-fixed line rasterisation caused ±1-cell churn and grey haze.
- **Superimposed coronal rays / synthetic vortex pull** on activating zones: looked superimposed
  and shredded particles off the recursive branches.
- **Labels scaled with the zoom**, **two-tone overlays**, **explanatory copy**, **mid-loop gain
  flicker by default** (it lives behind a toggle in the `Tab` pane).

---

## 2. Algorithms

### Model (`src/core/model.ts`, `src/core/tx.ts`)
- **Digital reduction**: repeated digit-sum to a single zone.
- **Syzygies** `(9−z, z)`; **current** = difference; **current cycle** by following currents
  (Time-Circuit `7 → 5 → 1`, Warp `3 → 3`, Plex `9 → 9`).
- **Gates**: `Gt(n) = reduce(n(n+1)/2)`.
- **Pandemonium**: 45 demons, one per pair `a > b`, numbered `mesh = a(a−1)/2 + b` (it reproduces the
  Mesh grid row by row and all five syzygetic Mesh numbers). Every demon is named (`PANDEMONIUM` in
  `model.ts`) and classed by region: chronodemons inside the Time-Circuit, xenodemons inside Warp and
  Plex, amphidemons crossing between. Names and pairs are verified against *Ccru: Writings
  1997–2003* (its roster; the Pandemonium Matrix extracts there spell a few variants).
- **Tic Xenotation** (Barker): `2 = ':'`, the k-th prime is `'(' tx(k) ')'`, products concatenate;
  a parser inverts it (round-trip tested).

### Geometry (`src/core/layout.ts`)
- The canonical upright diagram is authored in reference coordinates (zone centres, current and
  gate Béziers), rotated a quarter turn counter-clockwise (Warp left, Plex right) and fitted to
  landscape or portrait frames.
- Paths are polylines sampled by arc length, trimmed to zone discs.

### Seamless looping (`src/core/anim.ts`)
- Mechanism knobs live in `src/config.ts`, grouped by subsystem (voices and parts keep their own).
- Every frame is a function of loop phase `t ∈ [0, 1)` over `LOOP_SECONDS` (`LOOP_BEATS` at `BPM`,
  an exact number of frames at `FPS`; `config.test.ts` checks they agree).
- All motion uses whole numbers of cycles per loop (`wave`, `osc`, `travel` reject non-integers).
- Pseudo-randomness is hashed via `hnoise(seed, …)`; never `Math.random()`.
- **Regimes** (`regime.ts`) are held through each segment and smoothstep-crossfaded from the start of the
  dive to `REGIME_SETTLE_BEATS` after landing, wrapping at the seam. Whorl and speed go to the GPU step
  uniforms (`whorl`, `speedScale`); `pull` softens only the Bars 2–7 peel (the Bar 8 coil restores full
  suction); `spread` scales crisis branch lengths.

### Recursive zoom (`src/core/droste.ts`)
- Each zone holds a **tanh fisheye** miniature of the whole:
  `Φλ(v) = λ·tanh(|v|/λ)·v/|v|`, canted to preview the next stage orientation, a little shy of it.
- A **descent** into zone `n` uses log-magnification depth `g ∈ [0, 1)`:
  - `size(g) = size0·(R/size0)^g`, `λ(g) = λrest/(1−g)` (relaxing smoothly to identity);
  - `outer` zooms by `Z = size/size0` while rotating rigidly alongside `child`.
- Visibility and detail thresholds are decided purely from **screen-space size**, never recursion
  depth, so the end of one descent matches the start of the next.

### Bloom, crisis recursion, Kalman tracking & physical detent (`src/core/bloom.ts`)
- **Macro cycle**: one dive per Time-Circuit zone, closing `[7, 5, 1]` over `SEG_BEATS`: one 8-bar
  phrase per world, so each world is the same length (`LOOP_FRAMES` must stay a whole number).
- **Crisis recursion**: Bar 1 settles with balanced whole-system sprouting. Across Bars 2–7
  non-active zones atrophy while the active node grows coherent, per-frond-salted multi-generation
  trees branching from peripheral stamp vertices. Across Bar 8 the whole crown smoothly coils inward
  below `TRACK_R` before the dive launches out of it.
- **Remerge + post-landing bloom-out**: on the landing frame a one-frame flow carries the particle mass
  from the singularity onto the zone the dive passed through, which sits at screen centre and is the
  zoom pivot. The diagram then unfurls out of it in view, from a partly open start (never a point):
  `sceneZoom` is multiplied by `EXPAND_FROM → 1` with a log-space smoothstep from `EXPAND_START` to
  `EXPAND_BEATS` (sparse emergence, forms open early in Bar 1). Each unfurl frame emits
  a `"carry"` flow, the exact frame-to-frame map `p' = w + (s_k / s_{k-1})·(p − w_prev)`, so the swarm
  is carried open with the geometry instead of flying out to find it (the shader's carry mode keeps
  tracking state; only `"dive"` flows pinch, punch through or drop the overlay).
- **Tracking acquisition (the reverse of crisis loss)**: from `ACQUIRE_START` over `ACQUIRE_BEATS` a
  radial front (`frame.acquire.r`, masked per fragment in `scene.wgsl`) spreads from the remerged zone;
  priority, and so particles, exist only inside it. Zone reticles follow a lagged `formed` radius
  (`ACQUIRE_FORM_LAG_BEATS`), so each appears once its form has taken shape, outward from the remerged zone, never
  all at once. Tracking also fades in over time: priority inside the front is scaled by `gain`
  (`ACQUIRE_RAMP_START`, `ACQUIRE_RAMP_BEATS`), so even the structures nearest the singularity emerge
  gradually, strongest first. While acquiring, idle particles wait at the singularity
  (`frame.fountain`) and fountain out as they are recruited, so every segment has a clear window where
  the whole diagram is formed before the crisis drains it.
- **Current fade-up**: the thick current arrows (bands, heads, flow dots) scale by `currentFade`,
  rising from `0` at landing to full by launch. Miniatures and the dive child carry `0`, so each world
  arrives with its currents already at zero.
- **Plunge dive + stiff spring catch**: `diveCurve` is a cubic Hermite in log-depth `g` leaving the
  coil at `DIVE_LAUNCH_VEL` and accelerating all the way down (`g'' > 0`, no braking crawl) into
  `g = 1` at a steep `DIVE_IMPACT_VEL`. Landing has no dip at all: display gain carries the dive's
  overdrive straight through (just under the white rail) and eases it back to normal early in Bar 1,
  and tracking keeps `ACQUIRE_FLOOR` so the strongest structure at the singularity stays drawn through
  landing. `landingBounce(b)` is the exact unit-impulse response of a stiff damped harmonic oscillator
  (`LANDING_SPRING_OMEGA`, `LANDING_SPRING_ZETA`, a single damped catch shown at `LANDING_KICK` of the impact),
  matched $C^1$ in log-scale and twist velocity across the landing and returning to exact `0` at
  `b = 0` for seam closure.
- **Heavy 2D Kalman camera**: `swarm_step.wgsl` reduces the live intensity-weighted ($\text{prio}^2$)
  centre of mass of active particles in chamber space (overscanned by `CHAMBER_OVERSCAN`). A
  constant-velocity `KalmanTracker2D` (`predict` every tick, `update` only on fresh async GPU packets)
  tracks that centre of mass 1:1, with no forced pans: at landing it is moved onto the exit zone (where
  the landing flow carries the mass, and the bloom-out pivot) keeping its momentum (`moveTo`), and
  simply follows the swarm from there. A slow seamless idle wander (`CAMERA_WANDER`, Lissajous, whole
  cycles) is layered on top so the frame never rests; it fades in after landing and out through the
  Bar 8 coil. The offline track (`buildKalmanTrack`, used by tests/export) mirrors this with an
  acquisition- and crisis-weighted centroid, sampled by a C1 Catmull-Rom spline that never interpolates
  across a re-seed. Focus-pull zoom engages only after emergence (`CAMERA_FOCUS_BEATS`). Live and
  offline share one tuning (`CAMERA_Q_ACC`, `CAMERA_R_MEAS`; heavy, no overshoot); the slow whole-loop
  rest twist stays small.
- **Physical camera roll** (`buildAlignTrack`, a periodic per-frame simulation): the dive pumps in angular
  momentum (`ROLL_DIVE_TORQUE`, in the dive's twist direction) that carries through the landing and
  coasts with light friction (`ROLL_FRICTION`); from `ROLL_SERVO_FRAC` of the way through each segment a
  damped spring (`ROLL_SERVO_OMEGA`, `ROLL_SERVO_ZETA`) servos the roll to square the camera up `ROLL_SERVO_STRENGTH` of
  the way to the world's nearest landscape orientation, releasing again before the next dive. The
  overscan leaves the rolled viewport pan headroom. Post-swarm camera projection runs in
  `swarm_display.wgsl`, so camera pan/zoom/twist/bounce causes zero swarm raster churn.
- **Crisis follows the active zone**: the crisis (zone flare, drain of the rest, suction `targetPull`,
  crisis sprouts and branching, flaring current) runs on per-zone weights. The exit zone hosts it from
  landing; at `CRISIS_HANDOVER_FRAC` of the segment it crossfades to the new target over `CRISIS_HANDOVER_BEATS`,
  the suction centre gliding across so the mass streams to the target.
- **Pass-through wormhole flow**: during the dive the singularity sweeps far past the tracking ceiling
  through chamber space (the pan unwinds to centre). The flow is therefore the exact frame-to-frame map
  `p' = w + zoomRatio·R·(p − w_prev)`, starting on the first dive frame, so the dense mass rides the
  singularity and the camera passes straight through it.

### WebGPU scene & particle swarm (`src/gpu/`)
- **Scene renderer (`sceneRenderer.ts`, `scene.wgsl`, `postShaders.ts`)**: evaluates nested `XfOp`
  stacks on GPU into an offscreen priority texture, then downsamples, box-blurs (tight and wide) and
  combines priority.
- **100% GPU-resident swarm (`swarmEngine.ts`, `swarm_*.wgsl`)**:
  - `tracked-curved` default transport: histogram cutoff selection → local tracking claims →
    stream compaction → GPU radix sort by Hilbert key → Hilbert pairing → curved whorl + capture-zone
    integration → optical-depth density splat (`swarm_display.wgsl`).
  - Live double-buffered async telemetry exposes resolved/flying counts per zone, live $\text{prio}^2$
    centroid, and diagnostic invariants (`VIS / FLY / PRK`, `NEG / LST / OOB / DRK`).

### Overlay (`src/overlay/glitch.ts`, `src/overlay/overlayRenderer.ts`)
- Pixel-snapped, opaque single-orange 1px boxes, graph edges, and upright screen-plane Hershey Simplex
  stroke text (`hershey.ts`, laid out by `hersheyText.ts`, proportional, or monospaced in `HERSHEY_MONO_ADVANCE` cells with `MONO` (`?mono=1`, default off), no bold; two sizes only: `TEXT_LARGE` zone
  numerals, `TEXT_MEDIUM` everything else) on a separate Canvas 2D layer driven by live GPU zone
  telemetry (confidence = `resolved / (resolved + flying)`).
- **Active zone** (`ZoneAnchor.active`): outside startup there is always exactly one: the dive target
  while diving (outer box, then its inset via the zero-gap handoff); otherwise the crisis zone: the zone
  we came through, then the new target once the crisis there has become visible (its level `pre · x`
  reaches `ACTIVE_FOLLOW_LEVEL`), so the reticle trails the handover like a detector catching up with the
  flow. Its reticle is always drawn, even while the rest of the overlay has lost lock, never drops out,
  keeps a legible minimum size (`ACTIVE_MIN_R`), and is drawn as a double box (`ACTIVE_GAP_PX` apart).
- **Instrument HUD** (`isHud`: the TX beat counter and event lines, the `kf` crosshair with its roll
  servo) is constant: drawn every frame at full strength, before and regardless of the lock below.
  The beat count and event lines are behind `LOG` (default off; `L` toggles); the crosshair is always on.
- **Log** (`log.ts`, behind `LOG`): the instrument's log, read off consecutive frames (dive,
  landing, the next hop (`next`, `frame.next`), the planner's new destination (`seek`, from
  `Itinerary.destination` via `frame.seek`), tracking
  lost/back, refocus, rx lost/back, mesh lost), worded by `LOG_TEXT` after
  the reporting subsystem's prefix (`LOG_SUBSYSTEM` -> `LOG_PREFIX`: the sensing instrument and the drive),
  printed whole (no typing effect: not Hollywood), the last `LOG_LINES` stacked above the counter,
  in the log's own size and line pitch, shared with the beat counter (`LOG_SIZE`, `LOG_LINE_SPACING`):
  the one exception to the two text sizes.
  HUD: it never drops out with the analysis. A line may list variants (picked per moment). Intercepts
  (`LOG_INTERCEPTS`, per zone, on `LOG_INTERCEPT_BEATS` after landing) print what the instrument
  picks up there, bare, as a reading with its AQ value (`read {aq} {text}`, `src/core/aq.ts`): the stubs are verbatim from `.plex/lore` and unverified until checked against the book.
- `overlayLocked(frame)` gates the rest of the layer: lost below `OVERLAY_MIN_GAIN`, at the white rail,
  and through the dive's punch-through (Phase B, wormhole `zoomRatio > 1`, past `DIVE_PHASE_SPLIT`).
- **Insight** (`frame.insight`, from `BloomScene.insightStages`): `0` suppresses graph edges and lore
  text, `1` adds edges plus one `hypothesis` syzygy edge from `INSIGHT_WRONG_CHORDS`, `2` adds lore. `TextOp.role`
  tags lore text.
- **Rare faults** share one deterministic schedule (`segmentEvents`, `src/core/schedule.ts`): at most
  one event per segment, in Bars 2–7, never across a landing or the seam.
- **Telemetry dropout** (`src/core/dropout.ts`): `TELEMETRY_DROPOUTS` times a loop the readback link stalls for
  `TELEMETRY_DROPOUT_BEATS`. `TelemetryLink` holds the last good packet: the Kalman only predicts, so
  the camera and crosshair coast on their last velocity, the overlay reads stale counts, and the first
  packet back pulls the camera in with a residual spike. `buildKalmanTrack` predicts through the same
  stalls, so export matches live.
- **Focus hunting** (`src/core/focus.ts`): `FOCUS_HUNTS` times a loop the display loses focus for
  `FOCUS_HUNT_BEATS` and racks back (Gaussian blur of the density grid, peak sigma `FOCUS_HUNT_CELLS`,
  window mirrored in `swarm_display.wgsl`). It rides `frame.defocus`, so export blurs alike.
- **Tracker internals** (`tracker.ts`): `trackerGeometry` pins the crosshair to the viewport centre and
  projects the Kalman readout's motion (lead from `velocity`, `TrackerTrail`) through `frame.cameraOp`
  relative to the estimate, so camera transients (dive pan, judder, landing spring, wander) never move it; all of it is drawn with
  axis-aligned 1px `fillRect`s (no antialiasing). The crosshair is a fixed size (`TRACKER_ARM`); the
  `kf` readout is `residual`, the smoothed RMS innovation (`TRACKER_RESIDUAL_TAU`), not the filter
  covariance: with fixed Q, R and a steady update rate the covariance converges to a data-independent
  constant. The roll horizon comes from `frame.roll` (`BloomScene.rollState`: the physical roll from
  `buildAlignTrack`, the servo's square-up goal, and its engagement); target marks show above
  `TRACKER_SERVO_SHOW`, and the readout wraps the roll, which can wind whole turns. The trail clears on
  `kalmanReset`. Export runs its own `TrackerScope` on the measured centroid, since its camera uses the
  offline track.

### Export (`src/export/exporter.ts`)
- Deterministic offline WebGPU render-and-capture for PNG stills, short clips, and seamless full-loop
  MP4s (with Hilbert-matched end-to-start particle loop closure) via WebCodecs + `mp4-muxer`.
