# CLAUDE.md

A seamless looping realtime WebGPU motion-graphics piece of the CCRU numogram. `.plex/notes.md` is
the source of truth for the **aesthetic principles** (§1) and the **algorithms** (§2); the README is
deliberately short and cryptic, so keep it that way. Read §1 before
any visual change, and §2 before touching zoom, bloom, swarm, camera, or overlay code.

## Where things stand
- **Every tuning knob lives in `src/config.ts`** (grouped by subsystem). Add new knobs there, not
  in the module that uses them. WGSL cannot import it: mirror and test (see `CHAMBER_OVERSCAN`).
- The project is a standalone **TypeScript + WebGPU** web app (Vite + Vitest + `@webgpu/types` +
  `mp4-muxer`, managed via `pnpm` and `Justfile`), replacing the earlier Python/pycairo prototype.
- Live dev server: `just dev` (`http://localhost:5173`); tests: `just test` (148 Vitest unit +
  WGSL static hygiene tests); production check: `just build` (`tsc --noEmit && vite build`).
- Loop & pacing: `48 s` = `112 beats` at `140 BPM` (`1440` exact frames at `30 fps`), 3 dives
  closing `[7, 5, 1]` over `[48, 32, 32]` beats. Inside each 32-beat (8-bar) cycle: Bar 1 stiff
  spring settle + gain ramp to full on Beat 3 + whole-system sprouting → Bars 2–7 atrophy elsewhere
  + open 4-generation crisis recursion on the active node + early peripheral tracking loss/suction →
  Bar 8 gravitational singularity collapse + lock → Bar 8 Beat 4 two-phase singularity pass-through
  dive → Beat 1 carries the overdrive through and eases back to normal (no dip; a white frame only with
  `FLASH` on).
- Camera: heavy constant-velocity `KalmanTracker2D` tracks the live GPU intensity-weighted
  (`prio²`) particle center of mass 1:1 inside a `2.0×` overscanned chamber (predict every tick,
  update only on fresh async telemetry packets). `sceneZoom` runs pre-swarm in chamber space so
  screen-space particle size stays constant on zoom-in; post-swarm camera projection in
  `swarm_display.wgsl` prevents ±1-cell raster churn.
- Swarm transport: 100% GPU-resident `tracked-curved` default (`0.1:0.4` speed, `density` optical
  depth capped at `0.88`, `densityScale = 0.38` controlling particle count while keeping constant
  ~580 viewport vertical cells).
- Audio (`140 BPM` Web Audio synth), mid-loop gain flicker (`FLICKER`) and white flashes (`FLASH`,
  `?flash=1`) all default **OFF** and live inside the `Tab` debug pane.
- **Active zone:** outside startup exactly one zone anchor is `active` every frame and its reticle is
  always shown (even with the overlay unlocked); a full-loop test enforces it.
- **Photosensitivity:** `FLASH` (`BloomScene.whiteFlash`) gates every 1-frame white frame (cold boot,
  shock relock, dive landing). With it off, `signalGain` must never reach the `2.0` white rail, even
  with `FLICKER` on; a test sweeps the whole loop to enforce it. Keep any new bright effect under it.
- **Regimes:** each segment has its own swarm material (`REGIMES`: whorl incl. handedness, speed,
  crisis pull, branch spread), crossfaded only across the dive by `regimeAt(t)` (periodic). Keep
  `pull <= 1` (`TRACK_R` ceiling); the Bar 8 coil always restores full suction.
- **Insight:** the overlay's model grows per segment (`INSIGHT_STAGES`: detect → topology with one
  wrong `hypothesis` chord summing to 10 → lore). Tests about lore or edges themselves set
  `scene.insightStages = [2, 2, 2]`; staging is tested in `insight.test.ts`.
- **Tracker internals:** the overlay draws the Kalman estimate (±2σ crosshair, lead, trail) with
  axis-aligned 1px `fillRect`s only. Clear the trail on every `kalmanReset` or tracker reset.
