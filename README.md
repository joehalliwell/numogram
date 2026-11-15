# numogram

A seamless, looping motion-graphics wallpaper of the CCRU numogram (the "decimal labyrinth"),
rendered from its arithmetic rather than drawn by hand.

The current piece (`just movie`) is a 90-second 1440p loop: the canonical numogram, every zone
sprouting copies of the whole, the camera diving through the Time-Circuit and turning once per
loop, all of it resolved by a fixed swarm of particles and read by a crisp, glitching analysis
overlay.

```sh
just test                    # 120+ tests: arithmetic, geometry, seams, swarm, overlay
just movie                   # full render (≈17 min on 22 cores) -> out/numogram-swarm-1440p-0.mp4
just seed=3 movie            # another variant: different dominant syzygy, demons, glitches
uv run python -m numogram still --scene bloom --finish swarm --t 0.4 --out out/x.png
uv run python -m numogram render --scene bloom --finish swarm --frames 60 \
    --width 960 --height 540 --out out/quick.mp4      # first two seconds only
```

Python 3.13 via `uv`; dependencies are `pycairo` and `numpy` only. `ffmpeg` encodes.

---

## 1. Aesthetic choices and principles

These were arrived at by iteration; the rejected options matter as much as the kept ones.

### The frame
**Exploring a strange hyperbolic space with a low-resolution, noisy, quasi-quantum device, with
crisp analysis superimposed.** Two layers, never confused:

| | The data (the space) | The instrument (the overlay) |
|---|---|---|
| Medium | a fixed swarm of particles | vector text and 1px lines |
| Colour | monochrome grey → white | a single orange |
| Opacity | each particle fully on or off | fully on or off; no semi-transparency, no antialiasing |
| Resolution | coarse (2×2-pixel cells at 1440p), noisy | pixel-snapped, extremely crisp |
| Behaviour | flows, whorls, loses tracking | jitters, drops out, misclassifies |

### Hyperstition: allude, never explain
- No text explains what you are seeing. Titles, taglines and didactic labels (`x+y=9`) were cut.
- What stays is lore and measurement: zone numerals, gate cumulations (1 3 6 10 15 21 28 36 45),
  demon names in lower case (`djynxx`), mesh crossings (`MESH-30 8::2`), bare readings, and terse
  device codes (`CPY PTCL RSLV% FLT VEL`) rather than either words or opaque symbols.
- Readouts such as `PHASE 4/9` and `DESCENT 7 > [5] > 1 > 7  34%` read as the device's state.
- The detector's mistakes are numogrammatic: a low-confidence zone is misread as its syzygetic
  twin (`zone_3` shows up as `zone_6`).

### Not Hollywood
- No movie-HUD furniture: no reticles, corner brackets, leader lines or filled label plates.
  Detections are a plain 1px box, a small `zone_7 0.87` label and a line of bare numbers, like a
  computer-vision debug view.
- A little messiness in the labels is good for verité; overlaps are allowed.
- **Labels live in the 2D screen plane.** They follow their element's position but never scale
  with the zoom: one fixed size per kind. Text never rotates; rotation acts on points, not on the
  drawing context.

### Abundance and motion
- Every zone sprouts copies of the whole, and those copies bud copies: an almost intimidating
  abundance (≈500 live copies on screen).
- The camera descends along the Time-Circuit current (7 → 5 → 1 → 7) and turns once per loop.
- Particles whorl in flight and occasionally lose tracking. They should move *slowly*: fast flights
  read as cheap.

### The numogram is arithmetic
Geometry is derived, not decorated: syzygies sum to nine, currents are differences, gates are
digitally reduced triangular numbers. Tests tie every drawn arrow to the arithmetic it depicts.

### Rejected along the way
- **Amber CRT** (bloom, scanlines, chromatic offset): handsome but hackneyed. Still available as
  `--finish crt`.
- **Flat 1-bit dither**: the right idea (opacity as density) but no conservation, and too costly
  to compress. Kept as `--finish dither`.
