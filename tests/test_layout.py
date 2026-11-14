"""The drawn geometry must agree with the arithmetic model."""

import math

import pytest

from numogram import model
from numogram.layout import Layout

ASPECTS = [16 / 9, 16 / 10, 21 / 9]


def nearest(lay, p, k=1):
    return sorted(lay.pos, key=lambda z: math.dist(p, lay.pos[z]))[:k]


@pytest.mark.parametrize("aspect", ASPECTS)
def test_zones_fit_inside_frame_with_margin(aspect):
    lay = Layout(aspect)
    for x, y in lay.pos.values():
        assert lay.r < x < aspect - lay.r
        assert 0.08 < y - lay.r and y + lay.r < 0.92


def test_rotated_canonical_topology():
    lay = Layout(16 / 9)
    x = {z: p[0] for z, p in lay.pos.items()}
    # Warp is leftmost, Plex rightmost, Time-Circuit between.
    assert max(x[3], x[6]) < min(x[z] for z in (1, 2, 4, 5, 7, 8))
    assert max(x[z] for z in (1, 2, 4, 5, 7, 8)) < min(x[9], x[0])
    assert x[9] < x[0]  # 9 sits nearer the Time-Circuit than 0


@pytest.mark.parametrize("s", model.SYZYGIES)
def test_current_flows_from_its_syzygy_to_the_zone_it_names(s):
    lay = Layout(16 / 9)
    path = lay.currents[s]
    assert set(nearest(lay, path.at(0.0), 2)) == set(s)
    target = model.current(s)
    end = path.at(1.0)
    assert nearest(lay, end) == [target]
    assert math.dist(end, lay.pos[target]) == pytest.approx(lay.r, rel=0.15)


@pytest.mark.parametrize("n", [n for n in model.ZONES if n])
def test_gate_runs_from_zone_to_its_cumulation(n):
    lay = Layout(16 / 9)
    path = lay.gates[n]
    start, end = path.at(0.0), path.at(1.0)
    assert nearest(lay, start) == [n]
    assert nearest(lay, end) == [model.GATES[n]]
    assert math.dist(end, lay.pos[model.GATES[n]]) == pytest.approx(lay.r, rel=0.15)


def test_gate_zero_is_not_drawn():
    # Gt-0 cumulates nothing; the canonical diagram omits it.
    assert 0 not in Layout(16 / 9).gates


def test_orbit_heights_make_syzygies_mirror_pairs():
    from numogram.orbit import Structure
    st = Structure()
    for a, b in model.SYZYGIES:
        assert st.pos[a][1] == pytest.approx(-st.pos[b][1])
        assert st.pos[a][0] == pytest.approx(st.pos[b][0])  # same vertical line
        assert st.pos[a][2] == pytest.approx(st.pos[b][2])


@pytest.mark.parametrize("s", model.SYZYGIES)
def test_orbit_current_ends_at_its_zone(s):
    from numogram.orbit import Structure
    import numpy as np
    st = Structure()
    end = st.currents[s][-1]
    target = model.current(s)
    dists = {z: float(np.linalg.norm(end - st.pos[z])) for z in model.ZONES}
    assert min(dists, key=dists.get) == target
