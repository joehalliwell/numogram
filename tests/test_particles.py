"""Conserved dithering: a fixed swarm of particles moves to bring things into focus."""

import numpy as np
import pytest

from numogram.particles import TRANSPORTS, HilbertSwarm, SlicedSwarm, TrackedSwarm, close_targets, hilbert

BOTH = pytest.mark.parametrize("Swarm", [HilbertSwarm, TrackedSwarm, TRANSPORTS["tracked-curved"], SlicedSwarm])

H, W = 48, 64


def square(y0, x0, s, level=1.0):
    p = np.zeros((H, W), np.float32)
    p[y0:y0 + s, x0:x0 + s] = level
    return p


def settle(sw, prio, steps=80):
    for _ in range(steps):
        sw.step(prio)


def visible(sw):
    cells = sw.visible_cells()
    return set(map(tuple, cells))


def test_hilbert_is_a_bijection_on_the_grid():
    yy, xx = np.mgrid[0:16, 0:16]
    d = hilbert(yy.ravel(), xx.ravel(), order=4)
    assert sorted(d) == list(range(256))


@BOTH
def test_particle_count_is_conserved(Swarm):
    sw = Swarm(H, W, n=300, seed=0)
    for k in range(20):
        sw.step(square(5 + k % 7, 5, 10))
        assert len(sw.pos) == 300


@BOTH
def test_a_shape_settles_crisply(Swarm):
    sw = Swarm(H, W, n=300, seed=0)
    settle(sw, square(10, 20, 12))
    want = {(y, x) for y in range(10, 22) for x in range(20, 32)}
    assert visible(sw) == want


@BOTH
def test_budget_goes_to_the_brightest_first(Swarm):
    prio = square(4, 4, 10, 1.0) + square(25, 30, 20, 0.3)  # 100 bright, 400 dim
    sw = Swarm(H, W, n=150, seed=1)
    settle(sw, prio)
    vis = visible(sw)
    bright = {(y, x) for y in range(4, 14) for x in range(4, 14)}
    assert bright <= vis
    assert len(vis - bright) == pytest.approx(50, abs=3)


@BOTH
def test_settled_particles_do_not_jitter(Swarm):
    sw = Swarm(H, W, n=200, seed=2)
    prio = square(10, 10, 12)
    settle(sw, prio)
    before = sw.pos.copy()
    sw.step(prio)
    assert np.array_equal(before, sw.pos)


@BOTH
def test_speed_limit(Swarm):
    sw = Swarm(H, W, n=100, seed=3, v_max=5.0)
    sw.step(square(2, 2, 10))
    before = sw.pos.copy()
    sw.step(square(35, 50, 10))
    from numogram.particles import CAPTURE_R
    # Flights obey the limit; inside capture range a particle may close 60% of the gap at once.
    assert np.linalg.norm(sw.pos - before, axis=1).max() <= max(5.0, 0.6 * CAPTURE_R) + 1e-6


def test_loop_closing_match_preserves_the_start_state():
    rng = np.random.default_rng(0)
    s0 = rng.uniform(0, 40, (500, 2))
    now = s0[rng.permutation(500)] + rng.normal(0, 0.3, (500, 2))
    matched = close_targets(now, s0)
    assert sorted(map(tuple, matched)) == sorted(map(tuple, s0))
    assert np.array_equal(close_targets(s0, s0), s0)


