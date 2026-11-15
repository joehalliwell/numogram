"""Conserved dithering: a fixed number of particles, moved to wherever focus is needed.

Each frame the N highest-priority grid cells become targets (priority = brightness, plus a
fixed per-cell noise so dim regions take a stable dithered subset). Particles already on a
surviving target stay put; the rest are paired with the newly needed cells in Hilbert-curve
order (locality-preserving) and travel there under a speed limit. Particles parked on
zero-priority cells are invisible: idle budget waiting to be recruited.
"""

import math
from functools import partial

import numpy as np

VISIBLE = 0.02  # a target this dim or dimmer is a parking spot


def hilbert(y, x, order: int) -> np.ndarray:
    """Distance along a Hilbert curve of side 2**order (vectorised xy2d)."""
    x = np.asarray(x, np.int64).copy()
    y = np.asarray(y, np.int64).copy()
    n = 1 << order
    d = np.zeros_like(x)
    s = n >> 1
    while s > 0:
        rx = (x & s) > 0
        ry = (y & s) > 0
        d += s * s * ((3 * rx) ^ ry)
        flip = ~ry & rx
        x = np.where(flip, n - 1 - x, x)
        y = np.where(flip, n - 1 - y, y)
        swap = ~ry
        x, y = np.where(swap, y, x), np.where(swap, x, y)
        s >>= 1
    return d


TRACK_R = 4  # cells: a freed particle first claims a free target this close, and steps straight there
CAPTURE_R = 16  # cells: inside this, a particle closes >= 60% of the gap a frame, so it can't trail a moving line
_LOCAL = sorted(((dy, dx) for dy in range(-TRACK_R, TRACK_R + 1) for dx in range(-TRACK_R, TRACK_R + 1)
                 if dy * dy + dx * dx <= TRACK_R * TRACK_R), key=lambda o: o[0] * o[0] + o[1] * o[1])


def _order(*sizes) -> int:
    return max(1, math.ceil(math.log2(max(sizes) + 1)))


_SNAP = sorted(((dy, dx) for dy in range(-3, 4) for dx in range(-3, 4) if dy * dy + dx * dx <= 9),
               key=lambda o: o[0] * o[0] + o[1] * o[1])


