import math

import numpy as np
import pytest

from numogram import anim, model


@pytest.mark.parametrize("fn", [anim.wave, anim.travel, anim.osc])
def test_periodic_primitives_close_the_loop(fn):
    for cycles in (1, 3, 7, 9):
        for off in (0.0, 0.13, 0.5):
            assert fn(0.0, cycles, off) == pytest.approx(fn(1.0, cycles, off), abs=1e-9)


@pytest.mark.parametrize("fn", [anim.wave, anim.travel, anim.osc])
def test_non_integer_cycles_are_rejected(fn):
    with pytest.raises(ValueError):
        fn(0.2, 1.5)


def test_window_is_periodic_and_local():
    # Phase window k is "on" in its own ninth of the loop and off elsewhere.
    assert anim.window(0.0, 0, 9) == pytest.approx(anim.window(1.0, 0, 9))
    assert anim.window((4 + 0.5) / 9, 4, 9) == pytest.approx(1.0)
    assert anim.window((7 + 0.5) / 9, 4, 9) == 0.0


def test_window_wraps_across_the_seam():
    # Last phase's tail and first phase's head meet at t=0 without a jump.
    eps = 1e-6
    assert anim.window(1 - eps, 8, 9) == pytest.approx(anim.window(-eps % 1, 8, 9))


def test_schedule_is_deterministic_and_has_one_demon_per_phase():
    a, b = anim.Schedule.from_seed(42), anim.Schedule.from_seed(42)
    assert a == b
    assert len(a.crossings) == anim.PHASES
    assert len({d.pair for d in a.crossings}) == anim.PHASES


def test_schedule_features_dominant_syzygetic_demon():
    for seed in range(20):
        s = anim.Schedule.from_seed(seed)
        assert s.dominant in model.SYZYGIES
        syz = [d for d in s.crossings if d.syzygetic]
        assert [d.pair for d in syz] == [s.dominant]


def test_seeds_vary_the_schedule():
    assert len({anim.Schedule.from_seed(s).crossings for s in range(10)}) > 1


def test_current_pulse_counts_follow_current_values():
    assert anim.pulses_per_loop((8, 1)) == 7
    assert anim.pulses_per_loop((9, 0)) == 9
    assert anim.pulses_per_loop((5, 4)) == 1
