"""Loop-safe animation primitives. Time is a phase t in [0, 1); every motion has an
integer number of cycles per loop, so t=1 is indistinguishable from t=0."""

import math
import random
from dataclasses import dataclass

from . import model

LOOP_SECONDS = 90  # 2 x 45: Gt-9 cumulation, and the Pandemonium count
PHASES = 9


def _cycles(c: float) -> int:
    if c != int(c):
        raise ValueError(f"non-integer cycle count {c} would break the loop seam")
    return int(c)


def wave(t: float, cycles: float = 1, offset: float = 0.0) -> float:
    """Smooth 0..1 oscillation."""
    return 0.5 - 0.5 * math.cos(2 * math.pi * (_cycles(cycles) * t + offset))


def osc(t: float, cycles: float = 1, offset: float = 0.0) -> float:
    """Signed -1..1 oscillation (for drift)."""
    return math.sin(2 * math.pi * (_cycles(cycles) * t + offset))


def travel(t: float, cycles: float = 1, offset: float = 0.0) -> float:
    """Sawtooth position 0..1 along a path, wrapping."""
    return (_cycles(cycles) * t + offset) % 1.0


def _smooth(x: float) -> float:
    x = min(1.0, max(0.0, x))
    return x * x * (3 - 2 * x)


def window(t: float, k: int, n: int = PHASES, fade: float = 0.2) -> float:
    """Envelope that is on during phase k of n (wrapping), with smooth edges."""
    u = (t * n - k) % n
    if u >= 1.0:
        return 0.0
    return _smooth(u / fade) * _smooth((1.0 - u) / fade)


def local(t: float, k: int, n: int = PHASES) -> float:
    """Progress 0..1 through phase k (meaningless outside the phase)."""
    return ((t * n - k) % n) % 1.0 if (t * n - k) % n < 1 else 0.0


def pulses_per_loop(s: tuple[int, int]) -> int:
    return model.current(s)


@dataclass(frozen=True)
class Schedule:
    dominant: tuple[int, int]
    crossings: tuple[model.Demon, ...]  # one per phase

    @classmethod
    def from_seed(cls, seed: int) -> "Schedule":
        rng = random.Random(seed)
        dominant = rng.choice(model.SYZYGIES)
        lesser = rng.sample([d for d in model.DEMONS if not d.syzygetic], PHASES - 1)
        lesser.insert(rng.randrange(PHASES), next(d for d in model.DEMONS if d.pair == dominant))
        return cls(dominant, tuple(lesser))