class HilbertSwarm:
    """The first swarm: particles on surviving targets stay put; freed particles are paired
    with newly needed cells in Hilbert-curve order and fly there. Under a moving camera
    this sends many particles on long detours, which reads as glitchy streaming.

    In flight, headings are bent by a smooth swirl field (whorl), fading to straight in
    the last cells so particles still land exactly. Patches can lose tracking: their
    particles let go, spin outward, and are re-acquired when the event ends."""

    def __init__(self, h, w, n, seed=0, v_max=24.0, v_min=1.0, ease=0.3, jitter=0.25, whorl=1.1):
        self.h, self.w, self.n = h, w, n
        self.v_max, self.v_min, self.ease, self.jitter, self.whorl = v_max, v_min, ease, jitter, whorl
        self.seed = seed
        rng = np.random.default_rng(seed)
        self.noise = rng.random(h * w).astype(np.float32)
        self.order = _order(h, w)
        yy, xx = np.divmod(np.arange(h * w), w)
        self.hcell = hilbert(yy, xx, self.order)
        start = rng.choice(h * w, n, replace=False)
        self.pos = np.stack(np.divmod(start, w), axis=1).astype(np.float64)
        self.tgt = np.full(n, -1, np.int64)
        self.prio = np.zeros(h * w, np.float32)
        self.lost = np.zeros(n, bool)
        self.lost_vel = np.zeros((n, 2))
        self.lost_left = 0
        self.burst_scale = 1.0
        self.t = 0.0

    def select(self, prio: np.ndarray) -> np.ndarray:
        key = prio.ravel() + self.jitter * (self.noise - 0.5)
        return np.argpartition(-key, self.n - 1)[: self.n]

    # -- losing tracking ----------------------------------------------------------------
    def lose(self, centre, radius, frames, burst=1.0):
        """Particles within radius of centre (grid cells) let go and spin outward."""
        if self.lost_left > 0:
            return
        d = self.pos - np.asarray(centre, float)
        r = np.linalg.norm(d, axis=1)
        sel = (r < radius) & (self.tgt >= 0)
        if not sel.any():
            return
        out = d[sel] / np.maximum(r[sel], 1e-6)[:, None]
        tan = np.stack([-out[:, 1], out[:, 0]], 1)
        rng = np.random.default_rng((self.seed, int(centre[0] * 977 + centre[1])))
        spin = rng.choice([-1.0, 1.0])
        self.lost_vel[sel] = burst * (out * rng.uniform(0.5, 2.5, (sel.sum(), 1))
                                      + spin * tan * rng.uniform(1.5, 4.0, (sel.sum(), 1)))
        self.tgt[sel] = -1
        self.lost[sel] = True
        self.lost_left = frames

    def maybe_lose(self, k: int, fps: int = 30, rate: float = 0.5):
        """Deterministic, occasional tracking loss: about `rate` events per second."""
        if self.lost_left > 0 or _hash01(self.seed, k, 501) > rate / fps:
            return
        lit = np.nonzero((self.tgt >= 0) & (self.prio[np.maximum(self.tgt, 0)] > 0.5))[0]
        if not len(lit):
            return
        i = lit[int(_hash01(self.seed, k, 502) * len(lit))]
        radius = (0.04 + 0.1 * _hash01(self.seed, k, 503)) * self.h
        frames = int((0.25 + 0.5 * _hash01(self.seed, k, 504)) * fps)
        self.lose(self.pos[i].copy(), radius, max(2, frames), burst=30 / fps * self.h / 720 * self.burst_scale)

    # -- stepping -------------------------------------------------------------------------
    def _swirl(self, p):
        """Smooth signed field in [-1, 1] over the grid; evolves with loop phase t."""
        y, x = p[:, 0] / self.h, p[:, 1] / self.w
        ph = 2 * np.pi * self.t
        f = (np.sin(2 * np.pi * (1.3 * x + 0.4 * y) + ph) + np.sin(2 * np.pi * (-0.5 * x + 1.7 * y) - 2 * ph)
             + np.sin(2 * np.pi * (2.1 * x - 1.1 * y) + 3 * ph))
        return np.tanh(1.2 * f)

    def step(self, prio: np.ndarray, t: float = 0.0):
        self.t = t
        self.prio = prio.ravel().astype(np.float32)
        if self.lost_left > 0:
            self.lost_left -= 1
            if self.lost_left == 0:
                self.lost[:] = False
        targets = self.select(prio)
        wanted = np.zeros(self.h * self.w, bool)
        wanted[targets] = True
        has = self.tgt >= 0
        self.tgt[has & ~wanted[np.maximum(self.tgt, 0)]] = -1

        taken = np.zeros(self.h * self.w, bool)
        taken[self.tgt[self.tgt >= 0]] = True
        free = targets[~taken[targets]]
        idle = np.nonzero((self.tgt < 0) & ~self.lost)[0]
        m = min(len(idle), len(free))
        if m:
            p = np.rint(self.pos[idle]).astype(np.int64)
            p[:, 0] = p[:, 0].clip(0, self.h - 1)
            p[:, 1] = p[:, 1].clip(0, self.w - 1)
            by_curve = idle[np.argsort(hilbert(p[:, 0], p[:, 1], self.order), kind="stable")]
            cells = free[np.argsort(self.hcell[free], kind="stable")]
            if m < len(idle):   # fewer free cells than idle particles (some are lost)
                pick = np.linspace(0, len(idle) - 1, m).astype(int)
                by_curve = by_curve[pick]
            elif m < len(free):
                cells = cells[np.linspace(0, len(free) - 1, m).astype(int)]
            self.tgt[by_curve] = cells

        # Lost particles drift on their burst velocity, decaying, curling with the field.
        lost = np.nonzero(self.lost)[0]
        if len(lost):
            v = self.lost_vel[lost]
            a = 0.25 * self._swirl(self.pos[lost])
            c, s_ = np.cos(a), np.sin(a)
            v = np.stack([c * v[:, 0] - s_ * v[:, 1], s_ * v[:, 0] + c * v[:, 1]], 1) * 0.9
            self.lost_vel[lost] = v
            self.pos[lost] += v
            self.pos[lost, 0] = self.pos[lost, 0].clip(0, self.h - 1)
            self.pos[lost, 1] = self.pos[lost, 1].clip(0, self.w - 1)

        go = np.nonzero(self.tgt >= 0)[0]
        dest = np.stack(np.divmod(self.tgt[go], self.w), axis=1).astype(np.float64)
        d = dest - self.pos[go]
        dist = np.linalg.norm(d, axis=1)
        moving = dist > 0
        ease, vmax = self._per(self.ease, go), self._per(self.v_max, go)  # scalars or per-particle
        stride = np.minimum(np.clip(ease * dist, self.v_min, vmax), dist)
        u = np.zeros_like(d)
        u[moving] = d[moving] / dist[moving, None]
        # Whorl: bend the heading by up to `whorl` radians, straightening near the target.
        bend = self.whorl * np.clip((dist - 2.0) / 20.0, 0.0, 1.0) * self._swirl(self.pos[go])
        c, s_ = np.cos(bend), np.sin(bend)
        u = np.stack([c * u[:, 0] - s_ * u[:, 1], s_ * u[:, 0] + c * u[:, 1]], 1)
        self.pos[go] += u * stride[:, None]

    @staticmethod
    def _per(v, idx):
        return v[idx] if np.ndim(v) else v

    def _settled(self):
        dest = np.stack(np.divmod(np.maximum(self.tgt, 0), self.w), axis=1)
        return (self.tgt >= 0) & (np.linalg.norm(dest - self.pos, axis=1) < 0.5)

    def _cells(self, idx):
        q = np.rint(self.pos[idx]).astype(np.int64)
        q[:, 0] = q[:, 0].clip(0, self.h - 1)
        q[:, 1] = q[:, 1].clip(0, self.w - 1)
        return q[:, 0] * self.w + q[:, 1]

    def _aimed(self):
        return (self.tgt >= 0) & (self.prio[np.maximum(self.tgt, 0)] > VISIBLE)

    def visible(self) -> np.ndarray:
        return self._settled() & self._aimed()

    def flying(self) -> np.ndarray:
        return (~self._settled() & self._aimed()) | self.lost

    def visible_cells(self) -> np.ndarray:
        return np.rint(self.pos[self.visible()]).astype(np.int64)

    def in_flight(self) -> np.ndarray:
        return self.pos[self.flying()]


