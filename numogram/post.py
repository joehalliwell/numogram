"""Recovered-archive finish: bloom, chromatic offset, scanlines, grain, vignette.
Grain is seeded by (seed, frame index mod loop length), so it loops too."""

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


class Post:
    def __init__(self, width: int, height: int, seed: int, n_frames: int, grain: float = 0.009,
                 crt: bool = True, tint=(0.35, 0.7, 1.0)):
        self.w, self.h, self.seed, self.n, self.grain = width, height, seed, n_frames, grain
        self.crt, self.tint = crt, np.array(tint, np.float32)
        yy, xx = np.mgrid[0:height, 0:width].astype(np.float32)
        r2 = ((xx / width - 0.5) * 1.6) ** 2 + ((yy / height - 0.5) * 1.6) ** 2
        self.vignette = (1 - 0.42 * r2).clip(0, 1)[..., None]
        period = max(2, height // 360)
        self.scan = np.where((np.arange(height) // (period // 2 or 1)) % 2, 0.82, 1.0).astype(np.float32)[:, None, None]
        self.shift = max(1, width // 1280)
        self.k = 4 if height >= 360 else 2

    def __call__(self, img: np.ndarray, idx: int, gain: float = 1.0) -> np.ndarray:
        """img: float32 HxWx3 (BGR) in 0..1 -> uint8 BGR."""
        h, w, k = self.h, self.w, self.k
        hk, wk = h // k, w // k
        small = img[: hk * k, : wk * k].reshape(hk, k, wk, k, 3).mean(axis=(1, 3))
        glow = blur(small, max(2, wk // 160)) * 0.9 + blur(small, max(4, wk // 40)) * 0.6
        glow = np.repeat(np.repeat(glow, k, 0), k, 1)
        glow = np.pad(glow, ((0, h - hk * k), (0, w - wk * k), (0, 0)), mode="edge")
        out = img + glow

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
