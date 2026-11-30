# CLAUDE.md

A seamless looping realtime WebGPU motion-graphics piece of the CCRU numogram. `.plex/notes.md` is
the source of truth for the **aesthetic principles** (§1) and the **algorithms** (§2); the README is
deliberately short and cryptic, so keep it that way. Read §1 before
any visual change, and §2 before touching zoom, bloom, swarm, camera, or overlay code.

## Where things stand
- **Knobs live in three places:** mechanism knobs in `src/config.ts` (grouped by subsystem); an entry
  voice's own knobs at the head of its file in `src/audio/voices/`; a zone's content in its part
  (`src/score/zones/zN.ts`). Add a knob there, never inline in a function body. WGSL cannot import
  config: mirror and test (see `CHAMBER_OVERSCAN`).
- **Per-segment settings live in `SEGMENTS`** (beats, insight): never add a parallel per-segment
  array. Loop timing (`LOOP_BEATS`, `LOOP_SECONDS`, `SEG_BOUNDS`, `SEG_HOLDS`) is
  derived from it; don't hand-edit derived values. Names: subsystem prefix + unit suffix
  (`_BEATS`, `_SECONDS`, `_FRAC`, `_PX`, `_CELLS`).
- **Never restate values in docs or comments** (this file, `.plex/notes.md`, config comments): name
  the constant and say what it does, its units and direction ("higher = heavier"). Restated values
  go stale.
- The project is a standalone **TypeScript + WebGPU** web app (Vite + Vitest + `@webgpu/types` +
  `mp4-muxer`, managed via `pnpm` and `Justfile`), replacing the earlier Python/pycairo prototype.
- Live dev server: `just dev`; tests: `just test` (Vitest unit + WGSL static hygiene tests);
  production check: `just build` (`tsc --noEmit && vite build`).
- Loop & pacing: `LOOP_SECONDS` = `LOOP_BEATS` at `BPM`, an exact number of frames at `FPS`;
  one dive per Time-Circuit zone, closing `[7, 5, 1]` over `SEG_BEATS`. Inside each 8-bar cycle:
  Bar 1 stiff spring settle + gain ramp to full + whole-system sprouting → Bars 2–7 atrophy elsewhere
  + open multi-generation crisis recursion on the active node + early peripheral tracking
  loss/suction → Bar 8 gravitational singularity collapse + lock → end of Bar 8 two-phase singularity
  pass-through dive → the next Beat 1 carries the overdrive through and eases back to normal (no dip;
  a white frame only with `FLASH` on).
- Camera: heavy constant-velocity `KalmanTracker2D` tracks the live GPU intensity-weighted
  (`prio²`) particle center of mass 1:1 inside a chamber overscanned by `CHAMBER_OVERSCAN` (predict every tick,
  update only on fresh async telemetry packets). `sceneZoom` runs pre-swarm in chamber space so
  screen-space particle size stays constant on zoom-in; post-swarm camera projection in
  `swarm_display.wgsl` prevents ±1-cell raster churn.
- Swarm transport: 100% GPU-resident `tracked-curved` default (defaults in `DEFAULTS`; `density`
  shading is optical depth capped below white; `densityScale` sets particle count while the viewport
  cell count stays constant).
- Toggles live in the `Tab` debug pane; app defaults are in `DEFAULTS`. Mid-loop gain flicker
  (`FLICKER`) defaults **OFF**; audio (`M` toggles, `?audio=0`), full insight and white flashes (`FLASH`, `?flash=0` to disable)
  default **ON**. `BloomScene` itself defaults `whiteFlash` off (tests rely on it).
- **HUD is constant:** the beat counter, the event log and the `kf` crosshair (`isHud`, tracker) never
  drop out with the analysis (no lock gate, no text gate); a test sweeps the loop for it. The beat
  count and event log draw with `LOG` on (`DEFAULTS.log`, off; `L` toggles); the scene still emits the count.
- **Active zone:** outside startup exactly one zone anchor is `active` every frame and its reticle is
  always shown (even with the overlay unlocked); a full-loop test enforces it. The one exception: a
  world blind to the `analysis` (`ZoneEnv.blind`) draws only its own reticle (`frame.sees`), so
  after the handover the next zone's active reticle is hidden there (the anchor stays active).
- **Photosensitivity:** `FLASH` (`BloomScene.whiteFlash`) gates every 1-frame white frame (cold boot,
  shock relock, dive landing). With it off, `signalGain` must never reach the white rail, even
  with `FLICKER` on, whatever the score (`photosensitivity.test.ts` runs plain and adversarial
  fixture scores). Keep any new bright effect under it.
- **Regimes:** each world has its own swarm material (`ZoneEnv.regime`: whorl incl. handedness, speed,
  crisis pull, branch spread), crossfaded only across the dive by `regimeAt` (periodic). Keep
  `pull <= 1` (`TRACK_R` ceiling); the Bar 8 coil always restores full suction.
