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
