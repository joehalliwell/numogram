# CLAUDE.md

A seamless looping wallpaper of the CCRU numogram. `README.md` is the source of truth for the
**aesthetic principles** (§1) and the **algorithms** (§2). Read §1 before any visual change, and
§2 before touching zoom, bloom, swarm or overlay code.

## Where things stand
- `main` holds the current piece (bloom scene + swarm finish + analysis overlay); `sketch-3d` is
  the 3D orbit sketch, and `flow-advection` the shelved flow-field swarm (see below).
- Swarm transport: `tracked-curved` is the default (15 Nov 2026): `tracked`'s structure (local
  tracking, capture zone, eviction) with capture-zone close-ins that arc in on the swirl. Joe: its
  "organic mess has exactly the vibe"; checked by eye at 0:17, 0:29.5, 0:34 and 1:12
  (`out/clips-curved-check.mp4`). `hilbert` has the most purposeful motion but hazy structure;
  plain `tracked` left straight grey streaks. Speed default `0.1:0.4`; `0.1:1.0` is the candidate
  for more structure from fast particles.
- `MESH-nn` numbering uses `mesh = a(a−1)/2 + b`; it matches two remembered anchors but is
  unverified. Check a CCRU source before treating it as lore.
- `just install-wallpaper` still expects the old amber filename; the swarm movie is
  `out/numogram-swarm-1440p-<seed>.mp4`.

## Next up
- Direction (15 Nov 2026): keep prototyping in Python; the eventual target is probably a live web
  renderer with an adaptive particle count (instead of a 590 MB video). Prefer swarm logic that
  stays scale-free in the particle budget and parallelises (no long sequential greedy passes).
- Render speed: the scene workers dominate (≈3.3 worker-s/frame with 20 at once on this 6P+8E
  laptop CPU); x264 is ≈0.74 core-s/frame; the swarm step ≈90 ms is no longer the bottleneck.
  Next scene hot spots: `fish` (many small calls), sprout placement, `_poly` line_to loops.
- Watch the `tracked-curved` movie (`out/numogram-swarm-1440p-0.mp4`, 15 Nov 2026), especially
  the loop seam, which the clips don't exercise.
- Flow advection was tried and rejected by eye (15 Nov 2026, `out/clip34-compare.mp4`): more
  particles in flight, grey haze. Thin lines rasterise to a screen-fixed pattern that rigidly
  advected particles drift out of step with, so ±1-cell corrections churn every frame. Code
  (camera-only `Bloom.motion`, rider re-matching) is on `flow-advection`; don't revive it without
  a new idea for that churn.

Also open: the speed range for the default swarm (clips `out/old-compare.mp4`: 0.1:0.4 vs 0.1:1.0),
and a lighter re-encode of the movie for wallpaper use (CRF 26 4:4:4, or 4:2:0 for GPU decode).

## How Joe works on this
- He judges by eye: **stills first** (`still --scene bloom --finish swarm --t …`, ≈30 s each),
  then **short clips** (`just clip START TRANSPORT`, 60 frames from any moment, ≈15 s), and the full
  `just movie` (≈17 min) only when he asks for a movie.
- He refines in small notes, often mid-turn. Fold each note into the work in progress, show a
  still, and commit each accepted step on its own.
- Overlay taste, in brief: allusive rather than explanatory, plain rather than Hollywood, one
  orange, opaque and aliased, labels in the screen plane, larger rather than smaller. The full
  rules are in README §1.

## Invariants that keep the loop seamless
- Animate with whole numbers of cycles per loop (`anim.wave/osc/travel` enforce this).
- Derive randomness from `hnoise(seed, …, frame mod n)`; never draw it from an unseeded source.
- Decide what the recursive scenes draw from **screen-space size** (lens radius, label size),
  never from recursion depth. That is what makes the end of a descent equal the start of the next.
- Rotate points through `Xf` transforms and keep the cairo context unrotated, so text stays
  upright.
- The swarm is stateful: frames stream in order into one simulation; loop closure is the matched
  slide in `swarmrender.frames`. Stills must pass `n_loop`/`first` so they simulate at the true
  loop phase.
- Each invariant has a test (`tests/test_seam.py`, `test_zoom.py`, `test_bloom.py`,
  `test_particles.py`). Write the test first, as Joe's global rules require.

## Gotchas
- cairo `arc()` joins from the current point: start each arc with `new_sub_path()`, and stroke
  pending paths before any `fill()` (a label fill once filled the reticle brackets).
- In swarm mode `Droste.capture` is a list: `_text` records operations instead of drawing, and a
  `role=` gives each label a fixed screen size and a visibility threshold. New labels need a role.
- Single-digit gate cumulations (1, 3, 6) look like zone numerals in tests; filter by role or by
  digits that are only ever zones.
- Changing noise barely compresses: the swarm movie is ≈50 Mbps at CRF 20 with 4:4:4. 4:4:4 also
  rules out GNOME hardware decoding; mention the trade-off when proposing encodes.
- The shell is a toolbox container; host desktop changes (GNOME extensions) are Joe's to make.
