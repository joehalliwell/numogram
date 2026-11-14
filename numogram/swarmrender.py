"""Stateful renderer for the particle swarm.

Scene frames (packed colour + priority, on a coarse grid) can be computed in parallel; the
swarm consumes them in order. To loop: warm up on the tail of the loop, record the state at
frame 0, and over the final `close` frames slide every particle onto its matched particle of
that start state, so the last frame leads into the first.
"""

from typing import Callable, Iterable, Iterator

import math

import cairo
import numpy as np

from .droste import draw_text
from .render import hnoise
from .particles import TRANSPORTS, close_index

FLY_GREY = np.array([105, 105, 105], np.uint8)  # in-flight particles: dim grey streams
BASE_PARTICLES = 150_000                      # at a 1280x720 grid


def default_particles(gw, gh):
    return int(BASE_PARTICLES * gw * gh / (1280 * 720))


def sequence(n: int, warm: int) -> list[int]:
    """Frame indices to feed the swarm: the warm-up tail, then the loop proper."""
    return [i % n for i in range(n - warm, n)] + list(range(n))


def _image(gh, gw, block, cells, colours, flying):
    grid = np.zeros((gh, gw, 3), np.uint8)
    if len(cells):
        grid[cells[:, 0].clip(0, gh - 1), cells[:, 1].clip(0, gw - 1)] = colours
    if len(flying):
        f = np.rint(flying).astype(np.int64)
        ok = (f[:, 0] >= 0) & (f[:, 0] < gh) & (f[:, 1] >= 0) & (f[:, 1] < gw)
        grid[f[ok, 0], f[ok, 1]] = FLY_GREY
    return np.repeat(np.repeat(grid, block, 0), block, 1)


LINE = (1.0, 0.55, 0.12)   # instrument hairlines (orange)
READ = (1.0, 0.74, 0.38)   # instrument readings (bright orange)
DIM_OR = (0.78, 0.40, 0.08)  # the overlay's third and last tone
_RECOLOUR = {(1.0, 0.88, 0.68): READ, (1.0, 0.64, 0.2): LINE, (0.6, 0.34, 0.1): DIM_OR}


def measure(anchors, vis_xy, fly_xy, gh):
    """Per zone anchor: (anchor, resolved particles in the lens, coverage, in flight within 2r).
    Positions are (x, y) in height-normalised units; gh is grid cells per unit."""
    out = []
    for a in anchors:
        _, _, x, y, r, _ = a
        n = int((np.hypot(vis_xy[:, 0] - x, vis_xy[:, 1] - y) <= r).sum()) if len(vis_xy) else 0
        f = int((np.hypot(fly_xy[:, 0] - x, fly_xy[:, 1] - y) <= 2 * r).sum()) if len(fly_xy) else 0
        out.append((a, n, n / (np.pi * (r * gh) ** 2), f))
    return out


def _snap(v, h):
    """Put a coordinate on a pixel centre so 1px hairlines stay one pixel wide."""
    return (np.floor(v * h) + 0.5) / h


def glitch(seed, z, k, n, fly):
    """YOLO-style instability, worse when the cloud around a zone is unsettled.
    Deterministic in (seed, zone, frame mod loop); held for 2 frames to be perceptible."""
    conf = n / (n + fly + 1)
    b = k // 2

    def h(i):
        return hnoise(seed, z, b, i)
    unsure = 1 - conf
    return dict(
        conf=max(0.05, min(0.99, conf + (h(0) - 0.5) * 0.1)),
        dropped=h(1) < unsure * 0.35,
        label=(9 - z) if h(2) < 0.02 + 0.1 * unsure else z,   # mistaken for its syzygetic twin
        dx=(h(3) - 0.5) * 2, dy=(h(4) - 0.5) * 2, ds=(h(5) - 0.5) * 2, jit=0.05 + 0.3 * unsure,
    )


def _tab(ctx, h, x, y, text, alpha):
    """A filled detector label tab, YOLO-style: orange plate, dark text."""
    ctx.select_font_face("Cascadia Mono", cairo.FONT_SLANT_NORMAL, cairo.FONT_WEIGHT_BOLD)
    ctx.set_font_size(0.0105)
    w = ctx.text_extents(text).x_advance + 0.008
    x0, y0 = _snap(x, h) - 0.5 / h, _snap(y - 0.017, h) - 0.5 / h
    ctx.rectangle(x0, y0, w, 0.017)
    ctx.set_source_rgba(*LINE, alpha)
    ctx.fill()
    draw_text(ctx, text, x0 + 0.004, y0 + 0.013, 0.0105, (0.0, 0.0, 0.0), 1, bold=True, opaque=True)


