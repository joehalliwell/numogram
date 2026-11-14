"""3D sketch: the numogram as a spatial structure, orbited once per loop.

Height encodes the arithmetic: zone z sits at y = (z - 4.5) * K, so every syzygy
(z, 9 - z) is a mirror pair reflected through y = 0. The Time-Circuit is a ring
around the Plex axis (9 above, 0 below); the Warp is a satellite axis off the ring.
"""

import math

import cairo
import numpy as np

from . import anim, model
from .anim import osc, travel, wave
from .post import Post
from .render import FONT, hnoise

K = 0.24          # height per unit of (z - 4.5)
RING = 1.0        # Time-Circuit radius
WARP_R, WARP_A = 1.85, 30.0
SPHERE = 0.11     # zone radius (world units)
PAIR_ANGLE = {(7, 2): 90.0, (5, 4): 210.0, (8, 1): 330.0}

PALETTES = {
    "amber": dict(fg=(1.0, 0.64, 0.2), pale=(1.0, 0.88, 0.68), dim=(0.6, 0.34, 0.1),
                  bg=(0.022, 0.014, 0.008), ink=(0.03, 0.015, 0.005), crt=True, tint=(0.35, 0.7, 1.0)),
    "bone": dict(fg=(0.82, 0.85, 0.9), pale=(1.0, 1.0, 1.0), dim=(0.3, 0.36, 0.48),
                 bg=(0.010, 0.014, 0.026), ink=(0.02, 0.025, 0.04), crt=False, tint=(1.0, 0.85, 0.75)),
}


def _smooth(u):
    return u * u * (3 - 2 * u)


def _bezier3(a, c, b, n=60):
    s = np.linspace(0, 1, n)[:, None]
    return (1 - s) ** 2 * a + 2 * (1 - s) * s * c + s ** 2 * b


def _trim(pts, centre, r, end=True, start=False):
    d = np.linalg.norm(pts - centre, axis=1)
    if start:
        out = np.nonzero(d >= r)[0]
        pts, d = (pts[out[0]:], d[out[0]:]) if len(out) else (pts, d)
    if end:
        left = np.nonzero(d >= r)[0]
        if len(left):
            inside = np.nonzero(d[left[0]:] < r)[0]
            if len(inside):
                pts = pts[: left[0] + inside[0]]
    return pts


class Path3:
    def __init__(self, pts):
        self.pts = np.asarray(pts, float)
        seg = np.linalg.norm(np.diff(self.pts, axis=0), axis=1)
        self.cum = np.concatenate([[0], np.cumsum(seg)])
        self.length = float(self.cum[-1])

    def at(self, s):
        d = np.asarray(s) * self.length
        return np.stack([np.interp(d, self.cum, self.pts[:, i]) for i in range(3)], axis=-1)


