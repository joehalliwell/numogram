"""The recursive zoom must be continuous at both ends and keep the portal sealed."""

import numpy as np
import pytest

from numogram import model
from numogram.droste import ROUTE, Zoom
from numogram.layout import Layout

PTS = np.array([[0.3, 0.2], [0.9, 0.5], [1.5, 0.8], [0.88, 0.47]])


@pytest.fixture
def zoom():
    return Zoom(Layout(16 / 9))


def test_route_follows_the_time_circuit_current(zoom):
    assert ROUTE == model.current_cycle(7) == [7, 5, 1]


@pytest.mark.parametrize("n", ROUTE)
def test_zoom_starts_as_the_resting_miniature(zoom, n):
    assert np.allclose(zoom.child(0.0, n)(PTS), zoom.mini(n)(PTS))


@pytest.mark.parametrize("n", ROUTE)
def test_zoom_ends_at_the_identity(zoom, n):
    assert np.allclose(zoom.child(1 - 1e-9, n)(PTS), PTS, atol=1e-4)
    assert np.allclose(zoom.child(1.0, n)(PTS), PTS)


@pytest.mark.parametrize("g", [0.0, 0.2, 0.5, 0.8, 0.95])
def test_portal_stays_sealed(zoom, g):
    # Everything in the descending copy stays inside the outer lens rim.
    n = 5
    q, s, lam, z = zoom.params(g, n)
    lay = zoom.lay
    ch = zoom.child(g, n)
    paths = np.vstack([p.pts for p in list(lay.currents.values()) + list(lay.gates.values())])
    reach = np.linalg.norm(ch(paths) - q, axis=1).max()
    for p in lay.pos.values():  # each zone disc, sized by the local stretch where it sits
        reach = max(reach, np.linalg.norm(np.array(ch.pt(p)) - q) + zoom.lens_r * ch.scale(p))
    assert reach <= z * zoom.lens_r * 1.001


def test_outer_world_zooms_with_the_content(zoom):
    # A true camera zoom: outer magnification equals the copy's growth.
    q0, s0, lam0, z0 = zoom.params(0.0, 7)
    for g in (0.3, 0.6, 0.9):
        q, s, lam, z = zoom.params(g, 7)
        size = lambda s_, l_: s_ * l_ * np.tanh(zoom.R / l_)
        assert z == pytest.approx(size(s, lam) / size(s0, lam0))


def test_zoom_size_grows_monotonically(zoom):
    sizes = [zoom.child(g, 7).scale(zoom.lay.centre) for g in np.linspace(0, 0.999, 50)]
    assert all(b > a for a, b in zip(sizes, sizes[1:]))


def test_xf_reports_local_rotation():
    import math
    from numogram.droste import Xf
    th = 0.7
    rot = Xf(lambda p: p @ np.array([[math.cos(th), -math.sin(th)], [math.sin(th), math.cos(th)]]).T)
    assert rot.angle((0.3, 0.4)) == pytest.approx(th)


def test_a_frame_does_not_depend_on_the_frames_drawn_before_it():
    # Geometry is cached across copies and frames; a frame must still be a pure function of its index.
    from numogram.bloom import Bloom
    a = Bloom(320, 180, 900, seed=2, finish="swarm")
    b = Bloom(320, 180, 900, seed=2, finish="swarm")
    for k in (17, 450, 3):
        a.frame(k)
    for k in (450, 17):
        fa, fb = a.frame(k), b.frame(k)
        assert np.array_equal(fa[0], fb[0]) and repr(fa[1]) == repr(fb[1])
