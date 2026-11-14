"""Draw Tic Xenotation trees as nested ticks and brackets."""

import math

from .tx import tree, tx

TIC_W, GAP, PAD, SHRINK = 0.24, 0.08, 0.18, 0.74


def measure(items: list, h: float) -> float:
    w = 0.0
    for it in items:
        w += h * TIC_W if it == ":" else 2 * h * PAD + measure(it, h * SHRINK)
    return w + GAP * h * max(0, len(items) - 1)


def _draw(ctx, items, x, y, h):
    for i, it in enumerate(items):
        if it == ":":
            for dy in (-0.2, 0.2):
                ctx.new_sub_path()
                ctx.arc(x + h * TIC_W / 2, y + dy * h, 0.06 * h, 0, 2 * math.pi)
                ctx.fill()
            x += h * TIC_W
        else:
            inner = measure(it, h * SHRINK)
            ctx.set_line_width(0.065 * h)
            for x0, x1 in ((x + h * PAD, x), (x + 2 * h * PAD + inner - h * PAD, x + 2 * h * PAD + inner)):
                ctx.move_to(x0, y - h / 2)
                ctx.curve_to(x1, y - h / 4, x1, y + h / 4, x0, y + h / 2)
                ctx.stroke()
            _draw(ctx, it, x + h * PAD, y, h * SHRINK)
            x += 2 * h * PAD + inner
        if i < len(items) - 1:
            x += GAP * h


def draw_zone(ctx, zone: int, cx: float, cy: float, max_w: float, max_h: float):
    """Zone 1 is the empty product (a hollow point); zone 0 has no TX (a void slash)."""
    if zone == 1:
        ctx.set_line_width(max_h * 0.06)
        ctx.new_sub_path()
        ctx.arc(cx, cy, max_h * 0.14, 0, 2 * math.pi)
        ctx.stroke()
        return
    if zone == 0:
        r = max_h * 0.3
        ctx.set_line_width(max_h * 0.06)
        ctx.new_sub_path()
        ctx.arc(cx, cy, r, 0, 2 * math.pi)
        ctx.stroke()
        ctx.move_to(cx - r * 1.2, cy + r * 1.2)
        ctx.line_to(cx + r * 1.2, cy - r * 1.2)
        ctx.stroke()
        return
    items = tree(tx(zone))
    h = max_h
    w = measure(items, h)
    if w > max_w:
        h *= max_w / w
        w = max_w
    _draw(ctx, items, cx - w / 2, cy, h)
