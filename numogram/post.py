"""Finishes applied to a rendered frame.

crt:    bloom, chromatic offset, scanlines, grain, vignette (grain loops with the frame index).
dither: no translucency at all. Each pixel is black or full-strength colour; brightness becomes
        the density of lit pixels. Each pixel's noise threshold re-rolls at its own period, a
        divisor of the loop length, so the static reorders gradually and still loops exactly.
"""

import numpy as np


def _box(a: np.ndarray, r: int, axis: int) -> np.ndarray:
    pad = [(0, 0)] * a.ndim
    pad[axis] = (r + 1, r)
    c = np.cumsum(np.pad(a, pad, mode="edge"), axis=axis)
    hi = np.take(c, range(2 * r + 1, c.shape[axis]), axis=axis)
    lo = np.take(c, range(0, c.shape[axis] - 2 * r - 1), axis=axis)
    return (hi - lo) / (2 * r + 1)


def blur(a: np.ndarray, r: int, passes: int = 2) -> np.ndarray:
    for _ in range(passes):
        a = _box(_box(a, r, 0), r, 1)
    return a


def _hash32(*xs: np.ndarray) -> np.ndarray:
    h = np.full(np.broadcast(*xs).shape, 2166136261, np.uint32)
    for x in xs:
        h = (h ^ np.asarray(x, np.uint32)) * np.uint32(16777619)
    h ^= h >> np.uint32(15)
    h *= np.uint32(2246822519)
    h ^= h >> np.uint32(13)
    h *= np.uint32(3266489917)
    h ^= h >> np.uint32(16)
    return h


class Post:
    def __init__(self, width: int, height: int, seed: int, n_frames: int, grain: float = 0.009,
                 crt: bool = True, tint=(0.35, 0.7, 1.0), finish: str = "crt", bloom: float = 1.0):
        self.w, self.h, self.seed, self.n, self.grain = width, height, seed, n_frames, grain
        self.crt, self.tint = crt and finish == "crt", np.array(tint, np.float32)
        self.finish, self.bloom = finish, bloom
        if finish == "dither":
            self._init_dither()
        yy, xx = np.mgrid[0:height, 0:width].astype(np.float32)
        r2 = ((xx / width - 0.5) * 1.6) ** 2 + ((yy / height - 0.5) * 1.6) ** 2
        self.vignette = (1 - 0.42 * r2).clip(0, 1)[..., None]
        period = max(2, height // 360)
        self.scan = np.where((np.arange(height) // (period // 2 or 1)) % 2, 0.82, 1.0).astype(np.float32)[:, None, None]
        self.shift = max(1, width // 1280)
        self.k = 4 if height >= 360 else 2

    floor = 0.06  # background + its bloom must stay black

    def _init_dither(self):
        self.block = max(1, self.h // 720)  # "points of pixels": 2x2 at 1440p
        hb, wb = -(-self.h // self.block), -(-self.w // self.block)
        divs = [p for p in range(4, 37) if self.n % p == 0] or [self.n]
        rng = np.random.default_rng(self.seed + 7919)
        self.period = rng.choice(np.array(divs), size=(hb, wb)).astype(np.int64)
        self.offset = rng.integers(0, 1 << 20, size=(hb, wb))
        self.cell = np.arange(hb * wb, dtype=np.uint32).reshape(hb, wb)

    def threshold(self, idx: int) -> np.ndarray:
        epoch = ((idx % self.n + self.offset) // self.period) % (self.n // self.period)
        t = _hash32(self.cell, epoch.astype(np.uint32), np.uint32(self.seed)).astype(np.float32) / 2**32
        b = self.block
        return np.repeat(np.repeat(t, b, 0), b, 1)[: self.h, : self.w]

    def _glow(self, img):
        h, w, k = self.h, self.w, self.k
        hk, wk = h // k, w // k
        small = img[: hk * k, : wk * k].reshape(hk, k, wk, k, 3).mean(axis=(1, 3))
        glow = blur(small, max(2, wk // 160)) * 0.9 + blur(small, max(4, wk // 40)) * 0.6
        glow = np.repeat(np.repeat(glow, k, 0), k, 1)
        return np.pad(glow, ((0, h - hk * k), (0, w - wk * k), (0, 0)), mode="edge")

    def _dither(self, img, idx, gain):
        out = img + self._glow(img) * self.bloom if self.bloom else img
        lum = out.max(axis=2)
        hue = out / np.maximum(lum, 1e-6)[..., None]
        hue /= np.maximum(hue.max(axis=2, keepdims=True), 1e-6)  # full-strength colour
        density = ((lum * gain - self.floor) / (1 - self.floor)).clip(0, 1)
        lit = density > self.threshold(idx)
        return (np.where(lit[..., None], hue, 0.0) * 255 + 0.5).astype(np.uint8)

    def _pack(self, img, gain):
        """For the particle swarm: full-strength colour (BGR) + priority in the 4th byte."""
        out = img + self._glow(img) * self.bloom if self.bloom else img
        lum = out.max(axis=2)
        hue = out / np.maximum(lum, 1e-6)[..., None]
        hue /= np.maximum(hue.max(axis=2, keepdims=True), 1e-6)
        prio = ((lum * gain - self.floor) / (1 - self.floor)).clip(0, 1)
        return (np.concatenate([hue, prio[..., None]], axis=2) * 255 + 0.5).astype(np.uint8)

    def __call__(self, img: np.ndarray, idx: int, gain: float = 1.0) -> np.ndarray:
        """img: float32 HxWx3 (BGR) in 0..1 -> uint8 BGR (or BGRP for the swarm)."""
        if self.finish == "swarm":
            return self._pack(img, gain)
        if self.finish == "dither":
            return self._dither(img, idx, gain)
        h, w = self.h, self.w
        out = img + self._glow(img) * self.bloom

        if self.crt:
            s = self.shift
            out[:, s:, 2] = out[:, :-s, 2]   # red drifts right
            out[:, :-s, 0] = out[:, s:, 0]   # blue drifts left

        rng = np.random.default_rng((self.seed, (idx % self.n) // 3))  # grain held 3 frames: codec-friendly
        g = rng.standard_normal((h // 2 + 1, w // 2 + 1), dtype=np.float32)
        g = np.repeat(np.repeat(g, 2, 0), 2, 1)[:h, :w, None]
        scan = self.scan if self.crt else 1.0
        out = out * scan * self.vignette * gain + (self.grain * g + 0.014) * self.tint
        return (out.clip(0, 1) * 255).astype(np.uint8)
