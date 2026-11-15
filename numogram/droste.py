"""Recursive zoom: every zone is a lens holding a fisheye projection of the whole.

The camera descends along the Time-Circuit current (7 -> 5 -> 1 -> 7). During a
descent the target lens's projection relaxes from fisheye to flat; when it ends it
*is* the canonical diagram, so each descent hands over to the next seamlessly.
What is drawn depends only on screen geometry (lens size), never on recursion
depth, so the frame at the end of a descent equals the frame at the start.
"""

import math

import cairo
import numpy as np

from . import anim, model
from .anim import osc, travel, wave
from .layout import Layout
from .post import Post
from .render import AMBER, BG, DIM, FONT, FRAGMENTS, INK, PALE, hnoise
from .tx import tx

ROUTE = model.current_cycle(7)  # [7, 5, 1]
HOLD = 0.3                      # fraction of each segment spent at rest


def _ramp(x, a, b):
    if x <= a:
        return 0.0
    if x >= b:
        return 1.0
    u = (x - a) / (b - a)
    return u * u * (3 - 2 * u)


def fish(v: np.ndarray, lam: float) -> np.ndarray:
    """Radial tanh fisheye: identity near 0, saturating at radius lam."""
    if math.isinf(lam):
        return v
    r = np.linalg.norm(v, axis=-1, keepdims=True)
    safe = np.where(r > 1e-12, r, 1.0)
    return np.where(r > 1e-12, v / safe * lam * np.tanh(r / lam), v)


class Xf:
    """A point map (N,2)->(N,2), composable, with a numerical local scale."""

    def __init__(self, f):
        self.f = f

    def __call__(self, pts):
        a = np.asarray(pts, float)
        return self.f(a.reshape(-1, 2)).reshape(a.shape)

    def then(self, other: "Xf") -> "Xf":
        return Xf(lambda p: other.f(self.f(p)))

    def pt(self, p):
        q = self.f(np.asarray(p, float).reshape(1, 2))[0]
        return float(q[0]), float(q[1])

    def angle(self, p, eps=1e-4):
        """Local rotation: where the x-axis points after mapping."""
        p = np.asarray(p, float)
        q = self.f(np.array([p, p + [eps, 0]]))
        d = q[1] - q[0]
        return math.atan2(d[1], d[0])

    def scale(self, p, eps=1e-4):
        p = np.asarray(p, float)
        q = self.f(np.array([p, p + [eps, 0], p + [0, eps]]))
        return float((np.linalg.norm(q[1] - q[0]) + np.linalg.norm(q[2] - q[0])) / (2 * eps))


class Zoom:
    def __init__(self, lay: Layout):
        self.lay = lay
        self.c = np.array(lay.centre)
        self.lens_r = lay.r * 0.92
        pts = [np.array(p) for p in lay.pos.values()]
        pts += [p for path in list(lay.currents.values()) + list(lay.gates.values()) for p in path.pts]
        self.R = max(float(np.linalg.norm(p - self.c)) for p in pts) + lay.r
        self.lam_rest = self.R / 2
        self.k = self.lens_r / self.lam_rest

    def mini(self, n) -> Xf:
        pos, c, k, lam = np.array(self.lay.pos[n]), self.c, self.k, self.lam_rest
        return Xf(lambda p: pos + k * fish(p - c, lam))

    def params(self, g, n):
        pos = np.array(self.lay.pos[n])
        if g >= 1.0:
            return self.c, 1.0, math.inf, math.inf
        size0 = self.k * self.lam_rest * math.tanh(self.R / self.lam_rest)
        size = size0 * (self.R / size0) ** g
        lam = self.lam_rest / (1.0 - g)
        s = size / (lam * math.tanh(self.R / lam))
        frac = (size - size0) / (self.R - size0)
        q = pos + (self.c - pos) * frac
        return q, s, lam, size / size0  # true camera zoom: outer grows with the copy

    def child(self, g, n) -> Xf:
        q, s, lam, _ = self.params(g, n)
        c = self.c
        return Xf(lambda p: q + s * fish(p - c, lam))

    def outer(self, g, n) -> Xf:
        q, _, _, z = self.params(g, n)
        pos = np.array(self.lay.pos[n])
        return Xf(lambda p: q + z * (p - pos))


