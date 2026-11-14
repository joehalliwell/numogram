"""Sprouting: periodic, rooted at their zones, and abundant."""

import math

import numpy as np
import pytest

from numogram import model
from numogram.bloom import Garden
from numogram.layout import Layout


@pytest.fixture
def garden():
    return Garden(Layout(16 / 9), seed=3)


def test_sprouts_are_periodic_over_the_loop(garden):
    for t in (0.0, 0.13, 0.5, 0.91):
        a, b = garden.sprouts(t), garden.sprouts(t + 1.0)
        assert len(a) == len(b)
        for s, u in zip(a, b):
            assert s.zone == u.zone
            assert np.allclose(s.centre, u.centre) and s.radius == pytest.approx(u.radius)


def test_a_sprout_is_born_at_its_zone_with_no_size(garden):
    sp = garden.sprout(zone=4, slot=1, emission=2, u=0.0)
    assert np.allclose(sp.centre, garden.lay.pos[4])
    assert sp.radius == 0.0


def test_sprouts_grow_then_fade(garden):
    life = [garden.sprout(7, 0, 0, u) for u in np.linspace(0, 0.99, 40)]
    radii = [s.radius for s in life]
    assert radii[10] > radii[1] and max(radii) > 0
    assert life[-1].alpha < 0.2 and max(s.alpha for s in life) == pytest.approx(1.0, abs=0.05)


def test_emissions_differ(garden):
    a, b = garden.sprout(2, 0, 0, 0.6), garden.sprout(2, 0, 1, 0.6)
    assert not np.allclose(a.centre, b.centre)


def test_every_zone_sprouts_abundantly(garden):
    live = garden.sprouts(0.37)
    assert {s.zone for s in live} == set(model.ZONES)
    assert len(live) >= 25


def test_dive_camera_turns_exactly_once_per_loop():
    from numogram.bloom import Bloom
    b = Bloom(320, 180, 90, seed=1)
    assert b.camera_angle(1.0) - b.camera_angle(0.0) == pytest.approx(2 * math.pi)
    angles = [b.camera_angle(t) for t in np.linspace(0, 1, 200)]
    assert all(y >= x for x, y in zip(angles, angles[1:]))  # always turning the same way


def test_sprouts_on_a_resting_miniature_are_invisible():
    from numogram.bloom import sprout_visibility
    assert sprout_visibility(0.13) == 0.0   # a lens copy at rest
    assert sprout_visibility(1.0) == 1.0    # the whole, full size


def test_dive_segments_join_without_a_jump():
    from numogram.bloom import Bloom
    n = 270
    s = Bloom(width=320, height=180, n_frames=n, seed=7, noise=False)
    b = n // 3
    def d(i, j):
        return np.abs(s.frame(i).astype(int) - s.frame(j).astype(int)).mean()
    typical = np.median([d(i, i + 1) for i in range(b - 20, b - 2, 3)])
    assert d(b - 1, b) <= 2.5 * typical + 0.5
