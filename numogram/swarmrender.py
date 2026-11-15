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


def particle_speeds(spec, n: int, seed: int = 0) -> np.ndarray:
    """'0.2' -> every particle at 0.2; '0.1:0.4' -> per-particle, log-uniform in the range."""
    parts = [float(x) for x in str(spec).split(":")]
    if len(parts) == 1:
        return np.full(n, parts[0])
    lo, hi = parts
    rng = np.random.default_rng(seed + 31337)
    return np.exp(rng.uniform(np.log(lo), np.log(hi), n))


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


ORANGE = (1.0, 0.58, 0.14)  # the overlay's only colour (plus black knockouts)
LINE = READ = DIM_OR = ORANGE
T_LABEL, T_READ = 0.0135, 0.0125  # overlay text sizes (height-normalised)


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


def _box(ctx, h, x0, y0, x1, y1):
    """A 1px axis-aligned box on pixel centres."""
    x0, y0, x1, y1 = (_snap(v, h) for v in (x0, y0, x1, y1))
    ctx.set_line_width(1.0 / h)
    ctx.set_source_rgba(*LINE, 1.0)
    ctx.rectangle(x0, y0, x1 - x0, y1 - y0)
    ctx.stroke()


def _reticle(ctx, h, aspect, a, n, rho, fly, centre, g):
    """Plain detector box: label above, bare readings below. No movie-HUD furniture."""
    _, z, x, y, r, alpha = a
    if r > 0.25 or not (-r < x < aspect + r and -r < y < 1 + r) or g["dropped"] or alpha < 0.5:
        return
    x += g["dx"] * g["jit"] * r * 0.3
    y += g["dy"] * g["jit"] * r * 0.3
    b = r * 1.15 * (1 + g["ds"] * g["jit"] * 0.25)
    _box(ctx, h, x - b, y - b, x + b, y + b)
    draw_text(ctx, f"zone_{g['label']} {g['conf']:.2f}", x - b, y - b - 0.006, T_LABEL, ORANGE, 1, halo=True,
              opaque=True)
    draw_text(ctx, f"{n}  {rho:.2f}  {fly}", x - b, y + b + 0.02, T_READ, ORANGE, 1, halo=True, opaque=True)