class TrackedSwarm:
    """Hilbert swarm plus local tracking, a capture zone and on-demand eviction (more structure at
    slow speeds, but straight snapping moves leave rectilinear artifacts). The first swarm: particles on surviving targets stay put; freed particles are paired
    with newly needed cells in Hilbert-curve order and fly there. Under a moving camera
    this sends many particles on long detours, which reads as glitchy streaming.

    In flight, headings are bent by a smooth swirl field (whorl), fading to straight in
    the last cells so particles still land exactly. Patches can lose tracking: their
    particles let go, spin outward, and are re-acquired when the event ends."""

    def __init__(self, h, w, n, seed=0, v_max=24.0, v_min=1.0, ease=0.3, jitter=0.25, whorl=1.1,
                 capture_whorl=False):
        self.capture_whorl = capture_whorl   # close-ins arc in on the swirl instead of snapping straight
        self.h, self.w, self.n = h, w, n
        self.v_max, self.v_min, self.ease, self.jitter, self.whorl = v_max, v_min, ease, jitter, whorl
        self.seed = seed
        rng = np.random.default_rng(seed)
        self.noise = rng.random(h * w).astype(np.float32)
        self.order = _order(h, w)
        yy, xx = np.divmod(np.arange(h * w), w)
        self.hcell = hilbert(yy, xx, self.order)
        start = rng.choice(h * w, n, replace=False)
        self.pos = np.stack(np.divmod(start, w), axis=1).astype(np.float64)
        self.tgt = np.full(n, -1, np.int64)
        self.prio = np.zeros(h * w, np.float32)
        self.lost = np.zeros(n, bool)
        self.lost_vel = np.zeros((n, 2))
        self.lost_left = 0
        self.burst_scale = 1.0
        self.curl = rng.normal(0.0, 0.6, n)   # per-particle swirl bias: paths fan out instead of stacking
        self.t = 0.0

    def select(self, prio: np.ndarray) -> np.ndarray:
        key = prio.ravel() + self.jitter * (self.noise - 0.5)
        return np.argpartition(-key, self.n - 1)[: self.n]

    # -- losing tracking ----------------------------------------------------------------
    def lose(self, centre, radius, frames, burst=1.0):
        """Particles within radius of centre (grid cells) let go and spin outward."""
        if self.lost_left > 0:
            return
        d = self.pos - np.asarray(centre, float)
        r = np.linalg.norm(d, axis=1)
        sel = (r < radius) & (self.tgt >= 0)
        if not sel.any():
            return
        out = d[sel] / np.maximum(r[sel], 1e-6)[:, None]
        tan = np.stack([-out[:, 1], out[:, 0]], 1)
        rng = np.random.default_rng((self.seed, int(centre[0] * 977 + centre[1])))
        spin = rng.choice([-1.0, 1.0])
        self.lost_vel[sel] = burst * (out * rng.uniform(0.5, 2.5, (sel.sum(), 1))
                                      + spin * tan * rng.uniform(1.5, 4.0, (sel.sum(), 1)))
        self.tgt[sel] = -1
        self.lost[sel] = True
        self.lost_left = frames

    def maybe_lose(self, k: int, fps: int = 30, rate: float = 0.5):
        """Deterministic, occasional tracking loss: about `rate` events per second."""
        if self.lost_left > 0 or _hash01(self.seed, k, 501) > rate / fps:
            return
        lit = np.nonzero((self.tgt >= 0) & (self.prio[np.maximum(self.tgt, 0)] > 0.5))[0]
        if not len(lit):
            return
        i = lit[int(_hash01(self.seed, k, 502) * len(lit))]
        radius = (0.04 + 0.1 * _hash01(self.seed, k, 503)) * self.h
        frames = int((0.25 + 0.5 * _hash01(self.seed, k, 504)) * fps)
        self.lose(self.pos[i].copy(), radius, max(2, frames), burst=30 / fps * self.h / 720 * self.burst_scale)

    # -- stepping -------------------------------------------------------------------------
    def _claim_local(self, idle, free, far=None):
        """Freed particles claim the nearest free target within TRACK_R (spiral passes).
        `far`: particles holding visible cells from beyond TRACK_R; a local claimant may take such
        a cell, evicting its holder. Returns leftover particles, leftover cells, evicted particles."""
        far = np.zeros(0, np.int64) if far is None else far
        far_cells = self.tgt[far].copy()
        vis_free = np.concatenate([free[self.prio[free] > VISIBLE], far_cells])
        park_free = free[self.prio[free] <= VISIBLE]
        # Visible cells first. Parked particles may hop to a nearby visible cell too (a moving line
        # often leaves its old cells behind as parking spots); their spots are refilled below.
        parked = np.nonzero((self.tgt >= 0) & (self.prio[np.maximum(self.tgt, 0)] <= VISIBLE) & ~self.lost)[0]
        old = self.tgt[parked].copy()
        claimants = np.concatenate([idle, parked])
        pending, vis_left = self._claim_ring(claimants, vis_free)
        # Far holders whose cell a claimant took are evicted; the others keep their reservation.
        won = np.setdiff1d(claimants, pending)
        taken_cells = self.tgt[won]
        evicted = far[np.isin(far_cells, taken_cells)]
        kept = ~np.isin(far_cells, taken_cells)
        vis_left = vis_left[~np.isin(vis_left, far_cells[kept])]  # still reserved by their holders
        self.tgt[evicted] = -1
        moved = self.tgt[parked] != old
        park_free = np.concatenate([park_free, old[moved]])
        pending = pending[~np.isin(pending, parked)]       # parked particles that stayed keep their spot
        pending, park_left = self._claim_ring(pending, park_free)
        return pending, np.concatenate([vis_left, park_left]), evicted

    def _claim_ring(self, pending, cells):
        if not len(pending) or not len(cells):
            return pending, cells
        hole = np.zeros(self.h * self.w, bool)
        hole[cells] = True
        base = np.rint(self.pos[pending]).astype(np.int64)
        for dy, dx in _LOCAL:
            if not len(pending):
                break
            q = base + (dy, dx)
            ok = (q[:, 0] >= 0) & (q[:, 0] < self.h) & (q[:, 1] >= 0) & (q[:, 1] < self.w)
            c = np.where(ok, q[:, 0] * self.w + q[:, 1], 0)
            cand = np.nonzero(ok & hole[c])[0]
            if len(cand):
                _, first = np.unique(c[cand], return_index=True)
                win = cand[first]
                self.tgt[pending[win]] = c[win]
                hole[c[win]] = False
                keep = np.ones(len(pending), bool)
                keep[win] = False
                pending, base = pending[keep], base[keep]
        return pending, cells[hole[cells]]

    def _swirl(self, p):
        """Smooth signed field in [-1, 1] over the grid; evolves with loop phase t."""
        y, x = p[:, 0] / self.h, p[:, 1] / self.w
        ph = 2 * np.pi * self.t
        f = (np.sin(2 * np.pi * (1.3 * x + 0.4 * y) + ph) + np.sin(2 * np.pi * (-0.5 * x + 1.7 * y) - 2 * ph)
             + np.sin(2 * np.pi * (2.1 * x - 1.1 * y) + 3 * ph))
        return np.tanh(1.2 * f)

    def step(self, prio: np.ndarray, t: float = 0.0):
        self.t = t
        self.prio = prio.ravel().astype(np.float32)
        if self.lost_left > 0:
            self.lost_left -= 1
            if self.lost_left == 0:
                self.lost[:] = False
        targets = self.select(prio)
        wanted = np.zeros(self.h * self.w, bool)
        wanted[targets] = True
        has = self.tgt >= 0
        self.tgt[has & ~wanted[np.maximum(self.tgt, 0)]] = -1

        # A far-off particle's reservation on a visible cell can be taken by a local claimant; the
        # evicted particle is re-paired. Reservations nobody nearby wants are left alone, so
        # flights keep their destinations and arrive.
        has = self.tgt >= 0
        dest = np.stack(np.divmod(np.maximum(self.tgt, 0), self.w), axis=1)
        far = np.nonzero(has & (np.linalg.norm(dest - self.pos, axis=1) > TRACK_R)
                         & (self.prio[np.maximum(self.tgt, 0)] > VISIBLE))[0]

        taken = np.zeros(self.h * self.w, bool)
        taken[self.tgt[self.tgt >= 0]] = True
        free = targets[~taken[targets]]
        idle = np.nonzero((self.tgt < 0) & ~self.lost)[0]
        idle, free, evicted = self._claim_local(idle, free, far)
        idle = np.concatenate([idle, evicted])
        m = min(len(idle), len(free))
        if m:
            p = np.rint(self.pos[idle]).astype(np.int64)
            p[:, 0] = p[:, 0].clip(0, self.h - 1)
            p[:, 1] = p[:, 1].clip(0, self.w - 1)
            by_curve = idle[np.argsort(hilbert(p[:, 0], p[:, 1], self.order), kind="stable")]
            cells = free[np.argsort(self.hcell[free], kind="stable")]
            if m < len(idle):   # fewer free cells than idle particles (some are lost)
                pick = np.linspace(0, len(idle) - 1, m).astype(int)
                by_curve = by_curve[pick]
            elif m < len(free):
                cells = cells[np.linspace(0, len(free) - 1, m).astype(int)]
            self.tgt[by_curve] = cells

        # Lost particles drift on their burst velocity, decaying, curling with the field.
        lost = np.nonzero(self.lost)[0]
        if len(lost):
            v = self.lost_vel[lost]
            a = 0.25 * self._swirl(self.pos[lost])
            c, s_ = np.cos(a), np.sin(a)
            v = np.stack([c * v[:, 0] - s_ * v[:, 1], s_ * v[:, 0] + c * v[:, 1]], 1) * 0.9
            self.lost_vel[lost] = v
            self.pos[lost] += v
            self.pos[lost, 0] = self.pos[lost, 0].clip(0, self.h - 1)
            self.pos[lost, 1] = self.pos[lost, 1].clip(0, self.w - 1)

        go = np.nonzero(self.tgt >= 0)[0]
        dest = np.stack(np.divmod(self.tgt[go], self.w), axis=1).astype(np.float64)
        d = dest - self.pos[go]
        dist = np.linalg.norm(d, axis=1)
        moving = dist > 0
        ease, vmax = self._per(self.ease, go), self._per(self.v_max, go)  # scalars or per-particle
        tracking = dist <= TRACK_R   # local re-claims land at once, straight: lines follow the camera
        stride = np.minimum(np.clip(ease * dist, self.v_min, vmax), dist)
        capture = (dist > TRACK_R) & (dist <= CAPTURE_R)
        stride = np.where(capture, np.maximum(stride, 0.6 * dist), stride)
        stride = np.where(tracking, dist, stride)
        u = np.zeros_like(d)
        u[moving] = d[moving] / dist[moving, None]
        # Whorl: bend the heading by up to `whorl` radians, straightening near the target.
        swirl = np.tanh(np.arctanh(np.clip(self._swirl(self.pos[go]), -0.999, 0.999)) + self.curl[go])
        bend = self.whorl * np.clip((dist - 2.0) / 20.0, 0.0, 1.0) * swirl
        if self.capture_whorl:   # arc in: full swirl at the zone's edge, straight only in the last cells
            bend[capture] = self.whorl * swirl[capture] * np.clip((dist[capture] - TRACK_R) / CAPTURE_R, 0, 1)
            bend[tracking] = 0.0
        else:
            bend[tracking | capture] = 0.0
        c, s_ = np.cos(bend), np.sin(bend)
        u = np.stack([c * u[:, 0] - s_ * u[:, 1], s_ * u[:, 0] + c * u[:, 1]], 1)
        self.pos[go] += u * stride[:, None]

    @staticmethod
    def _per(v, idx):
        return v[idx] if np.ndim(v) else v

    def _settled(self):
        dest = np.stack(np.divmod(np.maximum(self.tgt, 0), self.w), axis=1)
        return (self.tgt >= 0) & (np.linalg.norm(dest - self.pos, axis=1) < 0.5)

    def _cells(self, idx):
        q = np.rint(self.pos[idx]).astype(np.int64)
        q[:, 0] = q[:, 0].clip(0, self.h - 1)
        q[:, 1] = q[:, 1].clip(0, self.w - 1)
        return q[:, 0] * self.w + q[:, 1]

    def _aimed(self):
        return (self.tgt >= 0) & (self.prio[np.maximum(self.tgt, 0)] > VISIBLE)

    def visible(self) -> np.ndarray:
        return self._settled() & self._aimed()

    def flying(self) -> np.ndarray:
        return (~self._settled() & self._aimed()) | self.lost

    def visible_cells(self) -> np.ndarray:
        return np.rint(self.pos[self.visible()]).astype(np.int64)

    def in_flight(self) -> np.ndarray:
        return self.pos[self.flying()]