- **Flow advection** (particles riding the scene's motion field): more particles in flight and a
  grey haze; thin lines rasterise to a screen-fixed pattern that rigidly carried particles drift
  out of step with. Parked on branch `flow-advection`.
- **Sliced optimal transport** for the swarm: theoretically tidier, visually a white dust storm.
  Kept as `--transport sliced`.
- **Labels scaled with the zoom** (text "in 3D"), **two-tone overlays**, **explanatory copy**.

---

## 2. Algorithms

### Model (`model.py`, `tx.py`)
- **Digital reduction**: repeated digit-sum to a single zone.
- **Syzygies** `(9−z, z)`; **current** = difference; **current cycle** by following currents
  (Time-Circuit 7 → 5 → 1, Warp 3 → 3, Plex 9 → 9).
- **Gates**: `Gt(n) = reduce(n(n+1)/2)`.
- **Pandemonium**: 45 demons, one per pair `a > b`, numbered `mesh = a(a−1)/2 + b`. Only the five
  syzygetic demons are named. *The mesh formula matches Mesh-00 (1::0) and Mesh-36 (9::0) but is
  otherwise unverified against a CCRU source.*
- **Tic Xenotation** (Barker): `2 = ':'`, the k-th prime is `'(' tx(k) ')'`, products concatenate;
  a parser inverts it (round-trip tested to 499).

### Geometry (`layout.py`)
- The canonical upright diagram is authored in reference coordinates (zone centres, current and
  gate Béziers), rotated 90° counter-clockwise (Warp left, Plex right) and fitted to the frame.
- Paths are polylines sampled by arc length, trimmed to zone discs.
- Tests: each current starts at its syzygy and ends on the zone its difference names; each gate
  runs from `n` to `Gt(n)`, at 16:9, 16:10 and 21:9.

### Seamless looping (`anim.py`)
- Every frame is a function of loop phase `t ∈ [0, 1)` (or, for the swarm, of the state left by
  the previous frame; see below).
- All motion uses whole numbers of cycles per loop (`wave`, `osc`, `travel` reject non-integers).
- Pseudo-randomness is hashed from `(seed, frame mod n, …)`; never `random` without a seed.
- Tests: `frame(N) == frame(0)` pixel for pixel; the seam step is no larger than other steps of the
  same kind.

### Recursive zoom (`droste.py`)
- Each zone is a lens holding a **tanh fisheye** of the whole:
  `Φλ(v) = λ·tanh(|v|/λ)·v/|v|` (identity near 0, saturating at radius λ; not conformal, since no
  conformal map takes the plane into a disc).
- A **descent** into zone `n` uses progress `g ∈ [0, 1)`:
  - visible size grows exponentially, `size(g) = size0·(R/size0)^g`;
  - the fisheye relaxes, `λ(g) = λrest/(1−g)` (→ identity);
  - the scale `s` is chosen so the copy's extent is `size(g)`;
  - the centre slides to the diagram centre in proportion to the growth;
  - the outer world zooms by `Z = size/size0`, a true camera zoom.
- What is drawn depends only on **screen-space lens size**, never on recursion depth, so the end of
  one descent is exactly the start of the next.
- Tests: starts as the resting miniature, ends at the identity, the copy never leaves the outer
  lens rim, and size grows monotonically.

### Bloom (`bloom.py`)
- Each `(zone, slot)` emits a whole number of sprouts per loop (5, 6 and 7). Emission `k` gets
  direction, curl, length, size and spin from a hash, and `k` wraps after one loop, so the garden is
  exactly periodic without ever looking cyclic.
- Stems are quadratic Béziers with ease-out growth. The copy is a **stamp**: fisheye geometry
  precomputed once, then placed by a rotation and scale.
- Second-generation **buds** use 9 and 11 per loop.
- Sprout opacity ramps with the on-screen scale of the copy that owns it, so resting miniatures
  carry none and a descent starts without a pop.
- **Camera**: angle = ½ steady spin + ½ spiral through the dives, exactly one turn per loop; a
  transform helper reports local rotation so dial ticks turn with the world.

### Finishes (`post.py`)
- **crt**: box-blur bloom (cumsum box filter, two passes, downsampled), chromatic offset,
  scanlines, grain keyed to frame mod n.
- **dither**: binary pixels; each 2×2 cell's threshold re-rolls with its own period, a divisor of
  the loop length, so the static reorders gradually and still loops.
- **swarm**: packs full-strength colour and a priority byte (brightness incl. glow) for the swarm.

### The swarm (`particles.py`, `swarmrender.py`)
- **Budget**: 150,000 particles on a 1280×720 grid of 2×2-pixel cells.
- **Targets**: each frame, the N highest-priority cells; priority is brightness plus a fixed
  per-cell noise, so dim regions take a stable dithered subset. Bright structure always fills
  first; the remainder dissolves into glow. Spare particles park invisibly.
- **Transport** (Hilbert pairing, shared by every transport):
  - particles on surviving targets stay put;
  - freed particles are paired with newly needed cells in **Hilbert-curve order**, which
    preserves locality;
  - they fly with ease-out and a speed limit scaled by `--particle-speed`: one value for the whole
    swarm, or `LO:HI` to give each particle its own speed (log-uniform), so slow drift and fast
    darts mix.
- *The following three refinements make up `--transport tracked`; the default, `tracked-curved`,
  adds curved close-ins (below). They buy structure at slow speeds; plain `tracked`'s straight
  close-ins left rectilinear grey artifacts. `--transport hilbert` is the swarm without them:
  the most purposeful motion, but the haziest structure.*
- **Local tracking**: before any long-range pairing, a freed particle claims the nearest free
  target within 4 cells (visible cells before parking spots) and steps straight there. Lines and
  rings drifting under the camera stay crisp at any particle speed, so slow flights don't cost
  structure. Limit: a line sliding *along* its own length frees cells at its tail that are far from
  the cells needed at its head, so its leading end resolves over several frames.
- **Capture zone**: within 16 cells of its target a particle closes at least 60% of the gap per
  frame, so slow particles can't trail a line moving under the camera (which piled them into grey
  bands). Far reservations on visible cells are given up only when a nearby particle claims the
  cell, so flights keep their destinations and the swarm doesn't drift into a low-structure
  steady state over long runs. In `tracked-curved` (the default) the close-ins arc in on the swirl
  (fading to straight within the local-tracking radius), which removes the straight grey streaks
  and leaves an organic mess around the structure instead.
