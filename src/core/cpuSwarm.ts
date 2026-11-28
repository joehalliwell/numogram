/** Reference CPU particle swarm (used by Vitest invariant suite and non-WebGPU fallback). */

import { SeededRng, hnoise } from "./anim";
import type {
  SwarmConfig,
  SwarmEngine,
  SwarmTelemetry,
  TransportKind,
  ZoneAnchor,
  ZoneMeasurement,
} from "./types";

export const VISIBLE = 0.02;
export const TRACK_R = 4;
export const CAPTURE_R = 16;
export const BASE_PARTICLES = 150_000;

export function defaultParticles(gw: number, gh: number): number {
  return Math.max(1, Math.floor((BASE_PARTICLES * gw * gh) / (1280 * 720)));
}

export function hilbertOrder(h: number, w: number): number {
  return Math.max(1, Math.ceil(Math.log2(Math.max(h, w) + 1)));
}

export function hilbert(y: number, x: number, order: number): number {
  let xi = x | 0;
  let yi = y | 0;
  const n = 1 << order;
  let d = 0;
  for (let s = n >> 1; s > 0; s >>= 1) {
    const rx = (xi & s) > 0 ? 1 : 0;
    const ry = (yi & s) > 0 ? 1 : 0;
    d += s * s * ((3 * rx) ^ ry);
    if (ry === 0) {
      if (rx === 1) {
        xi = n - 1 - xi;
        yi = n - 1 - yi;
      }
      const tmp = xi;
      xi = yi;
      yi = tmp;
    }
  }
  return d;
}

const LOCAL_OFFSETS: readonly [number, number][] = (() => {
  const arr: [number, number][] = [];
  for (let dy = -TRACK_R; dy <= TRACK_R; dy++) {
    for (let dx = -TRACK_R; dx <= TRACK_R; dx++) {
      if (dy * dy + dx * dx <= TRACK_R * TRACK_R) arr.push([dy, dx]);
    }
  }
  arr.sort((a, b) => a[0] * a[0] + a[1] * a[1] - (b[0] * b[0] + b[1] * b[1]));
  return arr;
})();

export function parseParticleSpeeds(
  spec: string,
  n: number,
  seed = 0,
): Float32Array {
  const parts = String(spec)
    .split(":")
    .map((s) => Number(s.trim()))
    .filter((v) => Number.isFinite(v) && v > 0);
  const out = new Float32Array(n);
  if (parts.length <= 1) {
    out.fill(parts[0] ?? 0.2);
    return out;
  }
  const lo = Math.min(parts[0], parts[1]);
  const hi = Math.max(parts[0], parts[1]);
  const logLo = Math.log(lo);
  const logHi = Math.log(hi);
  const rng = new SeededRng(seed + 31337);
  for (let i = 0; i < n; i++) {
    out[i] = Math.exp(rng.uniform(logLo, logHi));
  }
  return out;
}

/**
 * Improved seamless loop-closure matching:
 * 1. Visible particles occupying the exact same cell as a start-state visible particle match
 *    directly to themselves (zero travel distance).
 * 2. Remaining unmatched visible particles pair with remaining start visible particles by Hilbert rank.
 * 3. Parked particles pair strictly with parked start particles by Hilbert rank (no visible/parked cross-pairing).
 */