- `MESH-nn` numbering uses `mesh = a(a−1)/2 + b`; it matches two remembered anchors but is
  unverified. Check a CCRU source before treating it as lore.

## Causality (design rule)
- The diagram (sprouting, timeloop activation, crisis) drives the particle swarm; the swarm drives (or
  must appear to drive) the overlay and the camera. No forced camera pans: the camera is the Kalman of
  the swarm's mass. The crisis runs on the active zone so the mass, the camera and the active reticle
  agree. Prefer live telemetry over scene-side proxies when changing overlay behaviour.

## How Joe works on this
- He runs `just dev` (`http://localhost:5173`) and judges live by eye, refining in small sharp notes.
- Fold each note cleanly (Test First), verify `just test && just build`, and report concisely so he
  can refresh and check.
- Overlay taste, in brief: allusive rather than explanatory, plain rather than Hollywood, one
  orange (`#ff9424`), opaque and aliased, labels in the screen plane, larger rather than smaller.
  The full rules are in `.plex/notes.md` §1.

## Invariants that keep the loop seamless
- Animate with whole numbers of cycles per loop (`anim.wave/osc/travel` enforce this).
- Derive randomness from `hnoise(seed, …)`; never call `Math.random()`.
- Decide what recursive scenes draw from **screen-space size** (lens radius, label size), never
  recursion depth.
- Keep `landingBounce(0) === 0` and `landTrackBlend(0) === 0` so `t = 0` and `t = 1` match
  continuously across the loop seam. The one deliberate break: every landing (the seam included)
  shrinks the diagram to `EXPAND_FROM` (0.35, partly open, never a point) about the singularity and
  unfurls it over `EXPAND_BEATS` (it reads as emergence); the seam test checks `t = 0` is the `t = 1` world scaled, same orientation.
- Keep chamber-space geometry (`WholeDraw.ops`) free of camera jitter; apply camera pan, zoom,
  twist, judder, and landing bounce post-swarm via `cameraInv` in `swarm_display.wgsl`.
- Every invariant has a test in `tests/` (`bloom.test.ts`, `zoom.test.ts`, `layout.test.ts`,
  `swarm.test.ts`, `audio.test.ts`, `wgsl.test.ts`, `model.test.ts`, `tx.test.ts`, `anim.test.ts`, `config.test.ts`, `regime.test.ts`,
  `insight.test.ts`, `tracker.test.ts`).
  Write the failing test first.

## Gotchas
- **WGSL reserved keywords & two's-complement bitmasks:** `tests/wgsl.test.ts` checks all WGSL
  shaders for reserved keywords (`ref`, `target`, `self`, etc.) and guards `prev >= 0 && (prev & FAR_BIT) != 0`
  in `swarm_claim.wgsl` (`-1` has bit 30 set in two's complement!).
- **WebGPU storage buffer limit:** keep every compute/render pipeline strictly `<= 7` storage
  buffers (8 is the WebGPU default max).
- **Grid sharpness vs overscan:** keep `CHAMBER_OVERSCAN` (`2.0`, headroom for camera roll) matched across `src/core/bloom.ts`,
  `src/gpu/shaders/scene.wgsl`, and `src/gpu/swarmEngine.ts`, and always scale `gh` by
  `CHAMBER_OVERSCAN` in `src/main.ts` so particles stay sharp regardless of overscan or `densityScale`.
- **Tracking velocity ceiling (`TRACK_R = 4.0`):** any rapid crisis pull-in or geometry shift must
  stay `< ~2 cells/frame` so settled particles ride smoothly without eviction/re-matching jerk.
- **Async Kalman updates:** `pollTelemetryAsync` resolves asynchronously; call `liveKalman.update`
  only when `telemetry.seq` increments and `liveKalman.predict` on in-between ticks. Re-seed from
  `frame.kalmanReset` on landing and only `predict` while `frame.acquire` is set; `buildKalmanTrack`
  mirrors both so offline/export cameras match live.