def _hash01(*xs: int) -> float:
    h = 2166136261
    for x in xs:
        h = ((h ^ (int(x) & 0xFFFFFFFF)) * 16777619) & 0xFFFFFFFF
    h ^= h >> 15
    h = (h * 2246822519) & 0xFFFFFFFF
    h ^= h >> 13
    return h / 2**32


class SlicedSwarm:
    """Particles split into a visible group (feeding cells brighter than VISIBLE) and a parked
    group. Each frame both groups are transported to their targets by sliced optimal
    transport; small displacements are taken at once (tracking), large ones under a speed
    limit (flight). Tracking particles then snap to unfilled target cells nearby, so moving
    shapes stay crisp."""

    def __init__(self, h, w, n, seed=0, v_max=24.0, v_min=1.0, ease=0.3, jitter=0.25,
                 v_track=4.0, directions=8):
        self.h, self.w, self.n = h, w, n
        self.v_max, self.v_min, self.ease, self.jitter = v_max, v_min, ease, jitter
        self.v_track, self.k = v_track, directions
        rng = np.random.default_rng(seed)
        self.noise = rng.random(h * w).astype(np.float32)
        self.rank = rng.permutation(n)            # fixed order for promotions/demotions
        self.order = _order(h, w)
        yy, xx = np.divmod(np.arange(h * w), w)
        self.hcell = hilbert(yy, xx, self.order)
        start = rng.choice(h * w, n, replace=False)
        self.pos = np.stack(np.divmod(start, w), axis=1).astype(np.float64)
        self.group = np.zeros(n, bool)            # True: visible group
        self.settled = np.zeros(n, bool)
        self.prio = np.zeros(h * w, np.float32)
        self.frame = 0

    def select(self, prio: np.ndarray) -> np.ndarray:
        key = prio.ravel() + self.jitter * (self.noise - 0.5)
        return np.argpartition(-key, self.n - 1)[: self.n]

    def _cells(self, idx):
        q = np.rint(self.pos[idx]).astype(np.int64)
        q[:, 0] = q[:, 0].clip(0, self.h - 1)
        q[:, 1] = q[:, 1].clip(0, self.w - 1)
        return q[:, 0] * self.w + q[:, 1]

    def _rebalance(self, n_visible):
        vis = np.nonzero(self.group)[0]
        if len(vis) > n_visible:   # demote the dimmest
            dim = vis[np.argsort(self.prio[self._cells(vis)], kind="stable")][: len(vis) - n_visible]
            self.group[dim] = False
        elif len(vis) < n_visible:  # recruit idle particles, in a fixed order
            idle = np.nonzero(~self.group)[0]
            idle = idle[np.argsort(self.rank[idle], kind="stable")][: n_visible - len(vis)]
            self.group[idle] = True

    def _sliced(self, idx, cells):
        """Displacement for particles idx onto target cells (equal counts)."""
        if not len(idx):
            return np.zeros((0, 2))
        p = self.pos[idx]
        c = np.stack(np.divmod(cells, self.w), axis=1).astype(np.float64)
        d = np.zeros_like(p)
        base = (self.frame * 0.618034) % 1.0
        for j in range(self.k):
            a = np.pi * (base + j / self.k)
            th = np.array([math.cos(a), math.sin(a)])
            pp, cc = p @ th, c @ th
            delta = np.empty(len(idx))
            delta[np.argsort(pp, kind="stable")] = np.sort(cc) - np.sort(pp)
            d += delta[:, None] * th
        return d * (2.0 / self.k)

    def _move(self, idx, d):
        dist = np.linalg.norm(d, axis=1)
        far = dist > self.v_track
        stride = np.where(far, np.clip(self.ease * dist, self.v_track, self.v_max), dist)
        stride = np.minimum(stride, dist)
        ok = dist > 0
        step = np.zeros_like(d)
        step[ok] = d[ok] / dist[ok, None] * stride[ok, None]
        self.pos[idx] += step
        return ~far

    def step(self, prio: np.ndarray, t: float = 0.0):
        self.prio = prio.ravel().astype(np.float32)
        targets = self.select(prio)
        visible_t = targets[self.prio[targets] > VISIBLE]
        parked_t = targets[self.prio[targets] <= VISIBLE]
        self._rebalance(len(visible_t))
        tracking = np.zeros(self.n, bool)
        for grp, cells in ((self.group, visible_t), (~self.group, parked_t)):
            idx = np.nonzero(grp)[0]
            tracking[idx] = self._move(idx, self._sliced(idx, cells))
        self.settled[:] = False
        self._snap(np.nonzero(self.group)[0], visible_t, tracking)
        self._snap(np.nonzero(~self.group)[0], parked_t, tracking)
        self.frame += 1

    def _snap(self, idx, cells, tracking):
        """Settle a group's particles onto unique target cells; nearby loose ones snap."""
        if not len(idx):
            return
        hole = np.zeros(self.h * self.w, bool)
        hole[cells] = True
        cell = self._cells(idx)
        on = hole[cell] & (np.abs(self.pos[idx] - np.stack(np.divmod(cell, self.w), 1)).max(1) < 0.5)
        first = np.zeros(len(idx), bool)
        uniq = np.unique(cell[on], return_index=True)[1]
        first[np.nonzero(on)[0][uniq]] = True
        self.settled[idx[first]] = True
        hole[cell[first]] = False
        loose = idx[~first & tracking[idx]]
        for dy, dx in _SNAP:
            if not len(loose):
                break
            q = np.rint(self.pos[loose]).astype(np.int64) + [dy, dx]
            ok = (q[:, 0] >= 0) & (q[:, 0] < self.h) & (q[:, 1] >= 0) & (q[:, 1] < self.w)
            c = np.where(ok, q[:, 0] * self.w + q[:, 1], 0)
            free = ok & hole[c]
            cand = np.nonzero(free)[0]
            if len(cand):
                _, first_claim = np.unique(c[cand], return_index=True)
                win = cand[first_claim]
                self.pos[loose[win]] = q[win]
                self.settled[loose[win]] = True
                hole[c[win]] = False
                loose = np.delete(loose, win)
        done = idx[self.settled[idx]]
        self.pos[done] = np.rint(self.pos[done])

    def visible(self) -> np.ndarray:
        return self.group & self.settled

    def flying(self) -> np.ndarray:
        return self.group & ~self.settled

    def visible_cells(self) -> np.ndarray:
        return np.rint(self.pos[self.visible()]).astype(np.int64)

    def in_flight(self) -> np.ndarray:
        return self.pos[self.flying()]


def close_index(now: np.ndarray, start: np.ndarray) -> np.ndarray:
    """For each current particle, the index of the start-state particle it is paired with
    (Hilbert order). Particles sitting exactly on start positions pair with themselves."""
    order = _order(float(max(now.max(), start.max())))

    def rank(p):
        q = np.rint(np.maximum(p, 0)).astype(np.int64)
        return np.argsort(hilbert(q[:, 0], q[:, 1], order), kind="stable")
    idx = np.empty(len(now), np.int64)
    idx[rank(now)] = rank(start)
    return idx


def close_targets(now: np.ndarray, start: np.ndarray) -> np.ndarray:
    """Start-state positions to slide `now` onto, to close the loop."""
    return start[close_index(now, start)]


TRANSPORTS = {"hilbert": HilbertSwarm, "tracked": TrackedSwarm, "sliced": SlicedSwarm,
              "tracked-curved": partial(TrackedSwarm, capture_whorl=True)}
Swarm = TRANSPORTS["tracked-curved"]  # the default: tracked structure, curved close-ins