class Structure:
    def __init__(self):
        pos = {}
        for (a, b), ang in PAIR_ANGLE.items():
            for z in (a, b):
                r = math.radians(ang)
                pos[z] = np.array([RING * math.cos(r), (z - 4.5) * K, RING * math.sin(r)])
        w = math.radians(WARP_A)
        self.warp_axis = np.array([WARP_R * math.cos(w), 0.0, WARP_R * math.sin(w)])
        for z in (6, 3):
            pos[z] = self.warp_axis + np.array([0, (z - 4.5) * K, 0])
        for z in (9, 0):
            pos[z] = np.array([0.0, (z - 4.5) * K, 0.0])
        self.pos = pos

        self.currents = {}
        for s, ang in PAIR_ANGLE.items():
            target = model.current(s)
            u = np.linspace(0, 1, 120)
            a = np.radians(ang + 120 * u)
            y = pos[target][1] * _smooth(u)
            pts = np.stack([RING * np.cos(a), y, RING * np.sin(a)], 1)
            self.currents[s] = _trim(pts, pos[target], SPHERE * 1.1)
        # Self-feeding currents: spindles that leave the syzygy's mirror point and wind onto the zone.
        for s, centre, turns, rmax in (((6, 3), self.warp_axis, 2.5, 0.3), ((9, 0), np.zeros(3), 3.0, 0.24)):
            target = model.current(s)
            u = np.linspace(0, 1, 260)
            rr = rmax * np.sin(np.pi * u) ** 0.8
            th = 2 * np.pi * turns * u
            y = pos[target][1] * u
            pts = np.stack([centre[0] + rr * np.cos(th), y, centre[2] + rr * np.sin(th)], 1)
            self.currents[s] = _trim(pts, pos[target], SPHERE * 1.1)

        # The Time-Circuit as one closed loop: each current arrives, the syzygy transmits, the next leaves.
        loop = []
        for s in ((7, 2), (5, 4), (8, 1)):
            target = model.current(s)
            nxt = model.syzygy(target)
            loop.append(self.currents[s])
            loop.append(np.linspace(pos[target], (pos[nxt[0]] + pos[nxt[1]]) / 2, 12))
        self.tc_loop = Path3(np.vstack(loop))

        self.gates = {}
        up = np.array([0, 1.0, 0])
        for n in range(1, 10):
            g = model.GATES[n]
            a, b = pos[n], pos[g]
            if g == n:
                out = np.array([a[0], 0, a[2]])
                out = out / (np.linalg.norm(out) or 1) if np.linalg.norm(out) > 1e-6 else np.array([1.0, 0, 0])
                c = a + out * 0.22
                th = np.linspace(0, 2 * np.pi, 50)
                pts = c + np.outer(np.cos(th), -out * 0.22) + np.outer(np.sin(th), up * 0.22)
            else:
                mid = (a + b) / 2
                radial = np.array([mid[0], 0, mid[2]])
                rn = np.linalg.norm(radial)
                radial = radial / rn if rn > 0.05 else np.array([0, 0, 1.0])
                tangent = np.cross(up, radial)
                c = mid + radial * 0.45 + tangent * (0.3 if n % 2 else -0.3) + up * 0.2
                pts = _bezier3(a, c, b)
            pts = _trim(pts, a, SPHERE * 1.15, end=False, start=True)
            self.gates[n] = Path3(_trim(pts, b, SPHERE * 1.2))

    def demon_path(self, pair, mesh):
        a, b = self.pos[pair[0]], self.pos[pair[1]]
        mid = (a + b) / 2
        lift = np.array([0, 0.5 + 0.1 * (mesh % 4), 0]) * (1 if mesh % 2 else -1)
        return Path3(_bezier3(a, mid + lift, b, 80))


