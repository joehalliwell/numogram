"""Scene: frame index -> image. A pure function of (index mod loop length, seed)."""

import math

import cairo
import numpy as np

from . import anim, glyph, model
from .anim import osc, travel, wave
from .layout import Layout, Path
from .post import Post
from .tx import tx

FONT = "Cascadia Mono"
AMBER = (1.0, 0.64, 0.2)
PALE = (1.0, 0.88, 0.68)
DIM = (0.6, 0.34, 0.1)
RED = (0.92, 0.16, 0.08)
BG = (0.022, 0.014, 0.008)
INK = (0.03, 0.015, 0.005)  # numerals on lit discs

FRAGMENTS = [
    "SYZYGIES SUM TO NINE. ALL OF THEM.",
    "THE CURRENT ARRIVES BEFORE IT LEAVES",
    "GT-8 :: 36 :: 9  -- PLEX ACCESS CONFIRMED",
    "DO NOT COUNT THE ZEROES",
    "TIME-CIRCUIT CLOSED. PLEX NOT CLOSED.",
    "45 CROSSINGS LOGGED. 9 WITNESSED.",
]


def hnoise(*xs: int) -> float:
    h = 2166136261
    for x in xs:
        h = ((h ^ (x & 0xFFFFFFFF)) * 16777619) & 0xFFFFFFFF
    h ^= h >> 15
    h = (h * 2246822519) & 0xFFFFFFFF
    h ^= h >> 13
    return h / 2**32


def spike(t: float, offset: float, sharpness: int = 24) -> float:
    """A brief periodic flare once per loop."""
    return wave(t, 1, offset + 0.5) ** sharpness


def _mid(a, b):
    return ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)


