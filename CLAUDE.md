# CLAUDE.md

A seamless looping wallpaper of the CCRU numogram. `README.md` is the source of truth for the
**aesthetic principles** (§1) and the **algorithms** (§2). Read §1 before any visual change, and
§2 before touching zoom, bloom, swarm or overlay code.

## Where things stand
- Branch `zoom` holds the current piece (bloom scene + swarm finish + analysis overlay); `main` is
  still the first amber-CRT version, `sketch-3d` the 3D orbit sketch. Nothing is merged; ask Joe
  before merging.
- Swarm transport: `hilbert` (default) is the swarm Joe prefers: whorl, tracking losses,
  per-particle speeds, no local tracking. `tracked` adds local tracking, a capture zone and
  on-demand eviction (more structure at slow speeds), but its straight snapping moves left
  rectilinear grey artifacts Joe rejected (movie at 0:34, Nov 2026). Speed default `0.1:0.4`;
  `0.1:1.0` is the candidate if he wants more structure from fast particles.
- `MESH-nn` numbering uses `mesh = a(a−1)/2 + b`; it matches two remembered anchors but is
  unverified. Check a CCRU source before treating it as lore.
- `just install-wallpaper` still expects the old amber filename; the swarm movie is
  `out/numogram-swarm-1440p-<seed>.mp4`.

## Next up (agreed direction, not started)
Joe asked how to remove the straight grey streaks of the `tracked` swarm. Recommended and pending
his go-ahead: **flow advection**.
- Each frame, the scene maps a coarse grid (≈32×18) of sample points through its previous and
  current transforms (camera, plus the dive's outer/child maps) and emits the screen displacements.
- Before matching, the swarm advects every particle by the field interpolated at its position, so
  particles ride with the structure (smooth arcs under rotation).
- Matching then handles only real change (sprouts, focus shifts, tracking losses) with slow,
  whorling flights, so the capture zone, eviction and snapping become unnecessary.
- Tests first: a ring rotating under the camera stays fully resolved with nothing in flight at
  very slow speeds; no in-frame path is a straight segment longer than a few cells.
- The dive's fisheye isn't affine, so sample the true transforms; flow at lens edges will be
  approximate.
- Quick alternative if he wants it sooner: curve the capture-zone close-ins and re-pairings
  (spiral approach via the swirl field and per-particle curl).

Also open: the speed range for the default swarm (clips `out/old-compare.mp4`: 0.1:0.4 vs 0.1:1.0),
and a lighter re-encode of the movie for wallpaper use (CRF 26 4:4:4, or 4:2:0 for GPU decode).

## How Joe works on this
- He judges by eye: **stills first** (`still --scene bloom --finish swarm --t …`, ≈30 s each),
  then **short clips** (`render … --frames 60 --width 960 --height 540`, ≈100 s), and the full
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