def draw_text(ctx, s, x, y, size, rgb, a, bold=False, anchor="left", halo=False, opaque=False):
    """Shared by scenes and the swarm overlay. Coordinates in height-normalised units.
    opaque: graphical mode -- shown at full opacity or not at all."""
    if opaque:
        if a < 0.5:
            return
        a = 1.0
    ctx.select_font_face(FONT, cairo.FONT_SLANT_NORMAL,
                         cairo.FONT_WEIGHT_BOLD if bold else cairo.FONT_WEIGHT_NORMAL)
    ctx.set_font_size(size)
    ext = ctx.text_extents(s)
    if anchor in ("middle", "centre"):
        x -= ext.x_advance / 2
    elif anchor == "right":
        x -= ext.x_advance
    if anchor == "centre":
        y -= ext.y_bearing + ext.height / 2
    ctx.new_path()
    ctx.move_to(x, y)
    ctx.text_path(s)
    if halo:
        ctx.set_source_rgba(*((0, 0, 0) if opaque else BG), 1.0 if opaque else max(0.0, min(1.0, a * 0.85)))
        ctx.set_line_width(size * 0.18)
        ctx.stroke_preserve()
    ctx.set_source_rgba(*rgb, max(0.0, min(1.0, a)))
    ctx.fill()