def _telemetry(ctx, g):
    """Bare readings under terse device codes."""
    keys = ["CPY", "PTCL", "RSLV%", "FLT", "VEL"]
    vals = [f"{g['copies']:04d}", f"{g['n']}", f"{100 * g['vis'] / g['n']:4.1f}",
            f"{g['fly']}", f"{g['flux']:4.1f}"]
    x, y = 0.04, 0.83
    for i, v in enumerate(vals):
        draw_text(ctx, keys[i], x, y + i * 0.026, 0.015, ORANGE, 1, halo=True, opaque=True)
        draw_text(ctx, v, x + 0.2, y + i * 0.026, 0.015, ORANGE, 1, bold=True, anchor="right", halo=True,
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
                _box(ctx, h, x - r, y - r, x + r, y + r)
                draw_text(ctx, f"copy.Z{z} {conf:.2f}", x - r, y - r - 0.006, T_LABEL, ORANGE, 1, halo=True,
                          opaque=True)
        copies = next((op[1] for op in ops if op[0] == "@copies"), 0)
        _telemetry(ctx, dict(stats["global"], h=h, copies=copies))
    for op in ops:
        if op[0] not in ("@zone", "@sprout", "@copies"):
            s_, x, y, size, rgb, a, bold, anchor, halo = op
            draw_text(ctx, s_, x, y, size, ORANGE, a, bold, anchor, halo, opaque=True)
    surf.flush()
    buf = np.ndarray((h, surf.get_stride() // 4, 4), np.uint8, surf.get_data())[:, :w]
    alpha = buf[..., 3:4].astype(np.float32) / 255
    out = img.astype(np.float32) * (1 - alpha) + buf[..., :3].astype(np.float32)  # premultiplied
    return out.clip(0, 255).astype(np.uint8)


def frames(packed: Iterable[np.ndarray], n: int, gh: int, gw: int, block: int, particles: int,
           seed: int, warm: int, close: int, fps: int = 30, transport: str = "tracked-curved",
           n_loop: int | None = None, first: int | None = None,
           particle_speed="0.1:0.4", pictures=map) -> Iterator[np.ndarray]:
    """packed: one (gh, gw, 4) uint8 array per index of sequence(n, warm), in order.
    Returns an iterator over n output frames (gh*block, gw*block, 3) uint8 BGR.
    The swarm is stepped here, in order; drawing each frame is a pure function of a small job,
    so `pictures` (e.g. ordered_map over a process pool) can draw them elsewhere."""
    return pictures(picture, _jobs(packed, n, gh, gw, block, particles, seed, warm, close, fps, transport,
                                   n_loop, first, particle_speed))


def picture(job) -> np.ndarray:
    """Draw one frame from the swarm's state: particles, measurements, overlay."""
    gh, gw, block, pos_vis, colour, pos_fly, ops, stats = job
    anchors = [op for op in ops if op[0] == "@zone"]
    stats["zones"] = measure(anchors, pos_vis[:, ::-1] / gh, pos_fly[:, ::-1] / gh, gh)
    cells = np.rint(pos_vis).astype(np.int64)
    return draw_overlay(_image(gh, gw, block, cells, colour, pos_fly), ops, stats)


def ordered_map(pool, fn, items, ahead: int):
    """pool.imap with backpressure: at most `ahead` results pending, yielded in order."""
    from collections import deque
    pending = deque()
    for it in items:
        pending.append(pool.apply_async(fn, (it,)))
        if len(pending) >= ahead:
            yield pending.popleft().get()
    while pending:
        yield pending.popleft().get()


def _jobs(packed, n, gh, gw, block, particles, seed, warm, close, fps, transport, n_loop, first,
          particle_speed):
    speed = (gw / 1280) * (30 / fps)
    # Speed scales flight speed, ease and bursts; the minimum step keeps tracking tight.
    ps = particle_speeds(particle_speed, particles, seed)
    if transport == "sliced":
        ps = np.full(particles, float(np.exp(np.log(ps).mean())))  # sliced swarm: one shared speed
        ps_arg = float(ps[0])
    else:
        ps_arg = ps
    sw = TRANSPORTS[transport](gh, gw, particles, seed=seed, v_max=24 * speed * ps_arg, v_min=1.0 * speed,
                               ease=0.3 * ps_arg)
    sw.burst_scale = float(np.exp(np.log(ps).mean()))
    n_loop = n if n_loop is None else n_loop
    first = (n - warm) if first is None else first
    start = None
    matched = None
    for j, item in enumerate(packed):
        pk, ops = item if isinstance(item, tuple) else (item, [])
        k = j - warm                      # loop frame index (negative during warm-up)
        prio = pk[..., 3].astype(np.float32) / 255
        before = sw.pos.copy()
        kk = (first + j) % n_loop  # true position in the loop (stills simulate only a slice)
        if hasattr(sw, "maybe_lose"):
            sw.maybe_lose(kk, fps)
        sw.step(prio, t=kk / n_loop)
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
        moved = speed
        stats = dict(k=k, seed=seed)
        stats["global"] = dict(n=len(pos), vis=int(vis.sum()), fly=int(fly.sum()),
                               parked=int(len(pos) - vis.sum() - fly.sum()),
                               flux=float(moved[moved > 0].mean() * block) if (moved > 0).any() else 0.0)
        yield gh, gw, block, pos[vis], colour[vis], pos[fly], ops, stats


def render_loop(make_packed: Callable[[int], np.ndarray], n: int, gh: int, gw: int, block: int,
                particles: int | None = None, seed: int = 0, warm: int | None = None,
                close: int | None = None, fps: int = 30, mapper=map,
                transport: str = "tracked-curved", particle_speed="0.1:0.4",
                pictures=map) -> Iterator[np.ndarray]:
    warm = n // 6 if warm is None else warm
    close = max(4, fps // 2) if close is None else close
    particles = default_particles(gw, gh) if particles is None else particles
    packed = mapper(make_packed, sequence(n, warm))
    return frames(packed, n, gh, gw, block, particles, seed, warm, close, fps, transport,
                  particle_speed=particle_speed, pictures=pictures)
