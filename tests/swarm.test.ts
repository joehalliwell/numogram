import { describe, expect, it } from "vitest";
import {
  CpuSwarm,
  closeLoopMatch,
  hilbert,
  parseParticleSpeeds,
} from "../src/core/cpuSwarm";
import { computeGlitch, computeReticle, resolveReticles } from "../src/overlay/glitch";
import {
  CAPTURE_R,
} from "../src/config";

const H = 48;
const W = 64;

function square(y0: number, x0: number, s: number, level = 1.0): Float32Array {
  const p = new Float32Array(H * W);
  for (let y = y0; y < y0 + s; y++) {
    for (let x = x0; x < x0 + s; x++) {
      if (y >= 0 && y < H && x >= 0 && x < W) {
        p[y * W + x] = level;
      }
    }
  }
  return p;
}

function settle(sw: CpuSwarm, prio: Float32Array, steps = 80): void {
  for (let i = 0; i < steps; i++) {
    sw.step(prio, 0, i, 30);
  }
}

function visibleSet(sw: CpuSwarm): Set<number> {
  const out = new Set<number>();
  for (const c of sw.getVisibleCells()) {
    out.add(c);
  }
  return out;
}

describe("particle swarm invariants", () => {
  it("hilbert curve is a bijection on a 16x16 grid", () => {
    const vals: number[] = [];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        vals.push(hilbert(y, x, 4));
      }
    }
    vals.sort((a, b) => a - b);
    expect(vals).toEqual(Array.from({ length: 256 }, (_, i) => i));
  });

  it.each(["hilbert", "tracked", "tracked-curved"] as const)(
    "conserves particle count and settles crisply (%s)",
    (transport) => {
      const sw = new CpuSwarm(W, H, 300, { seed: 0, transport });
      const prio = square(10, 20, 12);
      settle(sw, prio);
      expect(sw.particleCount).toBe(300);
      const want = new Set<number>();
      for (let y = 10; y < 22; y++) {
        for (let x = 20; x < 32; x++) {
          want.add(y * W + x);
        }
      }
      expect(visibleSet(sw)).toEqual(want);

      // Settled particles do not jitter.
      const before = sw.pos.slice();
      sw.step(prio, 0, 81, 30);
      expect(sw.pos).toEqual(before);
    },
  );

  it("allocates budget to brightest cells first", () => {
    const prio = square(4, 4, 10, 1.0);
    const dim = square(25, 30, 20, 0.3);
    for (let i = 0; i < prio.length; i++) prio[i] += dim[i];

    const sw = new CpuSwarm(W, H, 150, { seed: 1, transport: "tracked-curved" });
    settle(sw, prio);
    const vis = visibleSet(sw);
    let dimCount = 0;
    for (let y = 4; y < 14; y++) {
      for (let x = 4; x < 14; x++) {
        expect(vis.has(y * W + x)).toBe(true);
      }
    }
    for (const c of vis) {
      const y = Math.floor(c / W);
      const x = c % W;
      if (y >= 25 && y < 45 && x >= 30 && x < 50) dimCount++;
    }
    expect(Math.abs(dimCount - 50)).toBeLessThanOrEqual(3);
  });

  it("whorls in flight and still lands exactly", () => {
    const sw = new CpuSwarm(W, H, 1, {
      seed: 0,
      transport: "hilbert",
      whorl: 1.2,
    });
    sw.pos[0] = 5;
    sw.pos[1] = 5;
    const path: [number, number][] = [[5, 5]];
    const target = square(40, 55, 1);
    for (let k = 0; k < 60; k++) {
      sw.step(target, 0.3, k, 30);
      path.push([sw.pos[0], sw.pos[1]]);
    }
    const end = path[path.length - 1];
    expect(end[0]).toBeCloseTo(40, 5);
    expect(end[1]).toBeCloseTo(55, 5);
    const dy = end[0] - 5;
    const dx = end[1] - 5;
    const len = Math.hypot(dy, dx);
    let maxOff = 0;
    for (const [py, px] of path) {
      maxOff = Math.max(maxOff, Math.abs(((py - 5) * -dx + (px - 5) * dy) / len));
    }
    expect(maxOff).toBeGreaterThan(1.5);
  });

  it("tracks slow drifting lines crisply and arcs curved capture close-ins", () => {
    const line = (k: number) => {
      const p = new Float32Array(H * W);
      for (let y = 10; y < 30; y++) {
        for (let x = 8 + k; x < 10 + k; x++) p[y * W + x] = 1.0;
      }
      return p;
    };
    const sw = new CpuSwarm(W, H, 200, {
      seed: 7,
      transport: "tracked-curved",
      vMax: 0.5,
      ease: 0.01,
    });
    settle(sw, line(0), 250);
    for (let k = 1; k < 20; k++) {
      sw.step(line(k), 0, k, 30);
      const vis = visibleSet(sw);
      for (let y = 10; y < 30; y++) {
        for (let x = 8 + k; x < 10 + k; x++) {
          expect(vis.has(y * W + x)).toBe(true);
        }
      }
    }

    // Curved capture close-in arcs on swirl and lands exactly.
    const single = new CpuSwarm(W, H, 1, {
      seed: 0,
      transport: "tracked-curved",
      whorl: 1.2,
    });
    single.pos[0] = 20;
    single.pos[1] = 20;
    const target = square(28, 29, 1); // ~12 cells away: inside CAPTURE_R
    let maxOff = 0;
    for (let k = 0; k < 20; k++) {
      single.step(target, 0.3, k, 30);
      const off = Math.abs(
        ((single.pos[0] - 20) * -9 + (single.pos[1] - 20) * 8) / Math.hypot(8, 9),
      );
      maxOff = Math.max(maxOff, off);
    }
    expect(CAPTURE_R).toBe(16);
    expect(maxOff).toBeGreaterThan(0.5);
    expect(single.pos[0]).toBeCloseTo(28, 5);
    expect(single.pos[1]).toBeCloseTo(29, 5);
  });

  it("loses tracking then reacquires cleanly", () => {
    const sw = new CpuSwarm(W, H, 300, { seed: 5, transport: "tracked-curved" });
    const prio = square(10, 20, 12);
    settle(sw, prio);
    const want = visibleSet(sw);
    sw.lose(16, 26, 4, 6);
    sw.step(prio, 0, 1, 30);
    expect(visibleSet(sw).size).toBeLessThan(want.size);
    expect(sw.getFlyingPositions().length).toBeGreaterThan(0);
    settle(sw, prio, 80);
    expect(visibleSet(sw)).toEqual(want);
  });

  it("parses single and log-uniform range particle speeds", () => {
    const fixed = parseParticleSpeeds("0.2", 5, 0);
    expect(fixed).toHaveLength(5);
    for (const v of fixed) expect(v).toBeCloseTo(0.2, 6);
    const range = parseParticleSpeeds("0.1:0.4", 4000, 0);
    let min = Infinity;
    let max = -Infinity;
    for (const v of range) {
      if (v < min) min = v;
      if (v > max) max = v;
    }
    expect(min).toBeGreaterThanOrEqual(0.1);
    expect(max).toBeLessThanOrEqual(0.4);
    const sorted = Array.from(range).sort((a, b) => a - b);
    expect(sorted[2000]).toBeCloseTo(0.2, 1);
  });

  it("closes loop without cross-pairing visible and parked particles", () => {
    // 4 visible particles at identical cells, 2 parked particles far away.
    const nowPos = new Float32Array([10, 10, 10, 11, 11, 10, 11, 11, 40, 50, 41, 51]);
    const nowVis = new Uint8Array([1, 1, 1, 1, 0, 0]);
    const startPos = new Float32Array([11, 11, 10, 10, 10, 11, 11, 10, 41, 51, 40, 50]);
    const startVis = new Uint8Array([1, 1, 1, 1, 0, 0]);

    const match = closeLoopMatch(nowPos, nowVis, startPos, startVis, W, H);
    for (let i = 0; i < 4; i++) {
      const j = match[i];
      expect(startVis[j]).toBe(1);
      // Exact cell match: zero travel distance!
      expect(startPos[2 * j]).toBe(nowPos[2 * i]);
      expect(startPos[2 * j + 1]).toBe(nowPos[2 * i + 1]);
    }
    for (let i = 4; i < 6; i++) {
      expect(startVis[match[i]]).toBe(0);
    }
  });

  it("detector glitches worsen when unsettled, drop out completely on shock, and only misread syzygetic twins", () => {
    let calmDrops = 0;
    let busyDrops = 0;
    let calmSwaps = 0;
    let busySwaps = 0;
    for (let k = 0; k < 2000; k += 2) {
      const c = computeGlitch(1, 7, k, 1000, 10);
      const b = computeGlitch(1, 7, k, 350, 500); // conf ~ 0.41: unsettled but still intermittent
      if (c.dropped) calmDrops++;
      if (b.dropped) busyDrops++;
      if (c.label === 2) calmSwaps++;
      if (b.label === 2) busySwaps++;
      expect(b.label === 7 || b.label === 2).toBe(true);
    }
    expect(busyDrops).toBeGreaterThan(5 * Math.max(1, calmDrops));
    expect(busySwaps).toBeGreaterThan(calmSwaps);
    expect(computeGlitch(1, 7, 10, 500, 50)).toEqual(
      computeGlitch(1, 7, 11, 500, 50),
    );

    // Well-focussed structure stabilizes: no dropouts, no twin misreads, near-zero jitter.
    for (let k = 0; k < 200; k += 2) {
      const focused = computeGlitch(1, 7, k, 1000, 20);
      expect(focused.dropped).toBe(false);
      expect(focused.label).toBe(7);
      expect(focused.jit).toBeLessThan(0.01);
    }

    // Shattered / shocked zone (conf < 0.22): total detection loss (100% dropout).
    for (let k = 0; k < 100; k += 2) {
      expect(computeGlitch(1, 7, k, 20, 300).dropped).toBe(true);
    }
  });

  it("moves large zone label with its reticle, shares its misread label, and drops with it", () => {
    const anchor = { zone: 7, x: 0.8, y: 0.5, r: 0.06, alpha: 1.0 };
    const gActive = {
      conf: 0.82,
      dropped: false,
      label: 2, // syzygetic twin misread
      dx: 0.5,
      dy: -0.4,
      ds: 0.2,
      jit: 0.2,
    };
    const ret = computeReticle(anchor, 16 / 9, gActive);
    expect(ret).not.toBeNull();
    // Large zone label moves to the exact jittered reticle centre and reflects g.label
    expect(ret!.cx).toBeCloseTo(anchor.x + gActive.dx * gActive.jit * anchor.r * 0.3, 6);
    expect(ret!.cy).toBeCloseTo(anchor.y + gActive.dy * gActive.jit * anchor.r * 0.3, 6);
    expect(ret!.zoneLabel).toBe("2");
    expect(ret!.zoneLabelSize).toBe(0.04);

    // Reticle survives deeper into a dive (up to r <= 0.46) before breaking past viewport edges
    expect(computeReticle({ ...anchor, r: 0.35, alpha: 0.4 }, 16 / 9, gActive)).not.toBeNull();
    expect(computeReticle({ ...anchor, r: 0.5, alpha: 1.0 }, 16 / 9, gActive)).toBeNull();
    // Active dive-target portal survives even larger radius with its numeral intact until inset takeover
    const diveRet = computeReticle(
      { ...anchor, r: 0.58, alpha: 1.0, diveTarget: true },
      16 / 9,
      gActive,
    );
    expect(diveRet).not.toBeNull();
    expect(diveRet!.zoneLabel).toBe("2");

    // Drops completely when detector drops out
    expect(computeReticle(anchor, 16 / 9, { ...gActive, dropped: true })).toBeNull();

    // Locked target anchor stops glitching/dropping/misreading and contracts a separate targeting bracket
    const noisyZm = (lockLevel: number) => ({
      anchor: { zone: 7, x: 0.8, y: 0.5, r: 0.06, alpha: 1.0, lockLevel },
      resolved: 20,
      coverage: 0.1,
      flying: 300, // would normally drop 100% of the time
    });
    const earlyLock = resolveReticles([noisyZm(0.3)], 16 / 9, 1, 10);
    const fullLock = resolveReticles([noisyZm(1.0)], 16 / 9, 1, 10);
    expect(earlyLock).toHaveLength(1);
    expect(fullLock).toHaveLength(1);
    // True zone label locked (no syzygetic twin misread, zero jitter at full lock)
    expect(fullLock[0].glitch.label).toBe(7);
    expect(fullLock[0].glitch.dropped).toBe(false);
    expect(fullLock[0].glitch.jit).toBe(0);
    expect(fullLock[0].reticle.zoneLabel).toBe("7");
    // Separate targeting bracket tightens inward as lockLevel goes 0.3 -> 1.0
    expect(earlyLock[0].reticle.targetBracketHalf).not.toBeNull();
    expect(fullLock[0].reticle.targetBracketHalf).not.toBeNull();
    expect(earlyLock[0].reticle.targetBracketHalf!).toBeGreaterThan(
      fullLock[0].reticle.targetBracketHalf!,
    );
  });

  it("global rig shock shatters coherence across the whole frame and reacquires cleanly", () => {
    const sw = new CpuSwarm(W, H, 300, { seed: 9, transport: "tracked-curved" });
    const prio = square(10, 20, 12);
    settle(sw, prio);
    const want = visibleSet(sw);
    expect(want.size).toBe(144);

    // Shock triggered far away from the square still pumps energy into the whole rig
    sw.shock(45, 60, 14, 1.5);
    sw.step(prio, 0, 1, 30);
    expect(visibleSet(sw).size).toBeLessThan(want.size * 0.25);
    expect(sw.getFlyingPositions().length).toBeGreaterThan(100);
    expect(sw.particleCount).toBe(300);

    // Repeated shock while already excited stacks cleanly without breaking conservation
    sw.shock(5, 5, 10, 1.2);
    sw.step(prio, 0, 2, 30);
    expect(sw.particleCount).toBe(300);

    settle(sw, prio, 120);
    expect(visibleSet(sw)).toEqual(want);
  });

  it("shocked particles drift freely past viewport edges into the containment tank without piling on borders", () => {
    const sw = new CpuSwarm(W, H, 200, { seed: 11, transport: "tracked-curved" });
    // Place particles near the top-left border and shock from near the centre so they fly outward across edges
    const prio = square(2, 2, 10);
    settle(sw, prio);
    sw.shock(24, 32, 16, 2.0);
    for (let k = 0; k < 6; k++) sw.step(prio, 0, k, 30);

    let outsideViewport = 0;
    let pinnedOnEdge = 0;
    for (let i = 0; i < sw.particleCount; i++) {
      const py = sw.pos[2 * i];
      const px = sw.pos[2 * i + 1];
      if (py < 0 || py > H - 1 || px < 0 || px > W - 1) outsideViewport++;
      if (py === 0 || py === H - 1 || px === 0 || px === W - 1) pinnedOnEdge++;
    }
    expect(outsideViewport).toBeGreaterThan(10);
    expect(pinnedOnEdge).toBeLessThan(5);

    // And they stream back in from the tank to reacquire the target cleanly
    settle(sw, prio, 140);
    expect(visibleSet(sw)).toEqual(
      new Set(
        Array.from({ length: 100 }, (_, idx) => (2 + Math.floor(idx / 10)) * W + (2 + (idx % 10))),
      ),
    );
  });

  it("recovers from shock gradually per particle rather than snapping back in unison", () => {
    const sw = new CpuSwarm(W, H, 300, { seed: 12, transport: "tracked-curved" });
    const prio = square(10, 20, 12);
    settle(sw, prio);
    sw.shock(24, 32, 20, 1.5);

    const lostCounts: number[] = [];
    for (let k = 0; k < 35; k++) {
      sw.step(prio, 0, k, 30);
      let c = 0;
      for (let i = 0; i < sw.particleCount; i++) {
        if (sw.lost[i] > 0) c++;
      }
      lostCounts.push(c);
    }
    // Must observe intermediate partial-recovery states (not an all-at-once cliff from ~280 to 0)
    const intermediateFrames = lostCounts.filter((c) => c > 20 && c < lostCounts[0] * 0.85);
    expect(intermediateFrames.length).toBeGreaterThanOrEqual(4);
    expect(lostCounts[lostCounts.length - 1]).toBe(0);
  });
});