- **Insight:** the overlay's model grows per segment (`INSIGHT_STAGES`: detect → topology with one
  wrong `hypothesis` chord summing to 10 → lore). Tests about lore or edges themselves set
  `scene.insightStages = [2, 2, 2]`; staging is tested in `insight.test.ts`.
- **Tracker internals:** the overlay draws the Kalman estimate (fixed-size crosshair pinned to the
  viewport centre, never perturbed by the camera; lead and trail relative to it)
  and the roll servo (`frame.roll`: horizon + square-up target) with 1px `fillRect`s/dots only. The
  `kf` readout is `residual` (observed innovation RMS), never `sigma`: the covariance converges to a
  data-independent constant. Clear the trail on every `kalmanReset` or tracker reset.
- **Rites:** `model.ts` `RITES` (verbatim). Every rite runs between its demon's zones and every hop is a
  syzygy, current or gate (`hopKind`); `rites.test.ts` enforces both, so a mistyped rite fails.
- **Pandemonium:** `mesh = a(a−1)/2 + b` and all 45 names/pairs in `model.ts` are verified against
  *Ccru: Writings 1997–2003*. Never add lore from memory: check the primary text and cite it.
- **Zone lore:** `.plex/lore/` holds verbatim CCRU zone texts (sources in its README) for designing
  each zone's environment; still a secondary copy, so cite the primary text for anything on screen.

