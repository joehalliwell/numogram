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


def _packed(i):
    return _scene.frame(i)


def _swarm_grid(a):
    block = max(1, a.height // 720)
    return block, a.width // block, a.height // block


def _ffmpeg(a, codec):
    os.makedirs(os.path.dirname(a.out) or ".", exist_ok=True)
    return subprocess.Popen(
        ["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "bgr24",
         "-s", f"{a.width}x{a.height}", "-r", str(a.fps), "-i", "-", *codec, a.out],
        stdin=subprocess.PIPE,
    )


PICTURE_JOBS = 4  # processes drawing frames (image + overlay) while the main process steps the swarm


def render_swarm(a, codec):
    from .swarmrender import ordered_map, render_loop
    n = a.fps * a.seconds
    block, gw, gh = _swarm_grid(a)
    ff = _ffmpeg(a, codec)
    t0 = time.time()
    with Pool(a.jobs, initializer=_init, initargs=(a.scene, gw, gh, n, a.seed, a.palette, "swarm")) as pool, \
            Pool(PICTURE_JOBS) as draw:
        def pictures(f, jobs):
            return ordered_map(draw, f, jobs, ahead=2 * PICTURE_JOBS)
        if a.start is not None:   # a clip from mid-loop: simulate 3 s before it, no loop closure
            from .swarmrender import default_particles, frames
            k0, warm, m = round(a.start * a.fps) % n, 3 * a.fps, a.frames or a.fps * 2
            seq = [(k0 - warm + i) % n for i in range(warm + m)]
            out = frames(pool.imap(_packed, seq, chunksize=2), m, gh, gw, block, default_particles(gw, gh),
                         a.seed, warm, 0, a.fps, a.transport, n_loop=n, first=k0 - warm,
                         particle_speed=a.particle_speed, pictures=pictures)
        else:
            out = render_loop(None, n, gh, gw, block, seed=a.seed, fps=a.fps, transport=a.transport,
                              particle_speed=a.particle_speed, pictures=pictures,
                              mapper=lambda _f, seq: pool.imap(_packed, seq, chunksize=2))
        for i, img in enumerate(out):
            if a.frames and i >= a.frames:
                break
            ff.stdin.write(img.tobytes())
            if i % a.fps == 0:
                print(f"\r{i}/{n} frames  {time.time() - t0:5.1f}s", end="", file=sys.stderr, flush=True)
    ff.stdin.close()
    if ff.wait():
        sys.exit("ffmpeg failed")
    done = min(n, a.frames) if a.frames else n
    print(f"\r{done}/{n} frames  {time.time() - t0:5.1f}s -> {a.out}", file=sys.stderr)


def render(a):
    n = a.fps * a.seconds
    os.makedirs(os.path.dirname(a.out) or ".", exist_ok=True)
    codec = {
        "h264": ["-c:v", "libx264", "-preset", "slow", "-crf", str(a.crf),
                 *(["-pix_fmt", "yuv444p", "-profile:v", "high444"] if a.chroma == "444" else ["-pix_fmt", "yuv420p"]),
                 "-movflags", "+faststart"],
        "vp9": ["-c:v", "libvpx-vp9", "-crf", str(a.crf + 10), "-b:v", "0", "-row-mt", "1", "-pix_fmt", "yuv420p"],
    }[a.codec]
    if a.finish == "swarm":
        return render_swarm(a, codec)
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
    if a.finish == "swarm":
        from .swarmrender import default_particles, frames
        block, gw, gh = _swarm_grid(a)
        k, warm = round(a.t * n) % n, 3 * a.fps
        seq = [(k - warm + i) % n for i in range(warm + 1)]
        with Pool(a.jobs, initializer=_init, initargs=(a.scene, gw, gh, n, a.seed, a.palette, "swarm")) as pool:
            packed = pool.imap(_packed, seq, chunksize=2)
            img = next(iter(frames(packed, 1, gh, gw, block, default_particles(gw, gh), a.seed, warm, 0, a.fps,
                                   a.transport, n_loop=n, first=k - warm, particle_speed=a.particle_speed)))
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "bgr24",
                        "-s", f"{a.width}x{a.height}", "-i", "-", "-frames:v", "1", a.out],
                       input=img.tobytes(), check=True)
        print(a.out)
        return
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
        q.add_argument("--finish", choices=["crt", "dither", "swarm"], default="crt", help="zoom/bloom scenes")
        q.add_argument("--transport", choices=["hilbert", "tracked", "tracked-curved", "sliced"], default="tracked-curved", help="swarm finish only")
        q.add_argument("--particle-speed", default="0.1:0.4",
                       help="swarm finish: flight speed multiplier, or LO:HI for per-particle speeds")
        q.set_defaults(fn=fn)
    r = sub.choices["render"]
    r.add_argument("--codec", choices=["h264", "vp9"], default="h264")
    r.add_argument("--crf", type=int, default=20)
    r.add_argument("--frames", type=int, default=0, help="stop after this many frames (quick tests)")
    r.add_argument("--start", type=float, default=None,
                   help="swarm finish: render a clip starting at this many seconds into the loop")
    r.add_argument("--chroma", choices=["420", "444"], default=None,
                   help="444 keeps the overlay's colour edges crisp; default 444 for the swarm finish")
    r.add_argument("--jobs", type=int, default=max(1, (os.cpu_count() or 2) - 2))
    sub.choices["still"].add_argument("--t", type=float, default=0.0, help="loop phase 0..1")
    sub.choices["still"].add_argument("--jobs", type=int, default=max(1, (os.cpu_count() or 2) - 2))
    a = p.parse_args()
    if getattr(a, "chroma", "x") is None:
        a.chroma = "444" if a.finish == "swarm" else "420"
    a.fn(a)


if __name__ == "__main__":
    main()