- **Whorl**: the in-flight heading is rotated by up to ≈60° by a smooth swirl field (a sum of
  sinusoids evolving with loop phase) plus a small fixed per-particle bias, so neighbouring paths fan
  out into flowing streams instead of stacking into ridges. The rotation fades to zero over the last cells, so particles
  still land exactly.
- **Losing tracking**: about every 2 s, deterministically, a disc of resolved particles drops its
  targets, bursts outward on a spin with a decaying velocity, then is re-acquired.
- **Stateful rendering**:
  - scene frames render in parallel (`multiprocessing.Pool.imap`, ordered) and stream into a
    single sequential swarm;
  - a warm-up on the tail of the loop precedes recording;
  - to close the loop, the state at frame 0 is recorded, and over the final ½ s each particle
    slides onto its Hilbert-rank-matched start particle;
  - stills simulate the three seconds before their moment, at the true loop phase.

### Overlay (`swarmrender.py`)
- In swarm mode the scene **captures** text and zone/sprout anchors as drawing operations instead
  of rasterising them, so text never consumes particles.
- **Labels**: one fixed screen size per role (zone, gate, demon, mesh), shown only once the
  labelled element is big enough on screen.
- **Measurements** from the live swarm, per zone: resolved particles in the lens, coverage, and
  particles in flight nearby.
- **YOLO-style glitches**:
  - confidence = `resolved / (resolved + in flight)`;
  - low confidence brings jitter, dropout and syzygetic-twin misreads;
  - glitches are held for 2 frames and are deterministic in `(seed, zone, frame)`;
  - sprout copies draw occasional spurious `copy.Z4` boxes.
- **Rendering**: cairo with antialiasing off, 1px lines snapped to pixel centres, full font
  hinting, black knockouts behind text. The video is encoded `yuv444p` so the orange edges don't
  bleed.

### Earlier scenes (still runnable)
- `--scene flat`: the canonical diagram in amber CRT, the first wallpaper.
- `--scene orbit`: a 3D sketch in which height encodes the arithmetic, `y ∝ z − 4.5`, so syzygies
  are mirror pairs through the plane y = 0. The Time-Circuit is a ring around the Plex axis.
- `--scene zoom`: the recursive descent without sprouts.

---

## Wallpaper

GNOME on Wayland: install the Hanabi extension on the host (this repo is worked on from a toolbox
container) and point it at the rendered `.mp4`. The swarm movie is ≈570 MB at CRF 20 and 4:4:4.
For lighter playback, re-encode at a higher CRF, or as 4:2:0 so GNOME can use hardware decoding
(slightly softer orange edges).