## Causality (design rule)
- **Score and mechanisms:** the score (`src/score`) says what each world is; the mechanisms
  (`BloomScene`, `TechnoEngine`, `regimeAt`, the pattern functions) are handed it as a `Score` or a
  `World` (`src/core/score.ts`) and ask it by zone. Each zone's part is one file,
  `src/score/zones/zN.ts`; only the entry points (`main.ts`, the exporter) import the parts
  (`score.test.ts`). A world's character is content: add it to its part, never as a
  `zone === n` branch in a mechanism. Pitch is content too: a part's `root` (the world's fundamental)
  and `motif` (the zone's chime); by principle the motif sounds the root, but nothing enforces it.
  The groove (`src/score/groove.ts`) is the score's rhythm layer:
  what the kit and bass play at each moment of a world. Mechanisms (`src/core`) and the score never
  import a renderer (`audio`, `gpu`); `layers.test.ts` enforces it.
- **Exits:** a world leaves by its part's `exit` (`src/core/exit.ts`): the dive by default (the
  engine's own), or a transition scene such as the drop (zone 0). Mechanisms ask the leaving world's
  `Exit` (level into the cut, spin, machinery, snow); a new transition is a new `EXITS` entry.
- **Steering:** a pick (`Itinerary`, keys/clicks) only sets the next dive target; the crisis then
  grows there and the swarm, camera and reticle follow as usual. Offline tables, export and tests
  follow the lore's `ROUTE`; only live frames read the itinerary.
- **Zone environments:** what a world is made of (`regime`), sounds like (`acoustic`) and its entry
  voice come from its zone's part (`src/score/zones/zN.ts`) by the zone it lands in (all ten have one), as does
  its stage cant (`stage`); the roll servo treats that cant as the world's horizontal
  (`alignTarget` is 0). The segment slot keeps only `beats` and `insight`.
- **Audio buses (`VOICE_BUS`):** the zone's own (diegetic) voices go through the world's FX chain;
  the non-diegetic techno (drone, kick, hat, snare, bass) goes through its own chain, coloured per
  zone by `ZoneEnv.techno` (the world's acoustic by default), never the world's chain itself;
  machinery is dry plus the low-passed machinery reverb. The lab (the zone motif,
  the servo motors, and the metronome where a world's groove asks for it) is outside the worlds:
  straight to the master gain, no FX at all.
- **Voices and the world clock:** each entry voice is one file in `src/audio/voices/` saying what it is
  made of (`build`), which worlds want it and what it does at each moment (`drive`, or `at`/`play`
  for one-shots); the engine owns summon, hold and dismiss (`src/audio/voice.ts`). Parts and voices
  cue against the world's own clock (`WorldClock`: stage, beats since landing, beats to the next
  landing or null while the hold is open), never against how long a world lasts, so a world can be
  held indefinitely. The closed loop is one schedule of that clock (`loopClock`).
- **Conceits:** deliberate bends of these rules, good for the art. Name every one here, so a bend is
  never mistaken for a bug or copied as a pattern:
  - *Observation:* the overlay's drawn reticles (`renderOverlay`'s return, one frame late,
    `observationWeights` → anchor `.w`) collapse the swarm's superposition. It touches only where
    particles are drawn in `swarm_step.wgsl` (`sp`), never `drawPos`, telemetry or the camera, so the
    swarm still drives the camera.
  - *The kick shakes the chamber:* the non-diegetic kick pumps visual gain and the swarm
    (`kickPump`, `kickImpulse` read the same `kickAt` the techno bus plays).
  - *The lab leaks into a world:* a groove can ask for the lab metronome (`groove.metronome`).
  - *A world blinds the analysis* (`ZoneEnv.blind`).
- The diagram (sprouting, timeloop activation, crisis) drives the particle swarm; the swarm drives (or
  must appear to drive) the overlay and the camera. No forced camera pans: the camera is the Kalman of
  the swarm's mass. The crisis runs on the active zone so the mass, the camera and the active reticle
  agree. Prefer live telemetry over scene-side proxies when changing overlay behaviour.

## How Joe works on this
- He runs `just dev` and judges live by eye, refining in small sharp notes.
- Fold each note cleanly (Test First), verify `just test && just build`, and report concisely so he
  can refresh and check.
- Overlay taste, in brief: allusive rather than explanatory, plain rather than Hollywood, one
  accent colour (`ACCENT`), opaque and aliased, hairline, lower case with space-separated fields, each one
  underscore-joined segment (`segment` when building a multi-word field, `overlayCase` at draw time), labels in the screen plane, larger rather than smaller.
  The full rules are in `.plex/notes.md` §1.

## Invariants that keep the loop seamless
- Animate with whole numbers of cycles per loop (`anim.wave/osc/travel` enforce this).
- Derive randomness from `hnoise(seed, …)`; never call `Math.random()`.
- Decide what recursive scenes draw from **screen-space size** (lens radius, label size), never
  recursion depth.
- Keep `landingBounce(0) === 0` and `landTrackBlend(0) === 0` so `t = 0` and `t = 1` match
  continuously across the loop seam. The one deliberate break: every landing (the seam included)
  shrinks the diagram to `EXPAND_FROM` (partly open, never a point) about the singularity and
  unfurls it over `EXPAND_BEATS` (it reads as emergence); the seam test checks `t = 0` is the `t = 1` world scaled, same orientation.
- Keep chamber-space geometry (`WholeDraw.ops`) free of camera jitter; apply camera pan, zoom,
  twist, judder, and landing bounce post-swarm via `cameraInv` in `swarm_display.wgsl`.
- Every invariant has a test in `tests/`. Write the failing test first.

## Tests: mechanisms, never content
- Test the mechanisms: the simulations (diagram, swarm, rig, the audio engine) and the scoring
  machinery (loop derivation, world resolution, dispatch on a part's fields). Drive them with made-up
  scores from `tests/support/fixtureScore.ts`, sketching only what the test is about.
- The score's content is Joe's to change by ear and eye: what a world plays, when, at what pitch,
  which zone has which voice or flag. A note that only changes content gets no new test: change the
  data and run the suite. Guarantees (photosensitivity, the constant HUD, stability bounds) hold for
  any score, so test them on adversarial fixtures.

## Gotchas
- **Refactor safety net (temporary):** while the score/mechanism split is in progress,
  `tests/equivalence.test.ts` pins every audio call and `SceneFrame` to the pre-refactor baseline in
  `tests/equivalence/`. Keep it green; run `just equiv-baseline` only for a change Joe asked for, and
  say so in the PR.
- **WGSL reserved keywords & two's-complement bitmasks:** `tests/wgsl.test.ts` checks all WGSL
  shaders for reserved keywords (`ref`, `target`, `self`, etc.) and guards `prev >= 0 && (prev & FAR_BIT) != 0`
  in `swarm_claim.wgsl` (`-1` has bit 30 set in two's complement!).
- **WebGPU storage buffer limit:** keep every compute/render pipeline strictly `<= 7` storage
  buffers (8 is the WebGPU default max).
- **Grid sharpness vs overscan:** `CHAMBER_OVERSCAN` lives in `src/config.ts` and is mirrored in
  `src/gpu/shaders/scene.wgsl` (`wgsl.test.ts` checks both, and that no TS module keeps a copy); always scale `gh` by
  `CHAMBER_OVERSCAN` in `src/main.ts` so particles stay sharp regardless of overscan or `densityScale`.
- **Tracking velocity ceiling (`TRACK_R`):** any rapid crisis pull-in or geometry shift must stay
  well under it (about half) so settled particles ride smoothly without eviction/re-matching jerk.
- **Async Kalman updates:** `pollTelemetryAsync` resolves asynchronously; call `liveKalman.update`
  only when `telemetry.seq` increments and `liveKalman.predict` on in-between ticks. Re-seed from
  `frame.kalmanReset` on landing and only `predict` while `frame.acquire` is set; `buildKalmanTrack`
  mirrors both so offline/export cameras match live. The same holds through a telemetry stall
  (`telemetryLost`): live goes through `TelemetryLink`, offline predicts on the same schedule.
