"""Bloom: every zone sprouts copies of the whole, which bud copies of their own.

Each (zone, slot) emits a whole number of sprouts per loop; emission k of a slot
gets its own direction, curl, length, size and spin from a hash, and k wraps
after one loop, so the garden is exactly periodic without ever looking cyclic.
"""

import math
from dataclasses import dataclass

import cairo
import numpy as np

from . import anim, model
from .anim import osc, wave
from .droste import ROUTE, Droste, Xf, _ramp, fish
from .layout import Layout
from .render import AMBER, BG, DIM, FONT, PALE, hnoise

HOLD = 0.15              # fraction of each descent spent at rest
SLOT_CYCLES = (5, 6, 7)   # sprouts per loop for each of a zone's slots
BUD_CYCLES = (9, 11)      # buds per loop for each slot on a sprout's zones


@dataclass
class Sprout:
    zone: int
    centre: np.ndarray
    radius: float
    alpha: float
    angle: float
    stem: np.ndarray
    u: float


def sprout_visibility(sigma: float) -> float:
    """Sprouts belong to wholes big enough to be read as wholes, not to lens miniatures."""
    return _ramp(sigma, 0.2, 0.6)


def _quad(a, c, b, s):
    s = np.asarray(s)[..., None]
    return (1 - s) ** 2 * a + 2 * (1 - s) * s * c + s ** 2 * b


def _grow(u):
    return 1 - (1 - u) ** 2.2


class Garden:
    def __init__(self, lay: Layout, seed: int = 0):
        self.lay, self.seed = lay, seed
        self.c = np.array(lay.centre)

    def _emit(self, origin, outward, u, h, length, size):
        """Shared life-cycle for sprouts and buds."""
        theta = math.atan2(outward[1], outward[0]) + (h(1) - 0.5) * 2.2
        L = length * (0.6 + 0.8 * h(2))
        d = np.array([math.cos(theta), math.sin(theta)])
        end = origin + L * d
        ctrl = (origin + end) / 2 + np.array([-d[1], d[0]]) * (h(3) - 0.5) * 1.4 * L * 0.5
        e = _grow(u)
        centre = _quad(origin, ctrl, end, e)
        radius = size * (0.5 + 0.5 * h(4)) * _ramp(u, 0.0, 0.45) if u > 0 else 0.0
        alpha = _ramp(u, 0.0, 0.06) * (1 - _ramp(u, 0.7, 1.0))
        angle = 2 * math.pi * h(5) + (h(6) - 0.5) * 4.0 * u
        stem = _quad(origin, ctrl, end, np.linspace(0, e, 14))
        return centre, radius, alpha, angle, stem

    def sprout(self, zone, slot, emission, u) -> Sprout:
        def h(i):
            return hnoise(self.seed, zone, slot, emission, i)
        origin = np.array(self.lay.pos[zone])
        out = origin - self.c
        if np.linalg.norm(out) < 1e-6:
            out = np.array([math.cos(2 * math.pi * h(0)), math.sin(2 * math.pi * h(0))])
        centre, radius, alpha, angle, stem = self._emit(origin, out, u, h, 0.36, 0.13)
        return Sprout(zone, centre, radius, alpha, angle, stem, u)

    def sprouts(self, t):
        out = []
        for z in model.ZONES:
            for j, c in enumerate(SLOT_CYCLES):
                x = c * t + hnoise(self.seed, z, j, 99)
                k = int(math.floor(x)) % c
                s = self.sprout(z, j, k, x - math.floor(x))
                if s.alpha > 0.005:
                    out.append(s)
        return out

    def buds(self, parent: Sprout, mini_pos: dict, t):
        """Second-generation sprouts from each zone of a sprout's copy (diagram coords)."""
        out = []
        ca, sa = math.cos(parent.angle), math.sin(parent.angle)
        rot = np.array([[ca, -sa], [sa, ca]])
        for z, m in mini_pos.items():
            origin = parent.centre + parent.radius * (rot @ m)
            for j, c in enumerate(BUD_CYCLES):
                x = c * t + hnoise(self.seed, parent.zone, z, j, 77)
                k = int(math.floor(x)) % c
                u = x - math.floor(x)

                def h(i, z=z, j=j, k=k):
                    return hnoise(self.seed, parent.zone, z, j, k, i, 5)
                centre, radius, alpha, angle, stem = self._emit(
                    origin, origin - parent.centre, u, h, parent.radius * 1.4, parent.radius * 0.38)
                alpha *= parent.alpha
                if alpha > 0.01:
                    out.append(Sprout(z, centre, radius, alpha, angle, stem, u))
        return out