export function closeLoopMatch(
  nowPos: Float32Array,
  nowVis: Uint8Array,
  startPos: Float32Array,
  startVis: Uint8Array,
  w: number,
  h: number,
): Int32Array {
  const n = nowVis.length;
  const order = hilbertOrder(h, w);
  const match = new Int32Array(n).fill(-1);
  const startTaken = new Uint8Array(n);

  const cellToStart = new Int32Array(h * w).fill(-1);
  for (let j = 0; j < n; j++) {
    if (!startVis[j]) continue;
    const cy = Math.max(0, Math.min(h - 1, Math.round(startPos[2 * j])));
    const cx = Math.max(0, Math.min(w - 1, Math.round(startPos[2 * j + 1])));
    const cell = cy * w + cx;
    if (cellToStart[cell] === -1) cellToStart[cell] = j;
  }

  for (let i = 0; i < n; i++) {
    if (!nowVis[i]) continue;
    const cy = Math.max(0, Math.min(h - 1, Math.round(nowPos[2 * i])));
    const cx = Math.max(0, Math.min(w - 1, Math.round(nowPos[2 * i + 1])));
    const j = cellToStart[cy * w + cx];
    if (j >= 0 && !startTaken[j]) {
      match[i] = j;
      startTaken[j] = 1;
    }
  }

  const pairSubset = (nowIds: number[], startIds: number[]) => {
    const rankNow = (idx: number) =>
      hilbert(
        Math.max(0, Math.min(h - 1, Math.round(nowPos[2 * idx]))),
        Math.max(0, Math.min(w - 1, Math.round(nowPos[2 * idx + 1]))),
        order,
      );
    const rankStart = (idx: number) =>
      hilbert(
        Math.max(0, Math.min(h - 1, Math.round(startPos[2 * idx]))),
        Math.max(0, Math.min(w - 1, Math.round(startPos[2 * idx + 1]))),
        order,
      );
    nowIds.sort((a, b) => rankNow(a) - rankNow(b));
    startIds.sort((a, b) => rankStart(a) - rankStart(b));
    const m = Math.min(nowIds.length, startIds.length);
    for (let k = 0; k < m; k++) {
      match[nowIds[k]] = startIds[k];
      startTaken[startIds[k]] = 1;
    }
  };

  const remNowVis: number[] = [];
  const remStartVis: number[] = [];
  const remNowPark: number[] = [];
  const remStartPark: number[] = [];

  for (let i = 0; i < n; i++) {
    if (match[i] >= 0) continue;
    if (nowVis[i]) remNowVis.push(i);
    else remNowPark.push(i);
  }
  for (let j = 0; j < n; j++) {
    if (startTaken[j]) continue;
    if (startVis[j]) remStartVis.push(j);
    else remStartPark.push(j);
  }

  pairSubset(remNowVis, remStartVis);
  pairSubset(remNowPark, remStartPark);

  const finalNow: number[] = [];
  const finalStart: number[] = [];
  for (let i = 0; i < n; i++) if (match[i] < 0) finalNow.push(i);
  for (let j = 0; j < n; j++) if (!startTaken[j]) finalStart.push(j);
  pairSubset(finalNow, finalStart);

  return match;
}

export interface CpuSwarmOptions {
  seed?: number;
  transport?: TransportKind;
  speedSpec?: string;
  vMax?: number;
  vMin?: number;
  ease?: number;
  jitter?: number;
  whorl?: number;
}

export class CpuSwarm implements SwarmEngine {
  public readonly backend = "cpu" as const;
  public readonly gridWidth: number;
  public readonly gridHeight: number;
  public readonly particleCount: number;

  public pos: Float32Array;
  public tgt: Int32Array;
  public prio: Float32Array;
  public lost: Uint8Array;
  public lostVel: Float32Array;
  public lostLeft = 0;
  public burstScale = 1.0;

  private seed: number;
  private transport: TransportKind;
  private vMaxArr: Float32Array;
  private easeArr: Float32Array;
  private vMin: number;
  private jitter: number;
  private whorl: number;
  private noise: Float32Array;
  private curl: Float32Array;
  private hcell: Int32Array;
  private order: number;
  private wanted: Uint8Array;
  private cellHolder: Int32Array;
  private hist: Int32Array;
  private lastFlux = 0;
  private t = 0;

