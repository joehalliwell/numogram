"""python -m numogram {render,still} ..."""

import argparse
import os
import subprocess
import sys
import time
from multiprocessing import Pool

import numpy as np

from .anim import LOOP_SECONDS
from .bloom import Bloom
from .droste import Droste
from .orbit import Orbit
from .render import Scene

_scene: Scene | None = None


def _make(scene, w, h, n, seed, palette, finish="crt"):
    if scene == "orbit":
        return Orbit(w, h, n, seed, palette=palette)
    if scene == "bloom":
        return Bloom(w, h, n, seed, finish=finish)
    if scene == "zoom":
        return Droste(w, h, n, seed, finish=finish)
    return Scene(w, h, n, seed)


def _init(*args):
    global _scene
    _scene = _make(*args)


def _frame(i):
    return _scene.frame(i).tobytes()


def render(a):
    n = a.fps * a.seconds
    os.makedirs(os.path.dirname(a.out) or ".", exist_ok=True)
    codec = {
        "h264": ["-c:v", "libx264", "-preset", "slow", "-crf", str(a.crf), "-pix_fmt", "yuv420p",
                 "-movflags", "+faststart"],
        "vp9": ["-c:v", "libvpx-vp9", "-crf", str(a.crf + 10), "-b:v", "0", "-row-mt", "1", "-pix_fmt", "yuv420p"],
    }[a.codec]
    ff = subprocess.Popen(
        ["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "bgr24",
         "-s", f"{a.width}x{a.height}", "-r", str(a.fps), "-i", "-", *codec, a.out],
        stdin=subprocess.PIPE,
    )
    t0 = time.time()
    with Pool(a.jobs, initializer=_init, initargs=(a.scene, a.width, a.height, n, a.seed, a.palette, a.finish)) as pool:
        for i, buf in enumerate(pool.imap(_frame, range(n), chunksize=2)):
            ff.stdin.write(buf)
            if i % a.fps == 0:
                print(f"\r{i}/{n} frames  {time.time() - t0:5.1f}s", end="", file=sys.stderr, flush=True)
    ff.stdin.close()
    if ff.wait():
        sys.exit("ffmpeg failed")
    print(f"\r{n}/{n} frames  {time.time() - t0:5.1f}s -> {a.out}", file=sys.stderr)


def still(a):
    n = a.fps * a.seconds
    s = _make(a.scene, a.width, a.height, n, a.seed, a.palette, a.finish)
    img = s.frame(round(a.t * n))
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "bgr24",
                    "-s", f"{a.width}x{a.height}", "-i", "-", "-frames:v", "1", a.out],
                   input=img.tobytes(), check=True)
    print(a.out)


def main():
    p = argparse.ArgumentParser(prog="numogram")
    sub = p.add_subparsers(required=True)
    for name, fn in (("render", render), ("still", still)):
        q = sub.add_parser(name)
        q.add_argument("--width", type=int, default=2560)
        q.add_argument("--height", type=int, default=1440)
        q.add_argument("--fps", type=int, default=30)
        q.add_argument("--seconds", type=int, default=LOOP_SECONDS)
        q.add_argument("--seed", type=int, default=0)
        q.add_argument("--out", required=True)
        q.add_argument("--scene", choices=["flat", "orbit", "zoom", "bloom"], default="flat")
        q.add_argument("--palette", choices=["amber", "bone"], default="amber", help="orbit scene only")
        q.add_argument("--finish", choices=["crt", "dither"], default="crt", help="zoom/bloom scenes")
        q.set_defaults(fn=fn)
    r = sub.choices["render"]
    r.add_argument("--codec", choices=["h264", "vp9"], default="h264")
    r.add_argument("--crf", type=int, default=20)
    r.add_argument("--jobs", type=int, default=max(1, (os.cpu_count() or 2) - 2))
    sub.choices["still"].add_argument("--t", type=float, default=0.0, help="loop phase 0..1")
    a = p.parse_args()
    a.fn(a)


if __name__ == "__main__":
    main()