class Orbit:
    def __init__(self, width, height, n_frames, seed=0, noise=True, palette="amber"):
        self.w, self.h, self.n, self.seed, self.noise = width, height, n_frames, seed, noise
        self.aspect = width / height
        self.pal = PALETTES[palette]
        self.st = Structure()
        self.schedule = anim.Schedule.from_seed(seed)
        self.demon_paths = [self.st.demon_path(d.pair, d.mesh) for d in self.schedule.crossings]
        self.post = Post(width, height, seed, n_frames, grain=0.007 if noise else 0.0,
                         crt=self.pal["crt"], tint=self.pal["tint"])
        rng = np.random.default_rng(seed)
        v = rng.normal(size=(360, 3))
        self.stars = v / np.linalg.norm(v, axis=1, keepdims=True) * rng.uniform(7, 11, (360, 1))
        self.star_tw = (rng.integers(2, 9, 360), rng.random(360), rng.uniform(0.1, 0.5, 360))
        self.tc_parts = (rng.random(260), rng.normal(0, 0.025, (260, 3)), rng.uniform(0.5, 1, 260))
        self.spindle_parts = {s: (rng.random(70), rng.normal(0, 0.015, (70, 3))) for s in ((6, 3), (9, 0))}

    # -- camera -----------------------------------------------------------------
    def _camera(self, t):
        th = 2 * math.pi * travel(t, 1) + 0.6
        phi = math.radians(24 + 12 * osc(t, 1, 0.25))
        d = 5.5 + 0.4 * osc(t, 2, 0.1)
        eye = np.array([d * math.cos(phi) * math.sin(th), d * math.sin(phi), d * math.cos(phi) * math.cos(th)])
        target = np.array([0.35, 0.03 * osc(t, 3), 0.15])
        f = target - eye
        f /= np.linalg.norm(f)
        r = np.cross(f, [0, 1.0, 0])
        r /= np.linalg.norm(r)
        u = np.cross(r, f)
        self.eye, self.basis, self.dist = eye, (r, u, f), d
        self.F = 1.5

    def proj(self, p):
        p = np.atleast_2d(p) - self.eye
        r, u, f = self.basis
        x, y, z = p @ r, p @ u, p @ f
        return self.aspect / 2 + self.F * x / z, 0.5 - self.F * y / z, z

    def fog(self, z):
        return np.clip(1.15 - (z - (self.dist - 2.2)) / 4.4 * 0.8, 0.25, 1.0)

    # -- primitives (painter's algorithm) ----------------------------------------
    def _polyline(self, prims, pts, width, rgb, alpha, chunk=6):
        sx, sy, z = self.proj(pts)
        for i in range(0, len(pts) - 1, chunk):
            j = min(i + chunk + 1, len(pts))
            zz = float(z[i:j].mean())
            prims.append((zz, "seg", np.stack([sx[i:j], sy[i:j]], 1), width * self.F / zz, rgb,
                          alpha * float(self.fog(zz))))

    def _dots(self, prims, pts, radius, rgb, alphas):
        sx, sy, z = self.proj(pts)
        for x, y, zz, a in zip(sx, sy, z, np.broadcast_to(alphas, z.shape)):
            if a > 0.01:
                prims.append((float(zz), "dot", (x, y), radius * self.F / zz, rgb, a * float(self.fog(zz))))

    def frame(self, i):
        idx = i % self.n
        t = idx / self.n
        P = self.pal
        self._camera(t)
        surf = cairo.ImageSurface(cairo.FORMAT_RGB24, self.w, self.h)
        ctx = cairo.Context(surf)
        ctx.set_source_rgb(*P["bg"])
        ctx.paint()
        ctx.scale(self.h, self.h)
        ctx.set_line_cap(cairo.LINE_CAP_ROUND)
        ctx.set_line_join(cairo.LINE_JOIN_ROUND)

        self._backdrop(ctx, t)
        prims = []
        self._structure(prims, t)
        prims.sort(key=lambda p: -p[0])
        for p in prims:
            self._draw(ctx, p, t, idx)
        self._hud(ctx, t)

        surf.flush()
        buf = np.ndarray((self.h, surf.get_stride() // 4, 4), np.uint8, surf.get_data())
        img = buf[:, : self.w, :3].astype(np.float32) / 255.0
        return self.post(img, idx, 1.0 + 0.015 * wave(t, 45))

    def _backdrop(self, ctx, t):
        P = self.pal
        sx, sy, z = self.proj(self.stars)
        cyc, off, amp = self.star_tw
        tw = 0.5 + 0.5 * np.cos(2 * np.pi * (cyc * t + off))
        for x, y, zz, a in zip(sx, sy, z, amp * (0.4 + 0.6 * tw)):
            if zz > 0.5:
                ctx.set_source_rgba(*P["fg"], a)
                ctx.new_sub_path()
                ctx.arc(x, y, 0.0012, 0, 2 * math.pi)
                ctx.fill()
        # Floor: a polar grid below the structure, for parallax.
        prims = []
        floor = -1.35
        for r in np.arange(0.5, 3.01, 0.5):
            th = np.linspace(0, 2 * np.pi, 96)
            self._polyline(prims, np.stack([r * np.cos(th), np.full_like(th, floor), r * np.sin(th)], 1),
                           0.004, P["dim"], 0.35, chunk=4)
        for k in range(12):
            a = k * np.pi / 6
            pts = np.stack([np.linspace(0.5, 3, 12) * np.cos(a), np.full(12, floor),
                            np.linspace(0.5, 3, 12) * np.sin(a)], 1)
            self._polyline(prims, pts, 0.003, P["dim"], 0.25)
        prims.sort(key=lambda p: -p[0])
        for p in prims:
            self._draw(ctx, p, t, 0)

    def _structure(self, prims, t):
        P, st = self.pal, self.st
        dom = self.schedule.dominant
        # Axes: the Plex spine and the Warp's satellite axis.
        self._polyline(prims, np.linspace([0, -1.35, 0], [0, 1.35, 0], 30), 0.006, P["dim"], 0.6)
        self._polyline(prims, np.linspace(st.warp_axis + [0, -0.8, 0], st.warp_axis + [0, 0.8, 0], 16),
                       0.005, P["dim"], 0.5)
        th = np.linspace(0, 2 * np.pi, 120)
        self._polyline(prims, np.stack([RING * np.cos(th), 0 * th, RING * np.sin(th)], 1), 0.004, P["dim"], 0.5)

        # Syzygy bridges: vertical mirror lines, breathing.
        for s in model.SYZYGIES:
            a = 0.45 + 0.3 * wave(t, 9, s[1] / 5) + (0.2 if s == dom else 0)
            self._polyline(prims, np.linspace(st.pos[s[0]], st.pos[s[1]], 10), 0.012,
                           P["pale"] if s == dom else P["fg"], a)

        # Currents: tubes plus particles.
        for s, pts in st.currents.items():
            c = model.current(s)
            a = 0.5 + 0.25 * wave(t, c)
            self._polyline(prims, pts, 0.03, P["pale"] if s == dom else P["fg"], a * 0.55)
        offs, jit, size = self.tc_parts
        q = self.st.tc_loop.at(travel(t, 3) + offs)
        self._dots(prims, q + jit, 0.009, P["pale"], 0.9 * size)
        for s, (o, j) in self.spindle_parts.items():
            u = (travel(t, 5) + o) % 1.0
            path = Path3(st.currents[s])
            self._dots(prims, path.at(u) + j, 0.008, P["pale"], np.minimum(1, np.minimum(u, 1 - u) * 8))

        # Gates: thin arcs with marching beads and a cumulation tag.
        for n, path in st.gates.items():
            f = wave(t, 1, n / 10 + 0.5) ** 24
            self._polyline(prims, path.pts, 0.005 + 0.006 * f, P["pale"] if f > 0.3 else P["fg"], 0.35 + 0.6 * f)
            beads = (travel(t, 6) + np.arange(4) / 4) % 1.0
            self._dots(prims, path.at(beads), 0.007, P["fg"], 0.6 + 0.4 * f)
            mx = path.at(0.5)
            _, _, z = self.proj(mx)
            prims.append((float(z[0]) - 0.01, "tag", mx, str(n * (n + 1) // 2), 0.6 + 0.4 * f))

        # Demon crossing for this phase.
        for k, (d, path) in enumerate(zip(self.schedule.crossings, self.demon_paths)):
            env = anim.window(t, k)
            if env <= 0:
                continue
            u = anim.local(t, k)
            prog = _smooth(min(1.0, max(0.0, (u - 0.1) / 0.6)))
            if prog > 0.01:
                m = max(2, int(prog * len(path.pts)))
                self._polyline(prims, path.pts[:m], 0.012 if d.syzygetic else 0.008, P["pale"], env)
            top = path.at(0.5)
            _, _, z = self.proj(top)
            prims.append((float(z[0]) - 0.5, "demon", top, d, env * min(1.0, u / 0.35)))

        # Zones as spheres.
        k = int(t * anim.PHASES) % anim.PHASES
        crossing = self.schedule.crossings[k]
        for zone, p in st.pos.items():
            _, _, z = self.proj(p)
            a, b = model.syzygy(zone)
            lum = 0.55 + 0.2 * wave(t, 9, a / 10 + (0.5 if zone == b else 0)) \
                + 0.25 * (anim.window(t, k) if zone in crossing.pair else 0) + (0.1 if zone in dom else 0)
            prims.append((float(z[0]), "sphere", p, zone, lum))

    def _draw(self, ctx, prim, t, idx):
        P = self.pal
        z, kind = prim[0], prim[1]
        if kind == "seg":
            _, _, pts, w, rgb, a = prim
            ctx.set_source_rgba(*rgb, min(1.0, a))
            ctx.set_line_width(w)
            ctx.new_path()
            ctx.move_to(*pts[0])
            for q in pts[1:]:
                ctx.line_to(*q)
            ctx.stroke()
        elif kind == "dot":
            _, _, (x, y), r, rgb, a = prim
            ctx.set_source_rgba(*rgb, min(1.0, a))
            ctx.new_sub_path()
            ctx.arc(x, y, r, 0, 2 * math.pi)
            ctx.fill()
        elif kind == "sphere":
            _, _, p, zone, lum = prim
            sx, sy, zz = self.proj(p)
            x, y, r = float(sx[0]), float(sy[0]), SPHERE * self.F / float(zz[0])
            fog = float(self.fog(zz[0]))
            g = cairo.RadialGradient(x - r * 0.35, y - r * 0.4, r * 0.05, x, y, r)
            g.add_color_stop_rgb(0, *(min(1.0, c * lum * 1.35 * fog) for c in P["pale"]))
            g.add_color_stop_rgb(0.55, *(c * lum * 0.8 * fog for c in P["fg"]))
            g.add_color_stop_rgb(1, *(c * lum * 0.25 * fog for c in P["fg"]))
            ctx.set_source(g)
            ctx.new_sub_path()
            ctx.arc(x, y, r, 0, 2 * math.pi)
            ctx.fill()
            self._text(ctx, str(zone), x, y, r * 1.05, P["ink"], 0.9, bold=True, anchor="centre")
        elif kind == "tag":
            _, _, p, label, a = prim
            sx, sy, zz = self.proj(p)
            self._text(ctx, label, float(sx[0]), float(sy[0]), 0.016 * 5 / float(zz[0]), P["fg"],
                       a * float(self.fog(zz[0])), bold=True, anchor="centre")
        elif kind == "demon":
            _, _, p, d, a = prim
            sx, sy, _ = self.proj(p)
            x, y = float(sx[0]), float(sy[0])
            if d.syzygetic:
                self._text(ctx, d.name, x, y - 0.03, 0.03, P["pale"], a, bold=True, anchor="middle")
                self._text(ctx, f"MESH-{d.mesh:02d} :: SYZYGETIC", x, y - 0.008, 0.011, P["fg"], a * 0.8,
                           anchor="middle")
            else:
                self._text(ctx, f"MESH-{d.mesh:02d}  {d.pair[0]}::{d.pair[1]}", x, y - 0.015, 0.014, P["pale"],
                           a, anchor="middle")

    def _text(self, ctx, s, x, y, size, rgb, a, bold=False, anchor="left"):
        ctx.select_font_face(FONT, cairo.FONT_SLANT_NORMAL,
                             cairo.FONT_WEIGHT_BOLD if bold else cairo.FONT_WEIGHT_NORMAL)
        ctx.set_font_size(size)
        ext = ctx.text_extents(s)
        if anchor in ("middle", "centre"):
            x -= ext.x_advance / 2
        if anchor == "centre":
            y -= ext.y_bearing + ext.height / 2
        ctx.set_source_rgba(*rgb, max(0.0, min(1.0, a)))
        ctx.move_to(x, y)
        ctx.show_text(s)
        ctx.new_path()

    def _hud(self, ctx, t):
        P = self.pal
        k = int(t * anim.PHASES) % anim.PHASES
        self._text(ctx, "DECIMAL LABYRINTH", 0.04, 0.06, 0.022, P["fg"], 0.85, bold=True)
        self._text(ctx, "MIRROR PLANE y = 9/2   /   SYZYGIES REFLECT THROUGH IT", 0.04, 0.082, 0.010, P["dim"], 1)
        self._text(ctx, f"PHASE {k + 1}/9   CROSSING {self.schedule.crossings[k].label}", 0.04, 0.098, 0.010,
                   P["dim"], 1)