def _reticle(ctx, h, aspect, a, n, rho, fly, centre, g):
    _, z, x, y, r, alpha = a
    if r > 0.25 or not (-r < x < aspect + r and -r < y < 1 + r) or g["dropped"] or alpha < 0.5:
        return
    alpha = 1.0
    x += g["dx"] * g["jit"] * r * 0.3
    y += g["dy"] * g["jit"] * r * 0.3
    r *= 1 + g["ds"] * g["jit"] * 0.25
    ctx.set_line_width(1.0 / h)
    ctx.set_source_rgba(*LINE, 1.0)
    ctx.new_sub_path()
    ctx.arc(x, y, r * 1.18, 0, 2 * np.pi)
    ctx.stroke()
    S = lambda v: _snap(v, h)  # noqa: E731
    b, k = r * 1.45, r * 0.4  # corner brackets
    for sx in (-1, 1):
        for sy in (-1, 1):
            ctx.move_to(S(x + sx * b), S(y + sy * (b - k)))
            ctx.line_to(S(x + sx * b), S(y + sy * b))
            ctx.line_to(S(x + sx * (b - k)), S(y + sy * b))
    for c, s_ in ((1, 0), (0, 1), (-1, 0), (0, -1)):  # cardinal ticks
        ctx.move_to(S(x + c * r * 1.18), S(y + s_ * r * 1.18))
        ctx.line_to(S(x + c * r * 1.34), S(y + s_ * r * 1.34))
    ctx.stroke()  # before the tab: its fill() would otherwise fill the bracket paths
    ctx.set_source_rgba(*LINE, 1.0)
    _tab(ctx, h, x - b, y - b, f"zone_{g['label']} {g['conf']:.2f}", alpha)
    # Leader points outward from the diagram centre, but mostly up/down so rows don't collide.
    dx, dy = x - centre[0], y - centre[1]
    norm = float(np.hypot(dx, dy)) or 1.0
    ux, uy = dx / norm, dy / norm
    if abs(uy) < 0.3:
        uy = 1.0 if z % 2 else -1.0
    uy = math.copysign(max(abs(uy), 0.8), uy)
    ux = math.copysign(math.sqrt(1 - uy * uy), ux if ux else 1.0)
    side = 1 if ux >= 0 else -1
    ex, ey = x + ux * r * 1.18, y + uy * r * 1.18
    lx, ly = x + ux * r * 2.0, y + uy * r * 2.0
    ctx.set_source_rgba(*LINE, 1.0)
    ctx.move_to(ex, ey)
    ctx.line_to(S(lx), S(ly))
    ctx.line_to(S(lx + side * 0.085), S(ly))
    ctx.stroke()
    anchor = "left" if side > 0 else "right"
    tx = lx + side * 0.003
    draw_text(ctx, f"{n}", tx, ly - 0.006, 0.0105, READ, 1, bold=True, anchor=anchor, opaque=True)
    draw_text(ctx, f"{rho:4.2f}  {fly}", tx, ly + 0.015, 0.0092, LINE, 1, anchor=anchor, opaque=True)


def _telemetry(ctx, g):
    """Bare readings, keyed by Tic Xenotation row codes rather than words."""
    from .tx import tx
    vals = [f"{g['copies']:04d}", f"{g['n']}", f"{100 * g['vis'] / g['n']:4.1f}",
            f"{g['fly']}", f"{g['flux']:4.1f}"]
    x, y, h = 0.04, 0.86, g["h"]
    ctx.set_line_width(1.0 / h)
    ctx.set_source_rgba(*LINE, 1.0)
    ctx.move_to(_snap(x, h), _snap(y - 0.022, h))
    ctx.line_to(_snap(x + 0.16, h), _snap(y - 0.022, h))
    ctx.stroke()
    for i, v in enumerate(vals):
        draw_text(ctx, tx(i + 2), x, y + i * 0.019, 0.0105, DIM_OR, 1, halo=True, opaque=True)
        draw_text(ctx, v, x + 0.16, y + i * 0.019, 0.0105, READ, 1, bold=True, anchor="right", halo=True,
                  opaque=True)