  constructor(w: number, h: number, n: number, opts: CpuSwarmOptions = {}) {
    this.gridWidth = w;
    this.gridHeight = h;
    this.particleCount = n;
    this.seed = opts.seed ?? 0;
    this.transport = opts.transport ?? "tracked-curved";
    this.vMin = opts.vMin ?? 1.0;
    this.jitter = opts.jitter ?? 0.25;
    this.whorl = opts.whorl ?? 1.1;
    this.order = hilbertOrder(h, w);

    const cells = h * w;
    this.hcell = new Int32Array(cells);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        this.hcell[y * w + x] = hilbert(y, x, this.order);
      }
    }

    this.pos = new Float32Array(n * 2);
    this.tgt = new Int32Array(n);
    this.prio = new Float32Array(cells);
    this.lost = new Uint8Array(n);
    this.lostVel = new Float32Array(n * 2);
    this.noise = new Float32Array(cells);
    this.curl = new Float32Array(n);
    this.vMaxArr = new Float32Array(n);
    this.easeArr = new Float32Array(n);
    this.wanted = new Uint8Array(cells);
    this.cellHolder = new Int32Array(cells);
    this.hist = new Int32Array(2048);

    this.initState(opts);
  }

  private initState(opts: CpuSwarmOptions): void {
    const h = this.gridHeight;
    const w = this.gridWidth;
    const n = this.particleCount;
    const cells = h * w;
    const rng = new SeededRng(this.seed);
    for (let i = 0; i < cells; i++) this.noise[i] = rng.next();

    const used = new Uint8Array(cells);
    for (let i = 0; i < n; i++) {
      let c = rng.int(cells);
      while (used[c]) c = (c + 1) % cells;
      used[c] = 1;
      this.pos[2 * i] = Math.floor(c / w);
      this.pos[2 * i + 1] = c % w;
      this.curl[i] = this.transport === "hilbert" ? 0 : rng.normal(0, 0.6);
    }

    this.tgt.fill(-1);
    this.lost.fill(0);
    this.lostVel.fill(0);
    this.lostLeft = 0;

    if (opts.speedSpec) {
      const ps = parseParticleSpeeds(opts.speedSpec, n, this.seed);
      const baseVMax = opts.vMax ?? 24.0;
      const baseEase = opts.ease ?? 0.3;
      let logSum = 0;
      for (let i = 0; i < n; i++) {
        this.vMaxArr[i] = baseVMax * ps[i];
        this.easeArr[i] = baseEase * ps[i];
        logSum += Math.log(ps[i]);
      }
      this.burstScale = Math.exp(logSum / Math.max(1, n));
    } else {
      this.vMaxArr.fill(opts.vMax ?? 24.0);
      this.easeArr.fill(opts.ease ?? 0.3);
      this.burstScale = 1.0;
    }
  }

  reset(config: SwarmConfig): void {
    this.seed = config.seed;
    this.transport = config.transport;
    this.vMin = config.vMin ?? 1.0;
    this.jitter = config.jitter ?? 0.25;
    this.whorl = config.whorl ?? 1.1;
    this.initState(config);
  }

  dispose(): void {
    // No GPU resources to free.
  }

  private swirlAt(y: number, x: number): number {
    const yn = y / this.gridHeight;
    const xn = x / this.gridWidth;
    const ph = 2 * Math.PI * this.t;
    const f =
      Math.sin(2 * Math.PI * (1.3 * xn + 0.4 * yn) + ph) +
      Math.sin(2 * Math.PI * (-0.5 * xn + 1.7 * yn) - 2 * ph) +
      Math.sin(2 * Math.PI * (2.1 * xn - 1.1 * yn) + 3 * ph);
    return Math.tanh(1.2 * f);
  }

  lose(cy: number, cx: number, radius: number, frames: number, burst = 1.0): void {
    if (this.lostLeft > 0) return;
    const n = this.particleCount;
    const rng = new SeededRng(this.seed ^ Math.trunc(cy * 977 + cx));
    const spin = rng.next() < 0.5 ? -1.0 : 1.0;
    let hit = false;
    for (let i = 0; i < n; i++) {
      if (this.tgt[i] < 0) continue;
      const dy = this.pos[2 * i] - cy;
      const dx = this.pos[2 * i + 1] - cx;
      const r = Math.hypot(dy, dx);
      if (r >= radius) continue;
      hit = true;
      const inv = 1 / Math.max(r, 1e-6);
      const oy = dy * inv;
      const ox = dx * inv;
      const ty = -ox;
      const tx = oy;
      const a = rng.uniform(0.5, 2.5);
      const b = rng.uniform(1.5, 4.0);
      this.lostVel[2 * i] = burst * (oy * a + spin * ty * b);
      this.lostVel[2 * i + 1] = burst * (ox * a + spin * tx * b);
      this.tgt[i] = -1;
      this.lost[i] = Math.min(255, Math.max(2, Math.round(frames * rng.uniform(0.5, 1.4))));
    }
    if (hit) this.lostLeft = frames;
  }

  /** Global rig shock ("door slam"): pumps acoustic + thermal energy across the whole swarm. */
  shock(cy: number, cx: number, frames = 24, burst = 1.6): void {
    const n = this.particleCount;
    const rng = new SeededRng(this.seed ^ Math.trunc(cy * 977 + cx * 31 + this.lostLeft * 17));
    const spin = rng.next() < 0.5 ? -1.0 : 1.0;
    const refDist = Math.max(1, 0.2 * this.gridHeight);
    for (let i = 0; i < n; i++) {
      if (this.tgt[i] < 0 && this.lost[i] === 0) continue;
      if (this.lost[i] === 0 && rng.next() > 0.94) continue;
      const dy = this.pos[2 * i] - cy;
      const dx = this.pos[2 * i + 1] - cx;
      const r = Math.hypot(dy, dx);
      const inv = 1 / Math.max(r, 1e-6);
      const oy = dy * inv;
      const ox = dx * inv;
      const ty = -ox;
      const tx = oy;
      const ang = rng.uniform(0, Math.PI * 2);
      const thermal = rng.uniform(2.5, 9.5);
      const waveAmp = (0.7 + 0.6 * Math.cos(r * 0.045)) * (1.0 + 1.4 / (1.0 + r / refDist));
      const kickY = burst * (Math.sin(ang) * thermal + waveAmp * (oy * 4.0 + spin * ty * 5.5));
      const kickX = burst * (Math.cos(ang) * thermal + waveAmp * (ox * 4.0 + spin * tx * 5.5));
      if (this.lost[i] > 0) {
        this.lostVel[2 * i] += kickY * 0.7;
        this.lostVel[2 * i + 1] += kickX * 0.7;
      } else {
        this.lostVel[2 * i] = kickY;
        this.lostVel[2 * i + 1] = kickX;
      }
      this.tgt[i] = -1;
      const dur = Math.min(255, Math.max(4, Math.round(frames * rng.uniform(0.25, 1.5))));
      this.lost[i] = Math.max(this.lost[i], dur);
    }
    this.lostLeft = Math.max(this.lostLeft, frames);
  }

  maybeLose(k: number, fps = 30, rate = 0.5): void {
    if (this.lostLeft > 0 || hnoise(this.seed, k, 501) > rate / fps) return;
    const lit: number[] = [];
    for (let i = 0; i < this.particleCount; i++) {
      const c = this.tgt[i];
      if (c >= 0 && this.prio[c] > 0.5) lit.push(i);
    }
    if (lit.length === 0) return;
    const i = lit[Math.floor(hnoise(this.seed, k, 502) * lit.length)];
    const radius = (0.04 + 0.1 * hnoise(this.seed, k, 503)) * this.gridHeight;
    const frames = Math.max(
      2,
      Math.trunc((0.25 + 0.5 * hnoise(this.seed, k, 504)) * fps),
    );
    const burst = (30 / fps) * (this.gridHeight / 720) * this.burstScale;
    this.lose(this.pos[2 * i], this.pos[2 * i + 1], radius, frames, burst);
  }

  private selectTargets(prio: Float32Array): void {
    const cells = this.gridHeight * this.gridWidth;
    const n = this.particleCount;
    const BINS = 2048;
    const hist = this.hist;
    hist.fill(0);
    const minK = -0.5 * this.jitter;
    const invSpan = (BINS - 1) / (1.0 + this.jitter + 1e-6);

    for (let c = 0; c < cells; c++) {
      const key = prio[c] + this.jitter * (this.noise[c] - 0.5);
      const bin = Math.max(0, Math.min(BINS - 1, Math.floor((key - minK) * invSpan)));
      hist[bin]++;
    }

    let acc = 0;
    let cutBin = 0;
    for (let b = BINS - 1; b >= 0; b--) {
      if (acc + hist[b] >= n) {
        cutBin = b;
        break;
      }
      acc += hist[b];
    }
    let rem = n - acc;

    const wanted = this.wanted;
    wanted.fill(0);
    for (let c = 0; c < cells; c++) {
      const key = prio[c] + this.jitter * (this.noise[c] - 0.5);
      const bin = Math.max(0, Math.min(BINS - 1, Math.floor((key - minK) * invSpan)));
      if (bin > cutBin) {
        wanted[c] = 1;
      } else if (bin === cutBin && rem > 0) {
        wanted[c] = 1;
        rem--;
      }
    }
  }

  step(prio: Float32Array, t = 0, _frameIdx = 0, _fps = 30): void {
    this.t = t;
    this.prio.set(prio);
    const h = this.gridHeight;
    const w = this.gridWidth;
    const n = this.particleCount;
    const cells = h * w;
    const useTracked = this.transport !== "hilbert";
    const captureWhorl = this.transport === "tracked-curved";

    if (this.lostLeft > 0) this.lostLeft--;
    for (let i = 0; i < n; i++) {
      if (this.lost[i] > 0) this.lost[i]--;
    }

    this.selectTargets(prio);

    const holder = this.cellHolder;
    const FAR_BIT = 0x40000000;
    for (let c = 0; c < cells; c++) holder[c] = this.wanted[c] ? -1 : -2;

    for (let i = 0; i < n; i++) {
      const c = this.tgt[i];
      if (c < 0) continue;
      if (!this.wanted[c]) {
        this.tgt[i] = -1;
        continue;
      }
      if (useTracked && prio[c] > VISIBLE) {
        const dy = Math.floor(c / w) - this.pos[2 * i];
        const dx = (c % w) - this.pos[2 * i + 1];
        if (dy * dy + dx * dx > TRACK_R * TRACK_R) {
          holder[c] = i | FAR_BIT;
          continue;
        }
      }
      holder[c] = i;
    }

    if (useTracked) {
      const claimants: number[] = [];
      const wasParked = new Uint8Array(n);
      for (let i = 0; i < n; i++) {
        if (this.lost[i]) continue;
        const c = this.tgt[i];
        if (c < 0) {
          claimants.push(i);
        } else if (prio[c] <= VISIBLE) {
          claimants.push(i);
          wasParked[i] = 1;
        }
      }
      const active = new Uint8Array(claimants.length).fill(1);
      for (const [dy, dx] of LOCAL_OFFSETS) {
        for (let idx = 0; idx < claimants.length; idx++) {
          if (!active[idx]) continue;
          const p = claimants[idx];
          const qy = Math.round(this.pos[2 * p]) + dy;
          const qx = Math.round(this.pos[2 * p + 1]) + dx;
          if (qy < 0 || qy >= h || qx < 0 || qx >= w) continue;
          const c = qy * w + qx;
          if (!this.wanted[c] || prio[c] <= VISIBLE) continue;
          const prev = holder[c];
          if (prev === -1 || (prev & FAR_BIT) !== 0) {
            if ((prev & FAR_BIT) !== 0) {
              const evicted = prev & ~FAR_BIT;
              this.tgt[evicted] = -1;
            }
            if (wasParked[p]) {
              const old = this.tgt[p];
              if (old >= 0 && holder[old] === p) holder[old] = -1;
            }
            this.tgt[p] = c;
            holder[c] = p;
            active[idx] = 0;
          }
        }
      }

      const idlePark: number[] = [];
      for (let idx = 0; idx < claimants.length; idx++) {
        if (!active[idx]) continue;
        const p = claimants[idx];
        if (!wasParked[p]) idlePark.push(p);
      }
      const parkActive = new Uint8Array(idlePark.length).fill(1);
      for (const [dy, dx] of LOCAL_OFFSETS) {
        for (let idx = 0; idx < idlePark.length; idx++) {
          if (!parkActive[idx]) continue;
          const p = idlePark[idx];
          const qy = Math.round(this.pos[2 * p]) + dy;
          const qx = Math.round(this.pos[2 * p + 1]) + dx;
          if (qy < 0 || qy >= h || qx < 0 || qx >= w) continue;
          const c = qy * w + qx;
          if (holder[c] === -1 && prio[c] <= VISIBLE) {
            this.tgt[p] = c;
            holder[c] = p;
            parkActive[idx] = 0;
          }
        }
      }
    }

    const idle: number[] = [];
    for (let i = 0; i < n; i++) {
      if (this.tgt[i] < 0 && !this.lost[i]) idle.push(i);
    }
    const free: number[] = [];
    for (let c = 0; c < cells; c++) {
      if (holder[c] === -1) free.push(c);
    }
    const m = Math.min(idle.length, free.length);
    if (m > 0) {
      const idleKey = new Int32Array(idle.length);
      for (let k = 0; k < idle.length; k++) {
        const p = idle[k];
        const py = Math.max(0, Math.min(h - 1, Math.round(this.pos[2 * p])));
        const px = Math.max(0, Math.min(w - 1, Math.round(this.pos[2 * p + 1])));
        idleKey[k] = hilbert(py, px, this.order);
      }
      const idleIdx = Array.from({ length: idle.length }, (_, i) => i).sort(
        (a, b) => idleKey[a] - idleKey[b],
      );
      free.sort((a, b) => this.hcell[a] - this.hcell[b]);

      for (let k = 0; k < m; k++) {
        const iPos =
          m < idle.length
            ? Math.floor((k * (idle.length - 1)) / Math.max(1, m - 1))
            : k;
        const cPos =
          m < free.length
            ? Math.floor((k * (free.length - 1)) / Math.max(1, m - 1))
            : k;
        this.tgt[idle[idleIdx[iPos]]] = free[cPos];
      }
    }

    let fluxSum = 0;
    let movedCount = 0;
    for (let i = 0; i < n; i++) {
      const y0 = this.pos[2 * i];
      const x0 = this.pos[2 * i + 1];
      if (this.lost[i]) {
        const vy = this.lostVel[2 * i];
        const vx = this.lostVel[2 * i + 1];
        const a = 0.25 * this.swirlAt(y0, x0);
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const nvy = (ca * vy - sa * vx) * 0.9;
        const nvx = (sa * vy + ca * vx) * 0.9;
        this.lostVel[2 * i] = nvy;
        this.lostVel[2 * i + 1] = nvx;
        // Larger containment tank: particles drift freely past the viewport edges and return on re-acquisition.
        const ny = Math.max(-0.5 * h, Math.min(1.5 * h, y0 + nvy));
        const nx = Math.max(-0.5 * w, Math.min(1.5 * w, x0 + nvx));
        this.pos[2 * i] = ny;
        this.pos[2 * i + 1] = nx;
        const stepLen = Math.hypot(ny - y0, nx - x0);
        if (stepLen > 0) {
          fluxSum += stepLen;
          movedCount++;
        }
        continue;
      }

      const c = this.tgt[i];
      if (c < 0) continue;
      const ty = Math.floor(c / w);
      const tx = c % w;
      const dy = ty - y0;
      const dx = tx - x0;
      const dist = Math.hypot(dy, dx);

      let resVy = this.lostVel[2 * i];
      let resVx = this.lostVel[2 * i + 1];
      let resSpd = Math.hypot(resVy, resVx);
      if (resSpd > 0.05) {
        const ra = 0.18 * this.swirlAt(y0, x0);
        const rca = Math.cos(ra);
        const rsa = Math.sin(ra);
        const nvy = (rca * resVy - rsa * resVx) * 0.86;
        const nvx = (rsa * resVy + rca * resVx) * 0.86;
        resVy = nvy;
        resVx = nvx;
        this.lostVel[2 * i] = resVy;
        this.lostVel[2 * i + 1] = resVx;
        resSpd = Math.hypot(resVy, resVx);
      } else if (resSpd > 0) {
        resVy = 0;
        resVx = 0;
        resSpd = 0;
        this.lostVel[2 * i] = 0;
        this.lostVel[2 * i + 1] = 0;
      }

      if (dist <= 0 && resSpd <= 0) continue;

      const ease = this.easeArr[i];
      const vmax = this.vMaxArr[i];
      let stride = dist > 0 ? Math.min(Math.max(this.vMin, Math.min(vmax, ease * dist)), dist) : 0;
      const hasMomentum = resSpd > 0.6;
      const tracking = useTracked && !hasMomentum && dist <= TRACK_R;
      const capture = useTracked && !hasMomentum && dist > TRACK_R && dist <= CAPTURE_R;
      if (capture) stride = Math.max(stride, 0.6 * dist);
      if (tracking) stride = dist;

      let uy = dist > 0 ? dy / dist : 0;
      let ux = dist > 0 ? dx / dist : 0;

      const baseSwirl = this.swirlAt(y0, x0);
      let swirlVal = baseSwirl;
      if (useTracked) {
        const clamped = Math.max(-0.999, Math.min(0.999, baseSwirl));
        swirlVal = Math.tanh(Math.atanh(clamped) + this.curl[i]);
      }

      let bend =
        this.whorl * Math.max(0, Math.min(1, (dist - 2.0) / 20.0)) * swirlVal;
      if (useTracked) {
        if (captureWhorl) {
          if (capture) {
            bend =
              this.whorl *
              swirlVal *
              Math.max(0, Math.min(1, (dist - TRACK_R) / CAPTURE_R));
          }
          if (tracking) bend = 0;
        } else if (tracking || capture) {
          bend = 0;
        }
      }

      if (bend !== 0) {
        const cb = Math.cos(bend);
        const sb = Math.sin(bend);
        const ruy = cb * uy - sb * ux;
        const rux = sb * uy + cb * ux;
        uy = ruy;
        ux = rux;
      }

      const inertia = Math.min(0.85, resSpd / 4.5);
      const steerScale = 1 - inertia;
      const ny = Math.max(-0.5 * h, Math.min(1.5 * h, y0 + uy * stride * steerScale + resVy));
      const nx = Math.max(-0.5 * w, Math.min(1.5 * w, x0 + ux * stride * steerScale + resVx));
      this.pos[2 * i] = ny;
      this.pos[2 * i + 1] = nx;
      const stepLen = Math.hypot(ny - y0, nx - x0);
      if (stepLen > 0) {
        fluxSum += stepLen;
        movedCount++;
      }
    }
    this.lastFlux = movedCount > 0 ? fluxSum / movedCount : 0;
  }

  private isSettled(i: number): boolean {
    const c = this.tgt[i];
    if (c < 0) return false;
    const ty = Math.floor(c / this.gridWidth);
    const tx = c % this.gridWidth;
    return Math.hypot(ty - this.pos[2 * i], tx - this.pos[2 * i + 1]) < 0.5;
  }

  private isAimed(i: number): boolean {
    const c = this.tgt[i];
    return c >= 0 && this.prio[c] > VISIBLE;
  }

  getVisibleCells(): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.particleCount; i++) {
      if (this.isSettled(i) && this.isAimed(i)) {
        const y = Math.max(0, Math.min(this.gridHeight - 1, Math.round(this.pos[2 * i])));
        const x = Math.max(0, Math.min(this.gridWidth - 1, Math.round(this.pos[2 * i + 1])));
        out.push(y * this.gridWidth + x);
      }
    }
    return out;
  }

  getFlyingPositions(): [number, number][] {
    const out: [number, number][] = [];
    for (let i = 0; i < this.particleCount; i++) {
      if ((!this.isSettled(i) && this.isAimed(i)) || this.lost[i]) {
        out.push([this.pos[2 * i], this.pos[2 * i + 1]]);
      }
    }
    return out;
  }

  measureTelemetry(anchors: readonly ZoneAnchor[], block = 2): SwarmTelemetry {
    const gh = this.gridHeight;
    let visCount = 0;
    let flyCount = 0;
    const zoneVis = new Int32Array(anchors.length);
    const zoneFly = new Int32Array(anchors.length);

    for (let i = 0; i < this.particleCount; i++) {
      const settled = this.isSettled(i);
      const aimed = this.isAimed(i);
      const isVis = settled && aimed;
      const isFly = (!settled && aimed) || this.lost[i] !== 0;
      if (!isVis && !isFly) continue;
      if (isVis) visCount++;
      if (isFly) flyCount++;

      const py = this.pos[2 * i] / gh;
      const px = this.pos[2 * i + 1] / gh;
      for (let a = 0; a < anchors.length; a++) {
        const anc = anchors[a];
        const d = Math.hypot(px - anc.x, py - anc.y);
        const flyR = anc.r + Math.min(anc.r, 0.08);
        if (isVis && d <= anc.r) zoneVis[a]++;
        if (isFly && d <= flyR) zoneFly[a]++;
      }
    }

    const zones: ZoneMeasurement[] = anchors.map((anchor, idx) => ({
      anchor,
      resolved: zoneVis[idx],
      coverage: zoneVis[idx] / (Math.PI * (anchor.r * gh) * (anchor.r * gh) || 1),
      flying: zoneFly[idx],
    }));

    return {
      total: this.particleCount,
      visible: visCount,
      flying: flyCount,
      parked: this.particleCount - visCount - flyCount,
      flux: this.lastFlux * block,
      zones,
    };
  }
}