class Stamp:
    """The whole in fisheye, normalised to the unit disc, precomputed once."""

    def __init__(self, lay: Layout):
        c = np.array(lay.centre)
        pts = [np.array(p) for p in lay.pos.values()]
        pts += [p for path in list(lay.currents.values()) + list(lay.gates.values()) for p in path.pts]
        R = max(float(np.linalg.norm(p - c)) for p in pts) + lay.r
        lam = R / 2

        def m(p):
            return fish(np.asarray(p, float) - c, lam) / lam

        def sub(a, n):
            return a[np.linspace(0, len(a) - 1, n).astype(int)]
        self.currents = [m(sub(p.pts, 24)) for p in lay.currents.values()]
        self.gates = [m(sub(p.pts, 20)) for p in lay.gates.values()]
        self.pos = {z: m(p)[0] if m(p).ndim > 1 else m(p) for z, p in lay.pos.items()}
        self.node_r = {}
        for z, p in lay.pos.items():
            p = np.array(p)
            eps = 1e-4
            stretch = np.linalg.norm(m(p + [eps, 0]) - m(p)) / eps
            self.node_r[z] = lay.r * 0.92 * stretch
        self.pairs = [(self.pos[a], self.pos[b]) for a, b in model.SYZYGIES]


class Bloom:
    def __init__(self, width, height, n_frames, seed=0, noise=True, finish="crt"):
        self.w, self.h, self.n, self.seed, self.noise = width, height, n_frames, seed, noise
        self.aspect = width / height
        self.d = Droste(width, height, n_frames, seed, noise, finish=finish)  # top-level whole, post, helpers
        self.lay = self.d.lay
        self.garden = Garden(self.lay, seed)
        self.stamp = Stamp(self.lay)

    def _descent(self, t):
        seg = min(len(ROUTE) - 1, int(t * len(ROUTE)))
        u = t * len(ROUTE) - seg
        return seg, ROUTE[seg], _ramp(u, HOLD, 1.0)

    def camera_angle(self, t) -> float:
        """Half steady spin, half spiralling with the dives: one full turn per loop."""
        seg, _, g = self._descent(t) if t < 1.0 else (len(ROUTE) - 1, None, 1.0)
        return 2 * math.pi * (0.5 * t + 0.5 * (seg + g) / len(ROUTE)) + 0.04 * osc(t, 3)

    def _camera(self, t) -> Xf:
        cx, cy = self.lay.centre
        rot = self.camera_angle(t)
        sc = 1.0 + 0.04 * osc(t, 2, 0.25)
        dx, dy = 0.02 * osc(t, 1, 0.1) + 0.006 * osc(t, 7), 0.015 * osc(t, 3, 0.3)
        cr, sr = math.cos(rot), math.sin(rot)
        mtx = np.array([[cr, -sr], [sr, cr]]) * sc
        return Xf(lambda p: (p - [cx, cy]) @ mtx.T + [cx + dx, cy + dy])

    def frame(self, i):
        idx = i % self.n
        t = idx / self.n
        surf = cairo.ImageSurface(cairo.FORMAT_RGB24, self.w, self.h)
        ctx = cairo.Context(surf)
        ctx.set_source_rgb(*BG)
        ctx.paint()
        ctx.scale(self.h, self.h)
        ctx.set_line_cap(cairo.LINE_CAP_ROUND)
        ctx.set_line_join(cairo.LINE_JOIN_ROUND)

        swarm = self.d.post.finish == "swarm"
        self.d.capture = [] if swarm else None
        cam = self._camera(t)
        self.d._dust(ctx, t, cam)
        sprouts = self.garden.sprouts(t)
        buds = {id(sp): self.garden.buds(sp, self.stamp.pos, t) if sp.radius > 0.03 else [] for sp in sprouts}
        self._count = 0
        _, target, g = self._descent(t)
        if g <= 0.0:
            self._bloom_whole(ctx, cam, t, idx, 1.0, sprouts, buds)
        else:
            zoom = self.d.zoom
            outer_a = 1.0 - _ramp(g, 0.35, 0.8)
            if outer_a > 0:
                self._bloom_whole(ctx, zoom.outer(g, target).then(cam), t, idx, outer_a, sprouts, buds,
                                  suppress=target)
            self._bloom_whole(ctx, zoom.child(g, target).then(cam), t, idx, 1.0, sprouts, buds)
        self._hud(ctx, t, self._count, target, g)

        surf.flush()
        buf = np.ndarray((self.h, surf.get_stride() // 4, 4), np.uint8, surf.get_data())
        img = buf[:, : self.w, :3].astype(np.float32) / 255.0
        flicker = 1.0 + 0.03 * wave(t, 45) - 0.04 * (self.noise and hnoise(self.seed, idx, 3) > 0.96)
        out = self.d.post(img, idx, flicker)
        if swarm:
            ops, self.d.capture = self.d.capture, None
            return out, ops
        return out

    def _bloom_whole(self, ctx, T, t, idx, alpha, sprouts, buds, suppress=None):
        vis = alpha * sprout_visibility(T.scale(self.lay.centre))
        if vis > 0.005:
            for sp in sorted(sprouts, key=lambda s: -s.u):
                for b in buds[id(sp)]:
                    self._sprout(ctx, T, b, t, detail=False, mult=vis)
                self._sprout(ctx, T, sp, t, detail=True, mult=vis)
                self._count += 1 + len(buds[id(sp)])
        self.d._whole(ctx, T, t, idx, alpha, suppress=suppress)

    def _sprout(self, ctx, cam, sp: Sprout, t, detail, mult=1.0):
        a = sp.alpha * mult
        pop = 1.0 + 1.5 * (1 - _ramp(sp.u, 0.0, 0.12))  # flash at birth
        stem = cam(sp.stem)
        if len(stem) > 1:
            for width, col, al in ((0.006 if detail else 0.0025, AMBER, 0.25), (0.0018 if detail else 0.0008, PALE, 0.7)):
                ctx.set_line_width(width)
                ctx.set_source_rgba(*col, min(1.0, a * al * pop))
                ctx.new_path()
                ctx.move_to(*stem[0])
                for q in stem[1:]:
                    ctx.line_to(*q)
                ctx.stroke()
        if sp.radius <= 0.0005:
            return
        x, y = cam.pt(sp.centre)
        r = sp.radius * cam.scale(sp.centre)
        if detail and self.d.capture is not None and r > 0.02:
            self.d.capture.append(("@sprout", sp.zone, x, y, r, a))  # detector candidates
        ctx.new_sub_path()
        ctx.arc(x, y, r, 0, 2 * math.pi)
        g = cairo.RadialGradient(x, y, r * 0.1, x, y, r)
        g.add_color_stop_rgba(0, 0.05, 0.03, 0.01, a * 0.9)
        g.add_color_stop_rgba(1, 0.18, 0.1, 0.03, a * 0.9)
        ctx.set_source(g)
        ctx.fill_preserve()
        ctx.set_line_width(max(0.0005, r * 0.05))
        ctx.set_source_rgba(*AMBER, min(1.0, a * 0.9 * pop))
        ctx.stroke()
        if r * self.h < 5:
            return
        ca, sa = math.cos(sp.angle), math.sin(sp.angle)
        rot = np.array([[ca, -sa], [sa, ca]])

        def place(m):
            return cam(sp.centre + sp.radius * (np.atleast_2d(m) @ rot.T))
        st = self.stamp
        lw = max(0.0004, r * 0.02)
        # Syzygy ligaments.
        ctx.set_line_width(lw * 2.5)
        ctx.set_source_rgba(*PALE, a * 0.6)
        ctx.new_path()
        for p, q in st.pairs:
            seg = place(np.array([p, q]))
            ctx.move_to(*seg[0])
            ctx.line_to(*seg[1])
        ctx.stroke()
        # Currents and (when big enough) gates.
        ctx.set_line_width(lw * 3)
        ctx.set_source_rgba(*AMBER, a * 0.7)
        ctx.new_path()
        for c in st.currents:
            pts = place(c)
            ctx.move_to(*pts[0])
            for q in pts[1:]:
                ctx.line_to(*q)
        ctx.stroke()
        if detail and r * self.h > 40:
            ctx.set_line_width(lw)
            ctx.set_source_rgba(*AMBER, a * 0.45)
            ctx.new_path()
            for gp in st.gates:
                pts = place(gp)
                ctx.move_to(*pts[0])
                for q in pts[1:]:
                    ctx.line_to(*q)
            ctx.stroke()
        # Zones: little dials.
        ctx.new_path()
        for z, m in st.pos.items():
            (zx, zy), = place(m)
            zr = st.node_r[z] * r
            ctx.new_sub_path()
            ctx.arc(zx, zy, zr, 0, 2 * math.pi)
        ctx.set_source_rgba(*AMBER, a * (0.55 + 0.3 * wave(t, 9, sp.zone / 10)))
        ctx.fill_preserve()
        ctx.set_line_width(lw)
        ctx.set_source_rgba(*PALE, a * 0.8)
        ctx.stroke()
        if detail and r * self.h > 60:
            for z, m in st.pos.items():
                (zx, zy), = place(m)
                self.d._text(ctx, str(z), zx, zy, st.node_r[z] * r * 1.1, BG, a, bold=True, anchor="centre")

    def _hud(self, ctx, t, count, target, g):
        k = int(t * anim.PHASES) % anim.PHASES
        tx = self.d._text
        tx(ctx, "DECIMAL LABYRINTH", 0.04, 0.06, 0.022, AMBER, 0.9, bold=True, halo=True)
        tx(ctx, "EVERY ZONE SPROUTS THE WHOLE", 0.04, 0.082, 0.010, AMBER, 0.8, halo=True)
        tx(ctx, f"LIVE COPIES  {count:04d}", 0.04, 0.098, 0.010, PALE, 0.9, halo=True)
        route = "  >  ".join(f"[{z}]" if z == target else str(z) for z in ROUTE + [ROUTE[0]])
        tx(ctx, f"DESCENT  {route}   {int(g * 100):3d}%", 0.04, 0.130, 0.010, AMBER, 0.8, halo=True)
        tx(ctx, f"PHASE {k + 1}/9   CROSSING {self.d.schedule.crossings[k].label}", 0.04, 0.114, 0.010,
           AMBER, 0.8, halo=True)
