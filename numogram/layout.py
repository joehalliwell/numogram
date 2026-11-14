"""Canonical numogram geometry, authored in portrait reference coordinates (the classic
upright diagram, 824 x 1512 px), rotated 90 degrees counter-clockwise (Warp left, Plex
right) and fitted to a landscape frame in height-normalised units (y in [0, 1] down)."""

import math

import numpy as np

from . import model

# Portrait reference: zone centres and disc radius.
REF = {
    3: (290, 230), 6: (455, 220),
    2: (622, 427), 7: (710, 545),
    5: (195, 552), 4: (118, 667),
    1: (415, 912), 8: (427, 1085),
    9: (418, 1252), 0: (422, 1417),
}
REF_R = 60
REF_W = 824
# Landscape-space bounds of everything drawn (incl. the wide Gt-5 loop).
BOUNDS_X, BOUNDS_Y = (30, 1477), (54, 766)

# Currents: syzygy midpoint -> named zone. Cubic segments, portrait coords.
CURRENTS = {
    (7, 2): [[(666, 486), (520, 560), (380, 555), REF[5]]],
    (5, 4): [[(157, 610), (230, 700), (300, 800), REF[1]]],
    (8, 1): [[(421, 998), (640, 1000), (730, 800), REF[7]]],
    (6, 3): [[(372, 225), (480, 400), (300, 470), REF[3]]],
    (9, 0): [[(420, 1335), (560, 1330), (560, 1220), REF[9]]],
}

# Gates: zone n -> Gt(n), endpoints at zone centres (trimmed to the discs later).
GATES = {
    1: [[REF[1], (500, 720), (340, 720), REF[1]]],
    2: [[REF[2], (380, 450), (270, 420), REF[3]]],
    3: [[REF[3], (310, 100), (440, 90), REF[6]]],
    4: [[REF[4], (170, 880), (260, 920), REF[1]]],
    5: [[REF[5], (110, 250), (150, 30), (400, 45)], [(400, 45), (490, 50), (500, 120), REF[6]]],
    6: [[REF[6], (450, 390), (360, 370), REF[3]]],
    7: [[REF[7], (640, 700), (560, 800), REF[1]]],
    8: [[REF[8], (520, 1130), (520, 1200), REF[9]]],
    9: [[REF[9], (330, 1320), (280, 1180), REF[9]]],
}


def bezier(*pts, n: int = 120) -> np.ndarray:
    p = np.array(pts, dtype=float)
    s = np.linspace(0, 1, n)[:, None]
    if len(p) == 3:
        return (1 - s) ** 2 * p[0] + 2 * (1 - s) * s * p[1] + s ** 2 * p[2]
    return ((1 - s) ** 3 * p[0] + 3 * (1 - s) ** 2 * s * p[1]
            + 3 * (1 - s) * s ** 2 * p[2] + s ** 3 * p[3])


def trim_start(path: np.ndarray, centre, r: float) -> np.ndarray:
    d = np.hypot(*(path - np.asarray(centre)).T)
    out = np.nonzero(d >= r)[0]
    return path[out[0]:] if len(out) else path


def trim_end(path: np.ndarray, centre, r: float) -> np.ndarray:
    d = np.hypot(*(path - np.asarray(centre)).T)
    left = np.nonzero(d >= r)[0]
    if not len(left):
        return path
    inside = np.nonzero(d[left[0]:] < r)[0]
    return path[: left[0] + inside[0]] if len(inside) else path


class Path:
    """A polyline sampled by arclength fraction."""

    def __init__(self, pts: np.ndarray):
        self.pts = pts
        seg = np.hypot(*np.diff(pts, axis=0).T)
        self.cum = np.concatenate([[0], np.cumsum(seg)])
        self.length = float(self.cum[-1])

    def at(self, s: float) -> tuple[float, float]:
        d = s * self.length
        return float(np.interp(d, self.cum, self.pts[:, 0])), float(np.interp(d, self.cum, self.pts[:, 1]))

    def tangent(self, s: float) -> tuple[float, float]:
        e = 1e-3
        a, b = self.at(max(0.0, s - e)), self.at(min(1.0, s + e))
        dx, dy = b[0] - a[0], b[1] - a[1]
        n = math.hypot(dx, dy) or 1.0
        return dx / n, dy / n

    def upto(self, s: float) -> np.ndarray:
        k = int(np.searchsorted(self.cum, s * self.length))
        return np.vstack([self.pts[:k], [self.at(s)]])


class Layout:
    def __init__(self, aspect: float, margin_x: float = 0.1, margin_y: float = 0.11):
        self.aspect = aspect
        span_x, span_y = BOUNDS_X[1] - BOUNDS_X[0], BOUNDS_Y[1] - BOUNDS_Y[0]
        self.s = min((aspect - 2 * margin_x) / span_x, (1 - 2 * margin_y) / span_y)
        self._c = (sum(BOUNDS_X) / 2, sum(BOUNDS_Y) / 2)
        self.r = REF_R * self.s * 0.92
        self.pos = {z: self.map(p) for z, p in REF.items()}
        self.centre = (aspect / 2, 0.5)

        self.currents = {}
        for s, segs in CURRENTS.items():
            pts = self._segs(segs)
            self.currents[s] = Path(trim_end(pts, self.pos[model.current(s)], self.r * 1.02))

        self.gates = {}
        for n, segs in GATES.items():
            pts = trim_start(self._segs(segs), self.pos[n], self.r * 1.02)
            self.gates[n] = Path(trim_end(pts, self.pos[model.GATES[n]], self.r * 1.06))

    def map(self, p) -> tuple[float, float]:
        """Portrait reference -> rotated (CCW) -> fitted landscape."""
        X, Y = p[1], REF_W - p[0]
        return (self.aspect / 2 + self.s * (X - self._c[0]), 0.5 + self.s * (Y - self._c[1]))

    def _segs(self, segs) -> np.ndarray:
        return np.vstack([bezier(*[self.map(q) for q in seg], n=160) for seg in segs])

    def demon_path(self, pair, mesh: int) -> Path:
        a, b = np.array(self.pos[pair[0]]), np.array(self.pos[pair[1]])
        d = b - a
        normal = np.array([-d[1], d[0]])
        bulge = (0.15 + 0.12 * ((mesh * 7) % 5) / 4) * (1 if mesh % 2 else -1)
        pts = bezier(a, (a + b) / 2 + bulge * normal, b)
        pts = trim_end(trim_start(pts, a, self.r * 0.6), b, self.r * 0.6)
        return Path(pts)

    def towards_partner(self, z: int) -> tuple[float, float]:
        a, b = model.syzygy(z)
        p = self.pos[b if z == a else a]
        dx, dy = p[0] - self.pos[z][0], p[1] - self.pos[z][1]
        n = math.hypot(dx, dy)
        return dx / n, dy / n