class Scene:
    def __init__(self, width: int, height: int, n_frames: int, seed: int = 0, noise: bool = True):
        """noise=False drops grain and random glitches, leaving only the periodic motion."""
        self.w, self.h, self.n, self.seed, self.noise = width, height, n_frames, seed, noise
        self.aspect = width / height
        self.lay = Layout(self.aspect)
        self.pos, self.r = self.lay.pos, self.lay.r
        self.schedule = anim.Schedule.from_seed(seed)
        self.demon_paths = [self.lay.demon_path(d.pair, d.mesh) for d in self.schedule.crossings]
        self.post = Post(width, height, seed, n_frames, grain=0.009 if noise else 0.0)
        self.stamp_phase = int(hnoise(seed, 1) * anim.PHASES)

        rng = np.random.default_rng(seed)
        # Flow particles riding inside each current band: (offset, lateral, size).
        self.flow = {}
        for s, path in self.lay.currents.items():
            k = 14 + 6 * model.current(s)
            cycles = max(3, round(4.0 / path.length))
            self.flow[s] = (cycles, rng.random(k), rng.uniform(-0.8, 0.8, k), rng.uniform(0.5, 1.0, k))
        # Background drift: particles on closed elliptical orbits with integer speeds.
        m = 160
        self.orbits = dict(
            a=rng.uniform(0.25, 1.0, m), ecc=rng.uniform(0.3, 0.6, m), th0=rng.uniform(0, 2 * np.pi, m),
            cyc=rng.choice([-2, -1, 1, 1, 2], m), tw=rng.integers(3, 10, m), off=rng.random(m),
            size=rng.uniform(0.0008, 0.0024, m), alpha=rng.uniform(0.06, 0.25, m),
        )
        self.warp_c = _mid(self.pos[3], self.pos[6])
        self.plex_c = _mid(self.pos[9], self.pos[0])

    # -- drawing helpers ------------------------------------------------------------
    @staticmethod
    def _rgba(ctx, rgb, a):
        ctx.set_source_rgba(*rgb, max(0.0, min(1.0, a)))

    @staticmethod
    def _poly(ctx, pts):
        ctx.new_path()
        ctx.move_to(*pts[0])
        for p in pts[1:]:
            ctx.line_to(*p)

    @staticmethod
    def _dot(ctx, x, y, r):
        ctx.new_sub_path()
        ctx.arc(x, y, r, 0, 2 * math.pi)
        ctx.fill()

    def _text(self, ctx, s, x, y, size, rgb, a, bold=False, anchor="left"):
        ctx.select_font_face(FONT, cairo.FONT_SLANT_NORMAL,
                             cairo.FONT_WEIGHT_BOLD if bold else cairo.FONT_WEIGHT_NORMAL)
        ctx.set_font_size(size)
        ext = ctx.text_extents(s)
        if anchor in ("middle", "centre"):
            x -= ext.x_advance / 2
        elif anchor == "right":
            x -= ext.x_advance
        if anchor == "centre":  # optically centre vertically too
            y -= ext.y_bearing + ext.height / 2
        self._rgba(ctx, rgb, a)
        ctx.move_to(x, y)
        ctx.show_text(s)
        ctx.new_path()

    def _arrowhead(self, ctx, tip, direction, length, half_w):
        dx, dy = direction
        bx, by = tip[0] - dx * length, tip[1] - dy * length
        ctx.new_path()
        ctx.move_to(*tip)
        ctx.line_to(bx - dy * half_w, by + dx * half_w)
        ctx.line_to(bx + dy * half_w, by - dx * half_w)
        ctx.close_path()
        ctx.fill()

    # -- frame ----------------------------------------------------------------------
    def frame(self, i: int) -> np.ndarray:
        idx = i % self.n
        t = idx / self.n
        surf = cairo.ImageSurface(cairo.FORMAT_RGB24, self.w, self.h)
        ctx = cairo.Context(surf)
        ctx.set_source_rgb(*BG)
        ctx.paint()
        ctx.scale(self.h, self.h)
        ctx.set_line_cap(cairo.LINE_CAP_ROUND)
        ctx.set_line_join(cairo.LINE_JOIN_ROUND)

        ctx.save()
        self._camera(ctx, t)
        self._background(ctx, t)
        self._vortices(ctx, t)
        self._bridges(ctx, t)
        self._gates(ctx, t)
        self._currents(ctx, t)
        self._demon(ctx, t)
        self._zones(ctx, t, idx)
        self._demon_labels(ctx, t)
        ctx.restore()
        self._hud(ctx, t)

        surf.flush()
        buf = np.ndarray((self.h, surf.get_stride() // 4, 4), np.uint8, surf.get_data())
        img = buf[:, : self.w, :3].astype(np.float32) / 255.0
        flicker = 1.0 + 0.02 * wave(t, 45) - 0.03 * (self.noise and hnoise(self.seed, idx, 3) > 0.97)
        return self.post(img, idx, flicker)

    def _camera(self, ctx, t):
        cx, cy = self.lay.centre
        ctx.translate(cx + 0.014 * osc(t, 1, 0.1) + 0.005 * osc(t, 3), cy + 0.010 * osc(t, 2, 0.3))
        ctx.rotate(0.012 * osc(t, 1, 0.6))
        sc = 1.0 + 0.025 * osc(t, 1, 0.25)
        ctx.scale(sc, sc)
        ctx.translate(-cx, -cy)

    def _background(self, ctx, t):
        o = self.orbits
        cx, cy = self.lay.centre
        th = o["th0"] + 2 * np.pi * o["cyc"] * t
        xs = cx + o["a"] * np.cos(th)
        ys = cy + o["a"] * o["ecc"] * np.sin(th)
        tw = 0.5 + 0.5 * np.cos(2 * np.pi * (o["tw"] * t + o["off"]))
        for x, y, s, a, w in zip(xs, ys, o["size"], o["alpha"], tw):
            self._rgba(ctx, AMBER, a * (0.4 + 0.6 * w))
            self._dot(ctx, x, y, s)

    def _vortices(self, ctx, t):
        # Warp turns one way, Plex the other; three log-spiral arms each.
        for (cx, cy), direction, scale in ((self.warp_c, 1, 4.0), (self.plex_c, -1, 3.6)):
            rot = 2 * math.pi * travel(t, 2) * direction
            ctx.set_line_width(0.0011)
            for arm in range(3):
                a0 = rot + arm * 2 * math.pi / 3
                th = np.linspace(0, 3.2, 90)
                rr = self.r * 0.35 * np.exp(0.42 * th)
                rr = rr[rr < self.r * scale]
                th = th[: len(rr)]
                pts = np.stack([cx + rr * np.cos(a0 + direction * th), cy + rr * np.sin(a0 + direction * th)], 1)
                self._rgba(ctx, DIM, 0.4)
                self._poly(ctx, pts)
                ctx.stroke()

    def _bridges(self, ctx, t):
        dom = self.schedule.dominant
        for s in model.SYZYGIES:
            (x0, y0), (x1, y1) = self.pos[s[0]], self.pos[s[1]]
            breathe = wave(t, 9, s[1] / 5)
            base = 0.32 + 0.18 * breathe + (0.15 if s == dom else 0)
            g = cairo.LinearGradient(x0, y0, x1, y1)
            col = PALE if s == dom else AMBER
            g.add_color_stop_rgba(0.0, *col, base)
            g.add_color_stop_rgba(0.5, *col, base * 0.25)
            g.add_color_stop_rgba(1.0, *col, base)
            ctx.set_source(g)
            ctx.set_line_width(self.r * 1.25)
            ctx.set_line_cap(cairo.LINE_CAP_BUTT)
            ctx.new_path()
            ctx.move_to(x0, y0)
            ctx.line_to(x1, y1)
            ctx.stroke()
            ctx.set_line_cap(cairo.LINE_CAP_ROUND)

    def _gates(self, ctx, t):
        for n, path in self.lay.gates.items():
            f = spike(t, n / 10)
            col = PALE if f > 0.3 else AMBER
            # Marching dashes: offset loops exactly with integer cycles.
            dash, gap = 0.006, 0.006
            ctx.set_dash([dash, gap], -travel(t, 30) * (dash + gap))
            ctx.set_line_width(0.0022 + 0.002 * f)
            self._rgba(ctx, col, 0.4 + 0.55 * f)
            self._poly(ctx, path.pts)
            ctx.stroke()
            ctx.set_dash([])
            self._arrowhead(ctx, path.at(1.0), path.tangent(1.0), self.r * 0.35, self.r * 0.2)
            # Cumulation badge.
            bx, by = path.at(0.5)
            br = self.r * 0.42
            ctx.new_sub_path()
            ctx.arc(bx, by, br, 0, 2 * math.pi)
            self._rgba(ctx, (0.08, 0.045, 0.015), 1.0)
            ctx.fill_preserve()
            ctx.set_line_width(0.0018)
            self._rgba(ctx, col, 0.55 + 0.45 * f)
            ctx.stroke()
            self._text(ctx, str(n * (n + 1) // 2), bx, by, br * 0.95, col, 0.75 + 0.25 * f,
                       bold=True, anchor="centre")
            if f > 0.05:
                self._text(ctx, f"GT-{n} > {model.GATES[n]}", bx + br * 1.3, by - br * 0.6, 0.011, PALE, f)

    def _band(self, ctx, path: Path, rgb, alpha):
        """Tapered gradient band with an arrowhead, ending at the path's tip."""
        r = self.r
        head = min(0.45, r * 0.6 / path.length)
        ss = np.linspace(0, 1 - head, 60)
        widths = r * (0.5 - 0.2 * ss)
        pts = np.array([path.at(s) for s in ss])
        tans = np.array([path.tangent(s) for s in ss])
        nrm = np.stack([-tans[:, 1], tans[:, 0]], 1)
        left = pts + nrm * widths[:, None] / 2
        right = pts - nrm * widths[:, None] / 2
        start, tip = path.at(0), path.at(1)
        g = cairo.LinearGradient(*start, *tip)
        g.add_color_stop_rgba(0.0, *rgb, alpha * 0.03)
        g.add_color_stop_rgba(0.7, *rgb, alpha * 0.45)
        g.add_color_stop_rgba(1.0, *rgb, alpha * 0.8)
        ctx.set_source(g)
        self._poly(ctx, np.vstack([left, right[::-1]]))
        ctx.close_path()
        ctx.fill()
        self._rgba(ctx, rgb, alpha * 0.9)
        self._arrowhead(ctx, tip, path.tangent(1 - head / 2), r * 0.6, r * 0.42)

    def _currents(self, ctx, t):
        dom = self.schedule.dominant
        for s, path in self.lay.currents.items():
            is_dom = s == dom
            col = PALE if is_dom else AMBER
            c = model.current(s)
            surge = wave(t, c, 0.0)  # band swells c times per loop
            self._band(ctx, path, col, 0.6 + 0.25 * surge + (0.15 if is_dom else 0))

            head = min(0.45, self.r * 0.6 / path.length)
            cycles, offs, lats, sizes = self.flow[s]
            for off, lat, size in zip(offs, lats, sizes):
                p = travel(t, cycles, off) * (1 - head)
                x, y = path.at(p)
                tx_, ty_ = path.tangent(p)
                w = self.r * (0.5 - 0.2 * p) / 2
                fade = min(1.0, p * 6, (1 - head - p) * 10)
                self._rgba(ctx, PALE, fade * (0.5 + 0.4 * size))
                self._dot(ctx, x - ty_ * lat * w, y + tx_ * lat * w, 0.0018 * size)
            # Packets: c bright comets per loop, the current's own count.
            for k in range(c):
                p = travel(t, c, k / c) * (1 - head)
                for j in range(8):
                    q = p - j * 0.01
                    if q < 0:
                        continue
                    x, y = path.at(q)
                    self._rgba(ctx, PALE, (1 - j / 8) ** 2 * min(1.0, p * 8, (1 - head - p) * 8))
                    self._dot(ctx, x, y, 0.004 * (1 - j / 12))

    def _demon(self, ctx, t):
        for k, (d, path) in enumerate(zip(self.schedule.crossings, self.demon_paths)):
            env = anim.window(t, k)
            if env <= 0:
                continue
            u = anim.local(t, k)
            prog = min(1.0, max(0.0, (u - 0.1) / 0.6))
            prog = prog * prog * (3 - 2 * prog)
            col = PALE if d.syzygetic else AMBER
            if prog > 0:
                ctx.set_line_width(0.0035 if d.syzygetic else 0.0024)
                self._rgba(ctx, col, env * 0.9)
                self._poly(ctx, path.upto(prog))
                ctx.stroke()
                x, y = path.at(prog)
                self._rgba(ctx, PALE, env)
                self._dot(ctx, x, y, 0.006)

    def _demon_labels(self, ctx, t):
        """Drawn last so discs never hide them; pushed outward from the diagram centre."""
        cx, cy = self.lay.centre
        for k, (d, path) in enumerate(zip(self.schedule.crossings, self.demon_paths)):
            env = anim.window(t, k)
            if env <= 0:
                continue
            u = anim.local(t, k)
            typed = min(1.0, u / 0.35)
            mx, my = path.at(0.5)
            if d.syzygetic:
                dx, dy = mx - cx, my - cy
                n = math.hypot(dx, dy) or 1.0
                lx, ly = mx + dx / n * self.r * 3.0, my + dy / n * self.r * 3.0
                name = d.name[: math.ceil(len(d.name) * typed)]
                self._text(ctx, name, lx, ly, 0.034, PALE, env, bold=True, anchor="middle")
                sub = f"MESH-{d.mesh:02d} :: SYZYGETIC :: {d.pair[0]}::{d.pair[1]}"
                self._text(ctx, sub[: math.ceil(len(sub) * typed)], lx, ly + 0.022, 0.011,
                           AMBER, env * 0.85, anchor="middle")
            else:
                lab = f"MESH-{d.mesh:02d}  {d.pair[0]}::{d.pair[1]}"
                self._text(ctx, lab[: math.ceil(len(lab) * typed)], mx, my - 0.012, 0.015, PALE, env * 0.95,
                           anchor="middle")
                self._text(ctx, f"[{tx(d.mesh) if d.mesh else '0'}]"[: math.ceil(12 * typed)], mx, my + 0.008,
                           0.011, AMBER, env * 0.9, anchor="middle")

    def _zones(self, ctx, t, idx):
        dom = self.schedule.dominant
        k = int(t * anim.PHASES) % anim.PHASES
        crossing = self.schedule.crossings[k]
        r = self.r
        for z, (x, y) in self.pos.items():
            a, b = model.syzygy(z)
            in_dom = z in dom
            # Partners breathe in antiphase: what one gains the other gives up.
            breathe = wave(t, 9, a / 10 + (0.5 if z == b else 0.0))
            touched = anim.window(t, k) if z in crossing.pair else 0.0
            lum = 0.42 + 0.18 * breathe + 0.25 * touched + (0.12 if in_dom else 0)
            g = cairo.RadialGradient(x - r * 0.3, y - r * 0.3, r * 0.1, x, y, r)
            g.add_color_stop_rgb(0, *(c * min(1.0, lum * 1.25) for c in AMBER))
            g.add_color_stop_rgb(1, *(c * lum * 0.75 for c in AMBER))
            ctx.new_sub_path()
            ctx.arc(x, y, r, 0, 2 * math.pi)
            ctx.set_source(g)
            ctx.fill_preserve()
            ctx.set_line_width(0.0026 if in_dom else 0.0018)
            self._rgba(ctx, PALE, 0.5 + 0.4 * touched + (0.3 if in_dom else 0))
            ctx.stroke()
            if in_dom:
                ctx.set_line_width(0.001)
                ctx.new_sub_path()
                ctx.arc(x, y, r * 1.14, 0, 2 * math.pi)
                ctx.stroke()

            ux, uy = self.lay.towards_partner(z)
            # Partner-pointing triangle near the rim.
            self._rgba(ctx, INK, 0.9)
            self._arrowhead(ctx, (x + ux * r * 0.78, y + uy * r * 0.78), (ux, uy), r * 0.3, r * 0.16)
            # Numeral, displaced away from the partner; TX translation surfaces once per loop.
            nx, ny = x - ux * r * 0.18, y - uy * r * 0.18
            tx_on = anim.window(t, z, 10) > 0.6
            glitch = self.noise and hnoise(self.seed, idx, z) > 0.992
            if tx_on != glitch:
                self._rgba(ctx, INK, 0.95)
                glyph.draw_zone(ctx, z, nx, ny, r * 1.1, r * 0.62)
            else:
                self._text(ctx, str(z), nx, ny, r * 0.95, INK, 0.95, bold=True, anchor="centre")

    def _hud(self, ctx, t):
        a = self.aspect
        dom = self.schedule.dominant
        k = int(t * anim.PHASES) % anim.PHASES
        self._text(ctx, "DECIMAL LABYRINTH", 0.04, 0.06, 0.022, AMBER, 0.85, bold=True)
        self._text(ctx, "RECOVERED FRAGMENT  /  10 ZONES  5 SYZYGIES  45 DEMONS", 0.04, 0.082, 0.010, DIM, 0.85)
        self._text(ctx, f"DOMINANT SYZYGY {dom[0]}::{dom[1]}  /  SEED {self.seed:04d}", 0.04, 0.098, 0.010, DIM, 0.85)
        for p in range(anim.PHASES):
            self._rgba(ctx, PALE if p == k else DIM, 0.9 if p == k else 0.35)
            ctx.rectangle(0.04 + p * 0.016, 0.112, 0.01, 0.01)
            ctx.fill()
        secs = t * anim.LOOP_SECONDS
        self._text(ctx, f"PHASE {k + 1}/9  T+{secs:05.2f}", 0.04, 0.140, 0.010, DIM, 0.85)
        self._text(ctx, f"CROSSING {self.schedule.crossings[k].label}", 0.04, 0.156, 0.010, AMBER, 0.8)

        # Region captions along the bottom, under their regions.
        xs = {z: p[0] for z, p in self.pos.items()}
        for label, zones in (("WARP  /  CURRENT 3", (3, 6)),
                             ("TIME-CIRCUIT  /  CURRENTS 7 5 1", (1, 2, 4, 5, 7, 8)),
                             ("PLEX  /  CURRENT 9", (9, 0))):
            cx = sum(xs[z] for z in zones) / len(zones)
            self._text(ctx, label, cx, 0.962, 0.012, AMBER, 0.6, anchor="middle")

        # Redacted fragments, top right.
        x0, y0, lh = a - 0.44, 0.06, 0.02
        for j, line in enumerate(FRAGMENTS):
            y = y0 + j * lh
            self._text(ctx, line, x0, y, 0.0105, AMBER, 0.6)
            ctx.select_font_face(FONT)
            ctx.set_font_size(0.0105)
            w = ctx.text_extents(line).x_advance
            cover = wave(t, 2, hnoise(self.seed, j, 9))
            cover = min(1.0, max(0.0, (cover - 0.25) * 2))
            if cover > 0:
                start = hnoise(self.seed, j, 11) * w * 0.4
                ctx.set_source_rgb(0.2, 0.11, 0.035)
                ctx.rectangle(x0 + start - 0.002, y - 0.011, (w - start) * cover + 0.004, 0.014)
                ctx.fill()

        env = anim.window(t, self.stamp_phase)
        if env > 0:
            ctx.save()
            ctx.translate(a - 0.22, 0.86)
            ctx.rotate(-0.14)
            ctx.set_line_width(0.003)
            self._rgba(ctx, RED, env * 0.7)
            ctx.rectangle(-0.11, -0.03, 0.22, 0.05)
            ctx.stroke()
            self._text(ctx, "RECOVERED", 0, 0.008, 0.028, RED, env * 0.7, bold=True, anchor="middle")
            ctx.restore()