class Droste:
    def __init__(self, width, height, n_frames, seed=0, noise=True, finish="crt"):
        self.w, self.h, self.n, self.seed, self.noise = width, height, n_frames, seed, noise
        self.aspect = width / height
        self.lay = Layout(self.aspect)
        self.zoom = Zoom(self.lay)
        self.pos, self.r = self.lay.pos, self.lay.r
        self.schedule = anim.Schedule.from_seed(seed)
        self.demon_paths = [self.lay.demon_path(d.pair, d.mesh) for d in self.schedule.crossings]
        self.post = Post(width, height, seed, n_frames, grain=0.009 if noise else 0.0, finish=finish,
                         bloom=1.0 if finish == "crt" else 0.7)
        rng = np.random.default_rng(seed)
        self.flow = {s: (max(3, round(4.0 / p.length)), rng.random(10 + 4 * model.current(s)),
                         rng.uniform(-0.8, 0.8, 10 + 4 * model.current(s)))
                     for s, p in self.lay.currents.items()}
        m = 140
        self.dust = (rng.uniform(0, self.aspect, m), rng.uniform(0, 1, m), rng.integers(1, 4, m),
                     rng.random(m), rng.uniform(0.04, 0.2, m))
        self.capsules = {s: self._capsule(s) for s in model.SYZYGIES}
        self._shapes, self._flow_t, self._flows = {}, None, {}   # geometry caches for _currents

    # -- geometry helpers ---------------------------------------------------------
    def _capsule(self, s):
        a, b = np.array(self.pos[s[0]]), np.array(self.pos[s[1]])
        d = (b - a) / np.linalg.norm(b - a)
        nrm = np.array([-d[1], d[0]])
        R = self.r * 1.22
        base = math.atan2(nrm[1], nrm[0])
        arc_a = [a + R * np.array([math.cos(base + th), math.sin(base + th)]) for th in np.linspace(0, math.pi, 40)]
        arc_b = [b + R * np.array([math.cos(base + math.pi + th), math.sin(base + math.pi + th)])
                 for th in np.linspace(0, math.pi, 40)]
        return np.array(arc_a + arc_b + [arc_a[0]])

    def _camera(self, t) -> Xf:
        cx, cy = self.lay.centre
        rot = 0.01 * osc(t, 1, 0.6)
        sc = 1.0 + 0.02 * osc(t, 1, 0.25)
        dx, dy = 0.012 * osc(t, 1, 0.1) + 0.004 * osc(t, 3), 0.008 * osc(t, 2, 0.3)
        cr, sr = math.cos(rot), math.sin(rot)
        m = np.array([[cr, -sr], [sr, cr]]) * sc
        return Xf(lambda p: (p - [cx, cy]) @ m.T + [cx + dx, cy + dy])

    # -- cairo helpers --------------------------------------------------------------
    @staticmethod
    def _rgba(ctx, rgb, a):
        ctx.set_source_rgba(*rgb, max(0.0, min(1.0, a)))

    @staticmethod
    def _poly(ctx, pts, close=False):
        ctx.new_path()
        ctx.move_to(*pts[0])
        for p in pts[1:]:
            ctx.line_to(*p)
        if close:
            ctx.close_path()

    capture = None  # when a list, text is recorded for a crisp overlay instead of drawn

    # Overlay labels live in the screen plane: one fixed size per kind, shown only once
    # the labelled element is big enough on screen (its would-be size passes a threshold).
    ROLE_SIZE = {"zone": 0.04, "gate": 0.017, "demon": 0.022, "mesh": 0.015}
    ROLE_MIN = {"zone": 0.02, "gate": 0.012, "demon": 0.015, "mesh": 0.007, "tiny": 1e9}

    def _text(self, ctx, s, x, y, size, rgb, a, bold=False, anchor="left", halo=False, role=None):
        if a <= 0.01 or size < 0.003:
            return
        if self.capture is not None:
            if role is not None:
                if size < self.ROLE_MIN[role]:
                    return
                size = self.ROLE_SIZE[role]
            self.capture.append((s, x, y, size, tuple(rgb), a, bold, anchor, halo))
            return
        draw_text(ctx, s, x, y, size, rgb, a, bold, anchor, halo)


    def _arrow(self, ctx, tip, tail, length, half_w):
        dx, dy = tip[0] - tail[0], tip[1] - tail[1]
        n = math.hypot(dx, dy) or 1.0
        dx, dy = dx / n, dy / n
        bx, by = tip[0] - dx * length, tip[1] - dy * length
        ctx.new_path()
        ctx.move_to(*tip)
        ctx.line_to(bx - dy * half_w, by + dx * half_w)
        ctx.line_to(bx + dy * half_w, by - dx * half_w)
        ctx.close_path()
        ctx.fill()

    # -- frame ----------------------------------------------------------------------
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

        cam = self._camera(t)
        self._dust(ctx, t, cam)
        seg = min(len(ROUTE) - 1, int(t * len(ROUTE)))
        u = t * len(ROUTE) - seg
        target = ROUTE[seg]
        g = _ramp(u, HOLD, 1.0)
        if g <= 0.0:
            self._whole(ctx, cam, t, idx, 1.0)
        else:
            outer_a = 1.0 - _ramp(g, 0.35, 0.8)
            if outer_a > 0:
                self._whole(ctx, self.zoom.outer(g, target).then(cam), t, idx, outer_a, suppress=target)
            self._whole(ctx, self.zoom.child(g, target).then(cam), t, idx, 1.0)
        self._hud(ctx, t, target, g)

        surf.flush()
        buf = np.ndarray((self.h, surf.get_stride() // 4, 4), np.uint8, surf.get_data())
        img = buf[:, : self.w, :3].astype(np.float32) / 255.0
        flicker = 1.0 + 0.02 * wave(t, 45) - 0.03 * (self.noise and hnoise(self.seed, idx, 3) > 0.97)
        return self.post(img, idx, flicker)

    def _dust(self, ctx, t, cam):
        xs, ys, cyc, off, al = self.dust
        for x, y, c, o, a in zip(xs, ys, cyc, off, al):
            px = x + 0.02 * math.sin(2 * math.pi * (c * t + o))
            py = y + 0.015 * math.cos(2 * math.pi * (c * t + o))
            self._rgba(ctx, AMBER, a * (0.5 + 0.5 * wave(t, int(c) + 2, o)))
            ctx.new_sub_path()
            ctx.arc(px, py, 0.0012, 0, 2 * math.pi)
            ctx.fill()

    # -- one copy of the whole under transform T -------------------------------------
    def _whole(self, ctx, T: Xf, t, idx, alpha, suppress=None):
        sigma = T.scale(self.lay.centre)
        if sigma * self.zoom.R < 0.004 or alpha <= 0.01:
            return
        detail = _ramp(sigma, 0.3, 0.65)
        self._bridges(ctx, T, t, alpha, sigma, detail)
        self._gates(ctx, T, t, alpha, sigma, detail)
        self._currents(ctx, T, t, alpha, sigma, detail)
        self._demon(ctx, T, t, alpha, sigma, detail)
        self._lenses(ctx, T, t, idx, alpha, sigma, suppress)

    def _bridges(self, ctx, T, t, alpha, sigma, detail):
        dom = self.schedule.dominant
        for s in model.SYZYGIES:
            col = PALE if s == dom else AMBER
            breathe = wave(t, 9, s[1] / 5)
            hull = T(self.capsules[s])
            # Glowing capsule binding the pair into one body.
            self._poly(ctx, hull, close=True)
            self._rgba(ctx, col, alpha * (0.10 + 0.08 * breathe))
            ctx.fill_preserve()
            ctx.set_line_width(max(0.0004, 0.004 * sigma))
            self._rgba(ctx, col, alpha * (0.55 + 0.35 * breathe + (0.1 if s == dom else 0)))
            ctx.stroke()
            # Counter-propagating ripple trains meeting between partners: x + y = 9.
            a, b = np.array(self.pos[s[0]]), np.array(self.pos[s[1]])
            d = b - a
            nrm = np.array([-d[1], d[0]]) / np.linalg.norm(d)
            ripple = _ramp(sigma, 0.15, 0.4)
            for k in range(9 if ripple > 0 else 0):
                for direction, phase in ((1, 0.0), (-1, 0.5)):
                    f = travel(t, 3, k / 9 + phase)
                    f = f if direction > 0 else 1 - f
                    p = a + d * f
                    w = self.r * 1.1 * math.sin(math.pi * f)
                    seg = T(np.array([p - nrm * w, p + nrm * w]))
                    ctx.set_line_width(max(0.0003, 0.0022 * sigma))
                    self._rgba(ctx, PALE, alpha * ripple * 0.55 * math.sin(math.pi * f))
                    self._poly(ctx, seg)
                    ctx.stroke()
            # (no "x+y=9" label: the pairing is shown, not explained)

    def _gates(self, ctx, T, t, alpha, sigma, detail):
        for n, path in self.lay.gates.items():
            f = wave(t, 1, n / 10 + 0.5) ** 24
            col = PALE if f > 0.3 else AMBER
            pts = T(path.pts)
            dash = 0.006 * sigma
            ctx.set_dash([dash, dash], -travel(t, 30) * 2 * dash)
            ctx.set_line_width(max(0.0003, (0.002 + 0.002 * f) * sigma))
            self._rgba(ctx, col, alpha * (0.4 + 0.55 * f))
            self._poly(ctx, pts)
            ctx.stroke()
            ctx.set_dash([])
            self._arrow(ctx, pts[-1], pts[-4], self.r * 0.35 * sigma, self.r * 0.2 * sigma)
            if detail > 0:
                bx, by = T.pt(path.at(0.5))
                br = self.r * 0.42 * sigma
                ctx.new_sub_path()
                ctx.arc(bx, by, br, 0, 2 * math.pi)
                self._rgba(ctx, (0.08, 0.045, 0.015), alpha * detail)
                ctx.fill_preserve()
                ctx.set_line_width(0.0018 * sigma)
                self._rgba(ctx, col, alpha * detail * (0.55 + 0.45 * f))
                ctx.stroke()
                self._text(ctx, str(n * (n + 1) // 2), bx, by, br * 0.95, col, alpha * detail, bold=True,
                           anchor="centre", role="gate")

    def _current_shape(self, s):
        """A current's band polygon and arrow points in diagram coordinates. They don't depend on
        the transform or the phase, so they are built once rather than for every copy drawn."""
        if s not in self._shapes:
            path, r = self.lay.currents[s], self.r
            head = min(0.45, r * 0.6 / path.length)
            ss = np.linspace(0, 1 - head, 50)
            pts = np.array([path.at(x) for x in ss])
            tans = np.array([path.tangent(x) for x in ss])
            nrm = np.stack([-tans[:, 1], tans[:, 0]], 1)
            wid = (r * (0.5 - 0.2 * ss))[:, None] / 2
            band = np.vstack([pts + nrm * wid, (pts - nrm * wid)[::-1]])
            self._shapes[s] = (head, band, path.at(0), path.at(1), path.at(1 - head))
        return self._shapes[s]

    def _current_flow(self, s, t):
        """Flow particles riding a current at phase t, in diagram coordinates: the same for every
        copy in a frame, so computed once per (current, phase)."""
        key = (s, t)
        if self._flow_t != t:
            self._flow_t, self._flows = t, {}
        if key not in self._flows:
            path, r = self.lay.currents[s], self.r
            head = self._current_shape(s)[0]
            cycles, offs, lats = self.flow[s]
            ps = travel(t, cycles) + offs
            ps = (ps % 1.0) * (1 - head)
            base = np.array([path.at(p) for p in ps])
            tn = np.array([path.tangent(p) for p in ps])
            w = (r * (0.5 - 0.2 * ps) / 2)[:, None]
            self._flows[key] = (ps, base + np.stack([-tn[:, 1], tn[:, 0]], 1) * lats[:, None] * w)
        return self._flows[key]

    def _currents(self, ctx, T, t, alpha, sigma, detail):
        dom = self.schedule.dominant
        r = self.r
        for s, path in self.lay.currents.items():
            col = PALE if s == dom else AMBER
            c = model.current(s)
            a = alpha * (0.6 + 0.25 * wave(t, c) + (0.15 if s == dom else 0))
            head, band, at0, at1, at_head = self._current_shape(s)
            poly = T(band)
            start, tip = T.pt(at0), T.pt(at1)
            grad = cairo.LinearGradient(*start, *tip)
            grad.add_color_stop_rgba(0, *col, a * 0.03)
            grad.add_color_stop_rgba(0.7, *col, a * 0.45)
            grad.add_color_stop_rgba(1, *col, a * 0.8)
            ctx.set_source(grad)
            self._poly(ctx, poly, close=True)
            ctx.fill()
            self._rgba(ctx, col, a * 0.9)
            self._arrow(ctx, tip, T.pt(at_head), r * 0.6 * sigma, r * 0.42 * sigma)
            if detail > 0:
                ps, flow_pts = self._current_flow(s, t)
                q = T(flow_pts)
                for (x, y), p in zip(q, ps):
                    fade = min(1.0, p * 6, (1 - head - p) * 10)
                    self._rgba(ctx, PALE, alpha * detail * fade * 0.8)
                    ctx.new_sub_path()
                    ctx.arc(x, y, 0.0018 * sigma, 0, 2 * math.pi)
                    ctx.fill()

    def _demon(self, ctx, T, t, alpha, sigma, detail):
        for k, (d, path) in enumerate(zip(self.schedule.crossings, self.demon_paths)):
            env = anim.window(t, k)
            if env <= 0:
                continue
            u = anim.local(t, k)
            prog = min(1.0, max(0.0, (u - 0.1) / 0.6))
            prog = prog * prog * (3 - 2 * prog)
            if prog > 0.01:
                ctx.set_line_width(max(0.0003, (0.0035 if d.syzygetic else 0.0024) * sigma))
                self._rgba(ctx, PALE, alpha * env * 0.9)
                self._poly(ctx, T(path.upto(prog)))
                ctx.stroke()
            if detail > 0:
                typed = min(1.0, u / 0.35)
                mx, my = T.pt(path.at(0.5))
                if d.syzygetic:
                    # Beside the pair, on the side away from the diagram centre, so it never sits on a numeral.
                    (ax, ay), (bx, by) = T.pt(self.pos[d.pair[0]]), T.pt(self.pos[d.pair[1]])
                    px, py = -(by - ay), bx - ax
                    pn = math.hypot(px, py) or 1.0
                    px, py = px / pn, py / pn
                    cx, cy = T.pt(self.lay.centre)
                    if px * (mx - cx) + py * (my - cy) < 0:
                        px, py = -px, -py
                    off = self.zoom.lens_r * T.scale(self.pos[d.pair[0]]) * 2.2
                    name = d.name.lower()[: math.ceil(len(d.name) * typed)]
                    self._text(ctx, name, mx + px * off, my + py * off, 0.034 * sigma, PALE,
                               alpha * env * detail, bold=True, anchor="centre", halo=True, role="demon")
                else:
                    lab = f"MESH-{d.mesh:02d}  {d.pair[0]}::{d.pair[1]}"
                    self._text(ctx, lab[: math.ceil(len(lab) * typed)], mx, my - 0.012 * sigma, 0.015 * sigma,
                               PALE, alpha * env * detail, anchor="middle", halo=True, role="mesh")

    def _lenses(self, ctx, T, t, idx, alpha, sigma, suppress):
        dom = self.schedule.dominant
        k = int(t * anim.PHASES) % anim.PHASES
        crossing = self.schedule.crossings[k]
        for z, p in self.pos.items():
            a_, b_ = model.syzygy(z)
            x, y = T.pt(p)
            rs = self.zoom.lens_r * T.scale(p)
            if rs < 0.0015:
                continue
            if self.capture is not None and sigma > 0.3 and alpha > 0.3:
                self.capture.append(("@zone", z, x, y, rs, alpha))  # for the analysis overlay
            breathe = wave(t, 9, a_ / 10 + (0.5 if z == b_ else 0.0))
            touched = anim.window(t, k) if z in crossing.pair else 0.0
            lum = 0.55 + 0.25 * breathe + 0.3 * touched + (0.15 if z in dom else 0)
            # Lens: dark glass holding the whole.
            ctx.new_sub_path()
            ctx.arc(x, y, rs, 0, 2 * math.pi)
            g = cairo.RadialGradient(x, y, rs * 0.2, x, y, rs)
            g.add_color_stop_rgba(0, 0.06, 0.035, 0.012, alpha)
            g.add_color_stop_rgba(1, 0.16, 0.09, 0.03, alpha)
            ctx.set_source(g)
            ctx.fill()
            if z != suppress and rs > 0.006:
                self._whole(ctx, self.zoom.mini(z).then(T), t, idx, alpha * _ramp(rs, 0.006, 0.02))
            # Dial: rim, rotating tick ring, partner pointer, numeral.
            ctx.set_line_width(max(0.0004, 0.003 * rs / 0.06))
            self._rgba(ctx, PALE if z in dom else AMBER, alpha * min(1.0, lum))
            ctx.new_sub_path()
            ctx.arc(x, y, rs, 0, 2 * math.pi)
            ctx.stroke()
            if rs > 0.012:
                spin = T.angle(p) + 2 * math.pi * (0.04 * osc(t, 1, z / 10) + 0.01 * osc(t, 9, z / 7))
                for j in range(10):
                    ang = spin + j * 2 * math.pi / 10 - math.pi / 2
                    inner = rs * (0.80 if j == z else 0.88)
                    ctx.set_line_width(max(0.0003, (0.003 if j == z else 0.0015) * rs / 0.06))
                    self._rgba(ctx, PALE if j == z else AMBER, alpha * (0.9 if j == z else 0.5) * _ramp(rs, 0.012, 0.03))
                    ctx.new_path()
                    ctx.move_to(x + inner * math.cos(ang), y + inner * math.sin(ang))
                    ctx.line_to(x + rs * 0.97 * math.cos(ang), y + rs * 0.97 * math.sin(ang))
                    ctx.stroke()
            ux, uy = self.lay.towards_partner(z)
            px, py = T.pt((p[0] + ux * self.r, p[1] + uy * self.r))
            vx, vy = px - x, py - y
            vn = math.hypot(vx, vy) or 1
            tip = (x + vx / vn * rs * 1.0, y + vy / vn * rs * 1.0)
            self._rgba(ctx, PALE, alpha * min(1.0, lum))
            self._arrow(ctx, tip, (x, y), rs * 0.28, rs * 0.15)
            numeral_a = alpha * (1 - _ramp(rs, 0.1, 0.25)) * _ramp(rs, 0.004, 0.012)
            self._text(ctx, str(z), x, y, rs * 0.9, PALE, numeral_a * min(1.0, lum + 0.2), bold=True,
                       anchor="centre", halo=True, role="zone")

    def _hud(self, ctx, t, target, g):
        a = self.aspect
        k = int(t * anim.PHASES) % anim.PHASES
        self._text(ctx, "DECIMAL LABYRINTH", 0.04, 0.06, 0.022, AMBER, 0.85, bold=True)
        self._text(ctx, "EACH ZONE CONTAINS THE WHOLE", 0.04, 0.082, 0.010, DIM, 0.9)
        route = "  >  ".join(f"[{z}]" if z == target else str(z) for z in ROUTE + [ROUTE[0]])
        self._text(ctx, f"DESCENT  {route}   {int(g * 100):3d}%", 0.04, 0.098, 0.010, DIM, 0.9)
        self._text(ctx, f"PHASE {k + 1}/9   CROSSING {self.schedule.crossings[k].label}", 0.04, 0.114, 0.010,
                   DIM, 0.9)
        x0, y0, lh = a - 0.44, 0.06, 0.02
        for j, line in enumerate(FRAGMENTS):
            y = y0 + j * lh
            self._text(ctx, line, x0, y, 0.0105, AMBER, 0.55)
            ctx.select_font_face(FONT)
            ctx.set_font_size(0.0105)
            w = ctx.text_extents(line).x_advance
            cover = min(1.0, max(0.0, (wave(t, 2, hnoise(self.seed, j, 9)) - 0.25) * 2))
            if cover > 0:
                start = hnoise(self.seed, j, 11) * w * 0.4
                ctx.set_source_rgb(0.2, 0.11, 0.035)
                ctx.rectangle(x0 + start - 0.002, y - 0.011, (w - start) * cover + 0.004, 0.014)
                ctx.fill()
