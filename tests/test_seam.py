"""The loop must be seamless: the frame after the last is the first."""

import numpy as np

from numogram.anim import PHASES
from numogram.render import Scene

N = 90  # frames in the test loop


def scene():
    return Scene(width=320, height=180, n_frames=N, seed=7)


def test_frame_n_equals_frame_0_pixel_for_pixel():
    s = scene()
    assert np.array_equal(s.frame(0), s.frame(N))


def test_animation_is_not_static():
    s = scene()
    assert not np.array_equal(s.frame(0), s.frame(N // 3))


def test_consecutive_frames_across_seam_are_as_close_as_any_other_pair():
    # A seam would show up as an outsized jump between frame N-1 and frame 0.
    s = Scene(width=320, height=180, n_frames=N, seed=7, noise=False)  # motion only
    frames = [s.frame(i).astype(int) for i in range(N)]
    diffs = [np.abs(frames[i] - frames[(i + 1) % N]).mean() for i in range(N)]
    # The seam is also a phase boundary, where discrete readouts (pips, labels) tick over.
    # It must look like any other phase boundary, not an outlier.
    per_phase = N // PHASES
    boundaries = [diffs[i] for i in range(per_phase - 1, N - 1, per_phase)]
    assert diffs[-1] <= max(boundaries) * 1.1


def test_frame_shape_and_dtype():
    f = scene().frame(0)
    assert f.shape == (180, 320, 3) and f.dtype == np.uint8


def test_orbit_scene_loops_and_moves():
    from numogram.orbit import Orbit
    s = Orbit(width=320, height=180, n_frames=N, seed=7)
    assert np.array_equal(s.frame(0), s.frame(N))
    assert not np.array_equal(s.frame(0), s.frame(N // 4))
    assert s.frame(0).shape == (180, 320, 3)


def test_zoom_scene_loops_and_moves():
    from numogram.droste import Droste
    s = Droste(width=320, height=180, n_frames=N, seed=7)
    assert np.array_equal(s.frame(0), s.frame(N))
    assert not np.array_equal(s.frame(0), s.frame(N // 4))


def test_zoom_segments_join_without_a_jump():
    # Each zoom ends where the next hold begins; compare the step across a boundary
    # with an ordinary step during a hold.
    from numogram.droste import Droste
    n = 270
    s = Droste(width=320, height=180, n_frames=n, seed=7, noise=False)
    b = n // 3
    def d(i, j):
        return np.abs(s.frame(i).astype(int) - s.frame(j).astype(int)).mean()
    assert d(b - 1, b) <= 2.5 * d(b + 5, b + 6) + 0.5


def test_bloom_scene_loops_and_moves():
    from numogram.bloom import Bloom
    s = Bloom(width=320, height=180, n_frames=N, seed=7)
    assert np.array_equal(s.frame(0), s.frame(N))
    assert not np.array_equal(s.frame(0), s.frame(N // 4))


def test_swarm_loop_closes_without_a_jump():
    from numogram.bloom import Bloom
    from numogram.swarmrender import render_loop
    n, gw, gh = 60, 160, 90
    scene = Bloom(gw, gh, n, seed=7, noise=False, finish="swarm")
    out = [f.astype(int) for f in render_loop(scene.frame, n, gh, gw, block=2, fps=15)]
    assert len(out) == n and out[0].shape == (180, 320, 3)
    steps = [np.abs(out[i] - out[i + 1]).mean() for i in range(n - 1)]
    seam = np.abs(out[-1] - out[0]).mean()
    assert seam <= 2.0 * np.median(steps) + 0.5