def test_sliced_moving_shape_stays_crisp_every_frame():
    # Under steady motion, sliced transport tracks rigidly; the Hilbert swarm deliberately doesn't.
    sw = SlicedSwarm(H, W, n=300, seed=4)
    settle(sw, square(10, 5, 12))
    for k in range(1, 20):
        sw.step(square(10 + k // 3, 5 + k, 12))
        want = {(y, x) for y in range(10 + k // 3, 22 + k // 3) for x in range(5 + k, 17 + k)}
        assert visible(sw) == want, f"frame {k}"
        assert len(sw.in_flight()) == 0


def test_swarm_scene_routes_text_to_the_overlay():
    from numogram.bloom import Bloom
    packed, ops = Bloom(320, 180, 90, seed=1, finish="swarm").frame(0)
    assert packed.shape == (180, 320, 4)
    texts = {op[0] for op in ops if not op[0].startswith("@")}
    assert {str(z) for z in range(10)} <= texts          # zone numerals ride on the overlay
    assert "45" in texts                                  # and the gate cumulations


def test_overlay_text_is_crisp_not_particulate():
    from numogram.bloom import Bloom
    from numogram.swarmrender import draw_overlay
    title = [("DECIMAL LABYRINTH", 0.04, 0.06, 0.022, (1.0, 0.64, 0.2), 1.0, True, "left", False)]
    out = draw_overlay(np.zeros((360, 640, 3), np.uint8), title)
    region = out[10:60, 10:250]
    lit = region.max(axis=2) > 0
    assert lit.sum() > 200                                   # the title is there
    colours = {tuple(c) for c in region[lit]}
    assert len(colours) <= 2                                 # graphical: no partial opacity
    runs = np.diff(np.concatenate([[0], lit[lit.sum(1).argmax()].astype(int), [0]]))
    assert (np.nonzero(runs == -1)[0] - np.nonzero(runs == 1)[0]).max() >= 4  # solid strokes, not dust


def test_zone_measurements_count_the_cloud():
    from numogram.swarmrender import measure
    gh = 100
    anchors = [("@zone", 7, 0.5, 0.5, 0.1, 1.0)]
    rng = np.random.default_rng(0)
    inside = np.array([0.5, 0.5]) + rng.uniform(-0.05, 0.05, (300, 2))   # within r
    outside = np.array([0.9, 0.9]) + rng.uniform(-0.02, 0.02, (200, 2))
    flying = np.array([0.5, 0.65]) + rng.uniform(-0.01, 0.01, (40, 2))   # within 2r
    (a, n, rho, fly), = measure(anchors, np.vstack([inside, outside]), flying, gh)
    assert n == 300 and fly == 40
    assert rho == pytest.approx(300 / (np.pi * (0.1 * gh) ** 2), rel=1e-6)


def test_swarm_scene_reports_zone_anchors():
    from numogram.bloom import Bloom
    _, ops = Bloom(320, 180, 90, seed=1, finish="swarm").frame(0)
    zones = {op[1] for op in ops if op[0] == "@zone"}
    assert zones == set(range(10))


def test_detector_glitches_more_when_unsettled():
    from numogram.swarmrender import glitch
    calm = [glitch(1, 7, k, n=1000, fly=10) for k in range(0, 2000, 2)]
    busy = [glitch(1, 7, k, n=100, fly=900) for k in range(0, 2000, 2)]
    drops = lambda gs: sum(g["dropped"] for g in gs)  # noqa: E731
    swaps = lambda gs: sum(g["label"] == 2 for g in gs)  # noqa: E731
    assert drops(busy) > 5 * max(1, drops(calm))
    assert swaps(busy) > swaps(calm)
    assert all(g["label"] in (7, 2) for g in busy)   # only ever mistaken for its syzygetic twin
    assert glitch(1, 7, 10, 500, 50) == glitch(1, 7, 11, 500, 50)  # held across 2 frames


def test_overlay_does_not_explain_itself():
    from numogram.bloom import Bloom
    _, ops = Bloom(320, 180, 90, seed=1, finish="swarm").frame(0)
    texts = " ".join(op[0] for op in ops if not op[0].startswith("@"))
    for word in ("LABYRINTH", "SPROUTS", "=9"):
        assert word not in texts
    assert "PHASE 1/9" in texts and "DESCENT" in texts   # device readouts stay


def test_labels_live_in_the_screen_plane():
    # A label's size must not follow the zoom: same kind, same size, resting or mid-dive.
    from numogram.bloom import Bloom
    s = Bloom(640, 360, 270, seed=1, finish="swarm")
    sizes = set()
    for i in (5, 60):                      # resting, then deep in the first dive
        _, ops = s.frame(i)
        sizes |= {op[3] for op in ops if op[0] in set("0245789")}  # never a gate cumulation
    assert len(sizes) == 1


def test_overlay_is_a_single_colour():
    from numogram.swarmrender import draw_overlay
    ops = [(w, 0.05, 0.1 + 0.08 * i, 0.03, rgb, 1.0, True, "left", False)
           for i, (w, rgb) in enumerate([("AAA", (1.0, 0.88, 0.68)), ("BBB", (1.0, 0.64, 0.2)),
                                         ("CCC", (0.6, 0.34, 0.1))])]
    out = draw_overlay(np.zeros((360, 640, 3), np.uint8), ops)
    lit = out.reshape(-1, 3)[out.reshape(-1, 3).max(1) > 0]
    assert len({tuple(c) for c in lit}) == 1


def test_particles_whorl_in_flight_but_still_land():
    sw = HilbertSwarm(H, W, n=1, seed=0, whorl=1.2)
    sw.pos[:] = [[5.0, 5.0]]
    path = [sw.pos[0].copy()]
    for k in range(60):
        sw.step(square(40, 55, 1), t=0.3)
        path.append(sw.pos[0].copy())
    path = np.array(path)
    a, b = path[0], path[-1]
    d = (b - a) / np.linalg.norm(b - a)
    off_line = np.abs((path - a) @ np.array([-d[1], d[0]]))
    assert off_line.max() > 1.5                      # it curved
    assert np.array_equal(path[-1], [40.0, 55.0])     # and still landed exactly


def test_losing_tracking_tears_holes_then_recovers():
    sw = HilbertSwarm(H, W, n=300, seed=5)
    prio = square(10, 20, 12)
    settle(sw, prio)
    want = visible(sw)
    sw.lose(centre=(16, 26), radius=4, frames=6)
    sw.step(prio)
    assert len(visible(sw)) < len(want)               # holes where tracking was lost
    assert len(sw.in_flight()) > 0
    assert len(sw.pos) == 300
    settle(sw, prio, steps=80)
    assert visible(sw) == want                        # reacquired


def test_particles_can_each_have_their_own_speed():
    vmax = np.array([1.0, 6.0] * 50)
    sw = HilbertSwarm(H, W, n=100, seed=6, v_max=vmax, ease=0.3 * vmax / 6.0, whorl=0.0)
    sw.step(square(2, 2, 10))
    before = sw.pos.copy()
    sw.step(square(35, 50, 10))
    moved = np.linalg.norm(sw.pos - before, axis=1)
    from numogram.particles import CAPTURE_R
    # Flights obey their limit; local re-claims and capture-range closes may move further.
    assert (moved <= np.maximum(vmax, 0.6 * CAPTURE_R) + 1e-6).all()
    assert moved[1::2].mean() > 2 * moved[0::2].mean()    # the fast half really is faster


def test_speed_spec_parses_single_values_and_ranges():
    from numogram.swarmrender import particle_speeds
    assert np.allclose(particle_speeds("0.2", 5, seed=0), 0.2)
    s = particle_speeds("0.1:0.4", 10000, seed=0)
    assert s.min() >= 0.1 and s.max() <= 0.4
    assert abs(np.median(s) - 0.2) < 0.01                  # log-uniform: median is the geometric mean


def test_thin_structures_track_crisply_even_when_particles_are_slow():
    # Camera motion shifts lines a cell or so per frame: that must not cost structure.
    def line(k):
        p = np.zeros((H, W), np.float32)
        p[10:30, 8 + k:10 + k] = 1.0     # 20 tall, 2 wide, drifting sideways (across its width)
        return p
    sw = TrackedSwarm(H, W, n=200, seed=7, v_max=0.5, ease=0.01)   # very slow flights
    settle(sw, line(0), steps=400)
    for k in range(1, 25):
        sw.step(line(k))
        want = set(zip(*np.nonzero(line(k))))
        assert visible(sw) == want, f"frame {k}"


def test_slow_particles_catch_a_moving_structure_instead_of_trailing_it():
    def dot(k):
        p = np.zeros((H, W), np.float32)
        p[20, 10 + 2 * k] = 1.0                      # moves 2 cells a frame
        return p
    sw = TrackedSwarm(H, W, n=1, seed=8, v_max=0.5, ease=0.01, whorl=0.0)
    sw.pos[:] = [[20.0, 2.0]]                         # starts 8 cells behind, beyond snapping range
    for k in range(12):
        sw.step(dot(k))
    assert visible(sw) == {(20, 10 + 2 * 11)}         # caught and resolved, not trailing


@pytest.mark.parametrize("curved", [False, True])
def test_capture_close_ins_arc_in_when_curved_and_still_land(curved):
    # The tracked swarm's straight capture-zone close-ins left rectilinear grey streaks;
    # with capture_whorl they arc in on the swirl, and still land exactly.
    sw = TrackedSwarm(H, W, n=1, seed=0, whorl=1.2, capture_whorl=curved)
    sw.pos[:] = [[20.0, 20.0]]
    target = square(28, 29, 1)                     # ~12 cells away: inside the capture zone
    path = [sw.pos[0].copy()]
    for _ in range(20):
        sw.step(target, t=0.3)
        path.append(sw.pos[0].copy())
    path = np.array(path)
    a, b = path[0], path[-1]
    d = (b - a) / np.linalg.norm(b - a)
    off_line = np.abs((path - a) @ np.array([-d[1], d[0]])).max()
    assert np.array_equal(path[-1], [28.0, 29.0])
    assert (off_line > 0.5) if curved else (off_line < 1e-6)


def test_pictures_made_in_a_pool_match_the_sequential_ones():
    # The main process only steps the swarm; drawing (image, measurements, overlay) can run
    # elsewhere without changing a single byte.
    from multiprocessing import Pool
    from numogram.bloom import Bloom
    from numogram.swarmrender import frames, ordered_map
    n, gw, gh = 30, 160, 90
    s = Bloom(gw, gh, n, seed=1, finish="swarm")
    packed = [s.frame(i) for i in range(n)]
    args = (n, gh, gw, 2, 2000, 1, 6, 4, 30)
    seq = list(frames(iter(packed[-6:] + packed), *args))
    with Pool(2) as pool:
        par = list(frames(iter(packed[-6:] + packed), *args,
                          pictures=lambda f, jobs: ordered_map(pool, f, jobs, ahead=3)))
    assert len(par) == len(seq) == n
    assert all(np.array_equal(a, b) for a, b in zip(seq, par))
