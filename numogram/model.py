"""The numogram as arithmetic: everything here is derived, not drawn."""

from dataclasses import dataclass

ZONES = range(10)


def reduce(n: int) -> int:
    """Digital reduction to a single zone (0 stays 0)."""
    while n > 9:
        n = sum(int(d) for d in str(n))
    return n


SYZYGIES: list[tuple[int, int]] = [(9 - z, z) for z in range(5)]  # (9,0) (8,1) ... (5,4)


def syzygy(zone: int) -> tuple[int, int]:
    return next(s for s in SYZYGIES if zone in s)


def current(s: tuple[int, int]) -> int:
    return s[0] - s[1]


def current_cycle(start: int) -> list[int]:
    """Zones visited by following currents: zone -> its syzygy's current -> ..."""
    seen, z = [], start
    while z not in seen:
        seen.append(z)
        z = current(syzygy(z))
    return seen


def region(zone: int) -> str:
    s = syzygy(zone)
    return {(9, 0): "PLEX", (6, 3): "WARP"}.get(s, "TIME-CIRCUIT")


GATES: dict[int, int] = {n: reduce(n * (n + 1) // 2) for n in ZONES}

# Only the five syzygetic demons are named; the other 40 appear by mesh number.
_SYZYGETIC_NAMES = {
    (9, 0): "UTTUNUL", (8, 1): "MURRUMUR", (7, 2): "ODDUBB",
    (6, 3): "DJYNXX", (5, 4): "KATAK",
}


@dataclass(frozen=True)
class Demon:
    pair: tuple[int, int]  # (a, b), a > b
    mesh: int
    name: str | None

    @property
    def syzygetic(self) -> bool:
        return self.name is not None

    @property
    def label(self) -> str:
        a, b = self.pair
        return f"MESH-{self.mesh:02d} {a}::{b}" + (f" {self.name}" if self.name else "")


def _mesh(a: int, b: int) -> int:
    return a * (a - 1) // 2 + b


DEMONS: list[Demon] = sorted(
    (Demon((a, b), _mesh(a, b), _SYZYGETIC_NAMES.get((a, b)))
     for a in ZONES for b in range(a)),
    key=lambda d: d.mesh,
)
