"""Dither finish: opacity becomes pixel density, and the noise reorders gradually."""

import numpy as np
import pytest

from numogram.post import Post

H, W, N = 120, 200, 90


def post():
    return Post(W, H, seed=1, n_frames=N, finish="dither", bloom=0.0)


def grey(level):
    img = np.zeros((H, W, 3), np.float32)
    img[...] = np.array([0.2, 0.64, 1.0], np.float32) * level  # BGR amber at `level`
    return img


def test_pixels_are_binary_black_or_full_colour():
    out = post()(grey(0.4), 0).astype(int)
    lit = out.max(axis=2) > 0
    assert lit.any() and (~lit).any()
    assert out[lit].max(axis=1).min() >= 250  # a lit pixel is full strength


@pytest.mark.parametrize("level", [0.15, 0.4, 0.75])
def test_density_tracks_brightness(level):
    p = post()
    lit = (p(grey(level), 0).max(axis=2) > 0).mean()
    expected = (level - p.floor) / (1 - p.floor)
    assert lit == pytest.approx(expected, abs=0.06)


def test_noise_loops_exactly():
    p = post()
    assert np.array_equal(p(grey(0.5), 3), p(grey(0.5), 3 + N))


def test_noise_reorders_gradually():
    p = post()
    a, b = p(grey(0.5), 10), p(grey(0.5), 11)
    changed = (a.max(axis=2) > 0) != (b.max(axis=2) > 0)
    assert 0 < changed.mean() < 0.15


def test_noise_is_not_frozen():
    p = post()
    a, b = p(grey(0.5), 0), p(grey(0.5), N // 2)
    assert ((a.max(axis=2) > 0) != (b.max(axis=2) > 0)).mean() > 0.2