def draw_overlay(img: np.ndarray, ops, stats=None) -> np.ndarray:
    """Composite the crisp layer (text, and the swarm analysis) over a BGR frame."""
    if not ops and not stats:
        return img
    h, w = img.shape[:2]
    surf = cairo.ImageSurface(cairo.FORMAT_ARGB32, w, h)
    ctx = cairo.Context(surf)
    ctx.scale(h, h)
    ctx.set_line_cap(cairo.LINE_CAP_SQUARE)
    ctx.set_antialias(cairo.ANTIALIAS_NONE)  # graphical: every pixel fully on or off
    fo = cairo.FontOptions()
    fo.set_hint_style(cairo.HINT_STYLE_FULL)
    fo.set_hint_metrics(cairo.HINT_METRICS_ON)
    fo.set_antialias(cairo.ANTIALIAS_NONE)
    ctx.set_font_options(fo)
    if stats:
        centre = stats.get("centre", (w / h / 2, 0.5))
        k, seed = stats.get("k", 0), stats.get("seed", 0)
        for a, n, rho, fly in stats["zones"]:
            _reticle(ctx, h, w / h, a, n, rho, fly, centre, glitch(seed, a[1], k, n, fly))
        for j, op in enumerate(o for o in ops if o[0] == "@sprout"):
            _, z, x, y, r, alpha = op
            if hnoise(seed, 77, j, k // 3) < 0.06 and r < 0.2 and alpha >= 0.5:  # spurious detections
                conf = 0.15 + 0.4 * hnoise(seed, 78, j, k // 3)
                ctx.set_line_width(1.0 / h)
                ctx.set_source_rgba(*LINE, 1.0)
                ctx.rectangle(_snap(x - r, h), _snap(y - r, h), 2 * r, 2 * r)
                ctx.stroke()
                _tab(ctx, h, x - r, y - r, f"copy.Z{z} {conf:.2f}", 1.0)
        copies = next((op[1] for op in ops if op[0] == "@copies"), 0)
        _telemetry(ctx, dict(stats["global"], h=h, copies=copies))
    for op in ops:
        if op[0] not in ("@zone", "@sprout", "@copies"):
            s_, x, y, size, rgb, a, bold, anchor, halo = op
            draw_text(ctx, s_, x, y, size, _RECOLOUR.get(tuple(rgb), LINE), a, bold, anchor, halo, opaque=True)
    surf.flush()
    buf = np.ndarray((h, surf.get_stride() // 4, 4), np.uint8, surf.get_data())[:, :w]
    alpha = buf[..., 3:4].astype(np.float32) / 255
    out = img.astype(np.float32) * (1 - alpha) + buf[..., :3].astype(np.float32)  # premultiplied
    return out.clip(0, 255).astype(np.uint8)


def frames(packed: Iterable[np.ndarray], n: int, gh: int, gw: int, block: int, particles: int,
           seed: int, warm: int, close: int, fps: int = 30, transport: str = "hilbert") -> Iterator[np.ndarray]:
    """packed: one (gh, gw, 4) uint8 array per index of sequence(n, warm), in order.
    Yields n output frames (gh*block, gw*block, 3) uint8 BGR."""
    speed = (gw / 1280) * (30 / fps)
    sw = TRANSPORTS[transport](gh, gw, particles, seed=seed, v_max=24 * speed, v_min=1.0 * speed)
    start = None
    matched = None
    for j, item in enumerate(packed):
        pk, ops = item if isinstance(item, tuple) else (item, [])
        k = j - warm                      # loop frame index (negative during warm-up)
        prio = pk[..., 3].astype(np.float32) / 255
        before = sw.pos.copy()
        sw.step(prio)
        speed = np.linalg.norm(sw.pos - before, axis=1)
        if k < 0:
            continue
        vis, fly = sw.visible(), sw.flying()
        # The swarm is monochrome: grey to white by the priority of the cell it resolves.
        level = (140 + 115 * pk[..., 3].reshape(-1).astype(np.float32) / 255).astype(np.uint8)
        colour = np.repeat(level[sw._cells(np.arange(sw.n))][:, None], 3, axis=1)
        if k == 0:
            start = dict(pos=sw.pos.copy(), vis=vis.copy(), fly=fly.copy(), colour=colour.copy())
        pos = sw.pos
        if k >= n - close:
            if matched is None:
                src = close_index(sw.pos, start["pos"])
                matched = start["pos"][src]
                # carry each matched start particle's look across the seam
                matched_look = (start["vis"][src], start["fly"][src], start["colour"][src])
            s = (k - (n - close) + 1) / (close + 1)
            pos = sw.pos + (matched - sw.pos) * s
            if s >= 0.5:
                vis, fly, colour = matched_look
        cells = np.rint(pos[vis]).astype(np.int64)
        moved = speed
        anchors = [op for op in ops if op[0] == "@zone"]
        stats = dict(
            zones=measure(anchors, pos[vis][:, ::-1] / gh, pos[fly][:, ::-1] / gh, gh), k=k, seed=seed)
        stats["global"] = dict(n=len(pos), vis=int(vis.sum()), fly=int(fly.sum()),
                               parked=int(len(pos) - vis.sum() - fly.sum()),
                               flux=float(moved[moved > 0].mean() * block) if (moved > 0).any() else 0.0)
        yield draw_overlay(_image(gh, gw, block, cells, colour[vis], pos[fly]), ops, stats)


def render_loop(make_packed: Callable[[int], np.ndarray], n: int, gh: int, gw: int, block: int,
                particles: int | None = None, seed: int = 0, warm: int | None = None,
                close: int | None = None, fps: int = 30, mapper=map,
                transport: str = "hilbert") -> Iterator[np.ndarray]:
    warm = n // 6 if warm is None else warm
    close = max(4, fps // 2) if close is None else close
    particles = default_particles(gw, gh) if particles is None else particles
    packed = mapper(make_packed, sequence(n, warm))
    return frames(packed, n, gh, gw, block, particles, seed, warm, close, fps, transport)
