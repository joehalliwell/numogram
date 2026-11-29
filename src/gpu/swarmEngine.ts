/** 100% GPU-resident WebGPU particle swarm engine (tracked-curved, tracked, hilbert). */

import { SeededRng, hnoise } from "../core/anim";
import {
  closeLoopMatch,
  hilbert,
  hilbertOrder,
  parseParticleSpeeds,
} from "../core/cpuSwarm";
import type {
  AffineOp,
  Regime,
  ShadeMode,
  SwarmConfig,
  SwarmEngine,
  SwarmTelemetry,
  TargetPull,
  TransportKind,
  WormholeFlow,
  ZoneAnchor,
  ZoneMeasurement,
} from "../core/types";
import selectWgsl from "./shaders/swarm_select.wgsl?raw";
import claimWgsl from "./shaders/swarm_claim.wgsl?raw";
import {
  SWARM_COMPACT_FREE_WGSL,
  SWARM_COMPACT_IDLE_WGSL,
  SWARM_PAIR_WGSL,
  SWARM_RADIX_WGSL,
} from "./shaders/swarmRadixShaders";
import stepWgsl from "./shaders/swarm_step.wgsl?raw";
import displayWgsl from "./shaders/swarm_display.wgsl?raw";
import { CHAMBER_OVERSCAN, KICK_SWARM_CELLS, QUANTUM_SMEAR_CELLS, QUANTUM_SHOT_PHOTONS, SNOW_GROUND, SNOW_INK, VISIBLE } from "../config";

const TELEMETRY_U32 = 80;
const TELEMETRY_BYTES = TELEMETRY_U32 * 4;
const MAX_ANCHORS = 32;

export class WebGpuSwarmEngine implements SwarmEngine {
  public readonly backend = "webgpu" as const;
  public readonly gridWidth: number;
  public readonly gridHeight: number;
  public readonly particleCount: number;

  private readonly device: GPUDevice;
  private readonly cells: number;
  private readonly order: number;
  private readonly numRadixBlocks: number;
  private readonly prioBuffer: GPUBuffer;
  private readonly displayFormat: GPUTextureFormat;

  private seed = 0;
  private transport: TransportKind = "tracked-curved";
  private speedSpec = "0.1:0.4";
  private shadeMode: ShadeMode = "density";
  private vMin = 1.0;
  private jitter = 0.25;
  private whorl = 1.1;
  private burstScale = 1.0;
  private lostLeft = 0;
  private pendingShock: { cy: number; cx: number; frames: number; strength: number } | null = null;
  private shockCounter = 0;

  // GPU buffers (all shader stages kept strictly <= 7 storage buffers)
  private readonly noiseBuf: GPUBuffer;
  private readonly hcellBuf: GPUBuffer;
  private readonly histBuf: GPUBuffer;
  private readonly cutBuf: GPUBuffer;
  private readonly wantedBuf: GPUBuffer;
  private readonly cellHolderBuf: GPUBuffer;
  private readonly posBuf: GPUBuffer;       // vec4f: xy=pos, zw=closeTargetPos
  private readonly tgtBuf: GPUBuffer;
  private readonly lostStateBuf: GPUBuffer; // vec4f: xy=lostVel, z=isLost
  private readonly paramsBuf: GPUBuffer;    // vec4f: x=vMax, y=ease, z=curl
  private readonly wasParkedBuf: GPUBuffer;

  private readonly idleKeyA: GPUBuffer;
  private readonly idleKeyB: GPUBuffer;
  private readonly idleValA: GPUBuffer;
  private readonly idleValB: GPUBuffer;
  private readonly freeKeyA: GPUBuffer;
  private readonly freeKeyB: GPUBuffer;
  private readonly freeValA: GPUBuffer;
  private readonly freeValB: GPUBuffer;
  private readonly blockHistBuf: GPUBuffer;

  private readonly displayGridBuf: GPUBuffer;
  private readonly telemetryBuf: GPUBuffer;
  private readonly telemetryReadBufs: [GPUBuffer, GPUBuffer];
  private readBufToggle = 0;
  private mapInFlight = false;
  private telemetrySeq = 0;
  private lastTelemetry: SwarmTelemetry;
  private readonly anchorsBuf: GPUBuffer;

  // Uniform buffers
  private readonly selectUniBuf: GPUBuffer;
  private readonly claimUniBufs: GPUBuffer[];
  private readonly compactUniBuf: GPUBuffer;
  private readonly radixUniBufsIdle: GPUBuffer[];
  private readonly radixUniBufsFree: GPUBuffer[];
  private readonly pairUniBuf: GPUBuffer;
  private readonly stepUniBuf: GPUBuffer;
  private readonly displayUniBuf: GPUBuffer;

  // Pipelines
  private readonly pClearHist: GPUComputePipeline;
  private readonly pBuildHist: GPUComputePipeline;
  private readonly pFindCutoff: GPUComputePipeline;
  private readonly pMarkWanted: GPUComputePipeline;
  private readonly pClassify: GPUComputePipeline;
  private readonly pClaimVis: GPUComputePipeline;
  private readonly pClaimPark: GPUComputePipeline;
  private readonly pCompactIdle: GPUComputePipeline;
  private readonly pCompactFree: GPUComputePipeline;
  private readonly pRadixHist: GPUComputePipeline;
  private readonly pRadixScan: GPUComputePipeline;
  private readonly pRadixScatter: GPUComputePipeline;
  private readonly pPair: GPUComputePipeline;
  private readonly pClearDisplay: GPUComputePipeline;
  private readonly pPickLose: GPUComputePipeline;
  private readonly pApplyLose: GPUComputePipeline;
  private readonly pStepScatter: GPUComputePipeline;
  private readonly displayPipeline: GPURenderPipeline;

  // Bind groups
  private readonly bgSelect: GPUBindGroup;
  private readonly bgClaims: GPUBindGroup[];
  private readonly bgCompactIdle: GPUBindGroup;
  private readonly bgCompactFree: GPUBindGroup;
  private readonly bgRadixIdle: GPUBindGroup[];
  private readonly bgRadixFree: GPUBindGroup[];
  private readonly bgPair: GPUBindGroup;
  private readonly bgStep: GPUBindGroup;
  private readonly bgDisplay: GPUBindGroup;

  constructor(
    device: GPUDevice,
    prioBuffer: GPUBuffer,
    gridWidth: number,
    gridHeight: number,
    particleCount: number,
    displayFormat: GPUTextureFormat,
    config: SwarmConfig,
  ) {
    this.device = device;
    this.prioBuffer = prioBuffer;
    this.gridWidth = gridWidth;
    this.gridHeight = gridHeight;
    this.particleCount = particleCount;
    this.displayFormat = displayFormat;
    this.cells = gridWidth * gridHeight;
    this.order = hilbertOrder(gridHeight, gridWidth);
    this.numRadixBlocks = Math.max(1, Math.ceil(particleCount / 256));

    this.lastTelemetry = {
      total: particleCount,
      visible: 0,
      flying: 0,
      parked: particleCount,
      flux: 0,
      zones: [],
    };

    const mkBuf = (size: number, usage: GPUBufferUsageFlags) =>
      device.createBuffer({ size: Math.max(16, size), usage });

    const S_RW = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
    const S_ONLY = GPUBufferUsage.STORAGE;
    const U_DST = GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST;

    this.noiseBuf = mkBuf(this.cells * 4, S_RW);
    this.hcellBuf = mkBuf(this.cells * 4, S_RW);
    this.histBuf = mkBuf(2048 * 4, S_ONLY);
    this.cutBuf = mkBuf(16, S_ONLY);
    this.wantedBuf = mkBuf(this.cells * 4, S_ONLY);
    this.cellHolderBuf = mkBuf(this.cells * 4, S_ONLY);

    this.posBuf = mkBuf(particleCount * 16, S_RW);
    this.tgtBuf = mkBuf(particleCount * 4, S_RW);
    this.lostStateBuf = mkBuf(particleCount * 16, S_RW);
    this.paramsBuf = mkBuf(particleCount * 16, S_RW);
    this.wasParkedBuf = mkBuf(particleCount * 4, S_ONLY);

    this.idleKeyA = mkBuf(particleCount * 4, S_ONLY);
    this.idleKeyB = mkBuf(particleCount * 4, S_ONLY);
    this.idleValA = mkBuf(particleCount * 4, S_ONLY);
    this.idleValB = mkBuf(particleCount * 4, S_ONLY);
    this.freeKeyA = mkBuf(particleCount * 4, S_ONLY);
    this.freeKeyB = mkBuf(particleCount * 4, S_ONLY);
    this.freeValA = mkBuf(particleCount * 4, S_ONLY);
    this.freeValB = mkBuf(particleCount * 4, S_ONLY);
    this.blockHistBuf = mkBuf(16 * this.numRadixBlocks * 4, S_ONLY);

    this.displayGridBuf = mkBuf(this.cells * 4, S_ONLY);
    this.telemetryBuf = mkBuf(TELEMETRY_BYTES, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
    this.telemetryReadBufs = [
      mkBuf(TELEMETRY_BYTES, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ),
      mkBuf(TELEMETRY_BYTES, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ),
    ];
    this.anchorsBuf = mkBuf(MAX_ANCHORS * 16, U_DST);

    const hcell = new Uint32Array(this.cells);
    for (let y = 0; y < gridHeight; y++) {
      for (let x = 0; x < gridWidth; x++) {
        hcell[y * gridWidth + x] = hilbert(y, x, this.order);
      }
    }
    device.queue.writeBuffer(this.hcellBuf, 0, hcell.buffer);

    this.selectUniBuf = mkBuf(16, U_DST);
    this.claimUniBufs = [0, 1, 2, 3].map(() => mkBuf(32, U_DST));
    this.compactUniBuf = mkBuf(32, U_DST);
    device.queue.writeBuffer(
      this.compactUniBuf,
      0,
      new Uint32Array([gridWidth, gridHeight, this.cells, particleCount, this.order, 0, 0, 0]),
    );
    this.pairUniBuf = mkBuf(16, U_DST);
    device.queue.writeBuffer(this.pairUniBuf, 0, new Uint32Array([particleCount, 0, 0, 0]));
    this.stepUniBuf = mkBuf(160, U_DST);
    this.displayUniBuf = mkBuf(80, U_DST);
    device.queue.writeBuffer(this.displayUniBuf, 0, new Float32Array(12));

    this.radixUniBufsIdle = Array.from({ length: 6 }, (_, pass) => {
      const b = mkBuf(16, U_DST);
      device.queue.writeBuffer(b, 0, new Uint32Array([particleCount, this.numRadixBlocks, pass * 4, 2]));
      return b;
    });
    this.radixUniBufsFree = Array.from({ length: 6 }, (_, pass) => {
      const b = mkBuf(16, U_DST);
      device.queue.writeBuffer(b, 0, new Uint32Array([particleCount, this.numRadixBlocks, pass * 4, 3]));
      return b;
    });

    const selectMod = device.createShaderModule({ code: selectWgsl });
    const claimMod = device.createShaderModule({ code: claimWgsl });
    const compactIdleMod = device.createShaderModule({ code: SWARM_COMPACT_IDLE_WGSL });
    const compactFreeMod = device.createShaderModule({ code: SWARM_COMPACT_FREE_WGSL });
    const radixMod = device.createShaderModule({ code: SWARM_RADIX_WGSL });
    const pairMod = device.createShaderModule({ code: SWARM_PAIR_WGSL });
    const stepMod = device.createShaderModule({ code: stepWgsl });
    const displayMod = device.createShaderModule({ code: displayWgsl });

    const selectBgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: "uniform" } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage" } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage" } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
        { binding: 5, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
        { binding: 6, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
      ],
    });
    const selectPl = device.createPipelineLayout({ bindGroupLayouts: [selectBgl] });
    this.pClearHist = device.createComputePipeline({ layout: selectPl, compute: { module: selectMod, entryPoint: "clear_hist" } });
    this.pBuildHist = device.createComputePipeline({ layout: selectPl, compute: { module: selectMod, entryPoint: "build_hist" } });
    this.pFindCutoff = device.createComputePipeline({ layout: selectPl, compute: { module: selectMod, entryPoint: "find_cutoff" } });
    this.pMarkWanted = device.createComputePipeline({ layout: selectPl, compute: { module: selectMod, entryPoint: "mark_wanted" } });

    const claimBgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: "uniform" } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage" } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage" } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage" } },
        { binding: 5, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
        { binding: 6, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
        { binding: 7, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
      ],
    });
    const claimPl = device.createPipelineLayout({ bindGroupLayouts: [claimBgl] });
    this.pClassify = device.createComputePipeline({ layout: claimPl, compute: { module: claimMod, entryPoint: "classify_particles" } });
    this.pClaimVis = device.createComputePipeline({ layout: claimPl, compute: { module: claimMod, entryPoint: "claim_visible_ring" } });
    this.pClaimPark = device.createComputePipeline({ layout: claimPl, compute: { module: claimMod, entryPoint: "claim_park_ring" } });

    this.pCompactIdle = device.createComputePipeline({
      layout: "auto",
      compute: { module: compactIdleMod, entryPoint: "compact_idle" },
    });
    this.pCompactFree = device.createComputePipeline({
      layout: "auto",
      compute: { module: compactFreeMod, entryPoint: "compact_free" },
    });

    const radixBgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: "uniform" } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage" } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage" } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage" } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
        { binding: 5, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
        { binding: 6, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
      ],
    });
    const radixPl = device.createPipelineLayout({ bindGroupLayouts: [radixBgl] });
    this.pRadixHist = device.createComputePipeline({ layout: radixPl, compute: { module: radixMod, entryPoint: "radix_hist" } });
    this.pRadixScan = device.createComputePipeline({ layout: radixPl, compute: { module: radixMod, entryPoint: "radix_scan" } });
    this.pRadixScatter = device.createComputePipeline({ layout: radixPl, compute: { module: radixMod, entryPoint: "radix_scatter" } });

    this.pPair = device.createComputePipeline({
      layout: "auto",
      compute: { module: pairMod, entryPoint: "pair_hilbert" },
    });

    const stepBgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: "uniform" } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage" } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
        { binding: 5, visibility: GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage" } },
        { binding: 6, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
        { binding: 7, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
        { binding: 8, visibility: GPUShaderStage.COMPUTE, buffer: { type: "uniform" } },
      ],
    });
    const stepPl = device.createPipelineLayout({ bindGroupLayouts: [stepBgl] });
    this.pClearDisplay = device.createComputePipeline({ layout: stepPl, compute: { module: stepMod, entryPoint: "clear_display" } });
    this.pPickLose = device.createComputePipeline({ layout: stepPl, compute: { module: stepMod, entryPoint: "pick_lose_centre" } });
    this.pApplyLose = device.createComputePipeline({ layout: stepPl, compute: { module: stepMod, entryPoint: "apply_lose" } });
    this.pStepScatter = device.createComputePipeline({ layout: stepPl, compute: { module: stepMod, entryPoint: "step_and_scatter" } });

    this.displayPipeline = device.createRenderPipeline({
      layout: "auto",
      vertex: { module: displayMod, entryPoint: "vs_fullscreen" },
      fragment: {
        module: displayMod,
        entryPoint: "fs_display",
        targets: [{ format: this.displayFormat }],
      },
      primitive: { topology: "triangle-list" },
    });

    this.bgSelect = device.createBindGroup({
      layout: selectBgl,
      entries: [
        { binding: 0, resource: { buffer: this.selectUniBuf } },
        { binding: 1, resource: { buffer: this.prioBuffer } },
        { binding: 2, resource: { buffer: this.noiseBuf } },
        { binding: 3, resource: { buffer: this.histBuf } },
        { binding: 4, resource: { buffer: this.cutBuf } },
        { binding: 5, resource: { buffer: this.wantedBuf } },
        { binding: 6, resource: { buffer: this.cellHolderBuf } },
      ],
    });

    this.bgClaims = this.claimUniBufs.map((uni) =>
      device.createBindGroup({
        layout: claimBgl,
        entries: [
          { binding: 0, resource: { buffer: uni } },
          { binding: 1, resource: { buffer: this.prioBuffer } },
          { binding: 2, resource: { buffer: this.wantedBuf } },
          { binding: 3, resource: { buffer: this.cellHolderBuf } },
          { binding: 4, resource: { buffer: this.posBuf } },
          { binding: 5, resource: { buffer: this.tgtBuf } },
          { binding: 6, resource: { buffer: this.lostStateBuf } },
          { binding: 7, resource: { buffer: this.wasParkedBuf } },
        ],
      }),
    );

    this.bgCompactIdle = device.createBindGroup({
      layout: this.pCompactIdle.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.compactUniBuf } },
        { binding: 1, resource: { buffer: this.posBuf } },
        { binding: 2, resource: { buffer: this.tgtBuf } },
        { binding: 3, resource: { buffer: this.lostStateBuf } },
        { binding: 4, resource: { buffer: this.cutBuf } },
        { binding: 5, resource: { buffer: this.idleKeyA } },
        { binding: 6, resource: { buffer: this.idleValA } },
      ],
    });

    this.bgCompactFree = device.createBindGroup({
      layout: this.pCompactFree.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.compactUniBuf } },
        { binding: 1, resource: { buffer: this.cellHolderBuf } },
        { binding: 2, resource: { buffer: this.hcellBuf } },
        { binding: 3, resource: { buffer: this.cutBuf } },
        { binding: 4, resource: { buffer: this.freeKeyA } },
        { binding: 5, resource: { buffer: this.freeValA } },
      ],
    });

    const mkRadixBgs = (
      unis: GPUBuffer[],
      kA: GPUBuffer,
      vA: GPUBuffer,
      kB: GPUBuffer,
      vB: GPUBuffer,
    ) =>
      unis.map((uni, pass) => {
        const even = pass % 2 === 0;
        return device.createBindGroup({
          layout: radixBgl,
          entries: [
            { binding: 0, resource: { buffer: uni } },
            { binding: 1, resource: { buffer: this.cutBuf } },
            { binding: 2, resource: { buffer: even ? kA : kB } },
            { binding: 3, resource: { buffer: even ? vA : vB } },
            { binding: 4, resource: { buffer: even ? kB : kA } },
            { binding: 5, resource: { buffer: even ? vB : vA } },
            { binding: 6, resource: { buffer: this.blockHistBuf } },
          ],
        });
      });

    this.bgRadixIdle = mkRadixBgs(this.radixUniBufsIdle, this.idleKeyA, this.idleValA, this.idleKeyB, this.idleValB);
    this.bgRadixFree = mkRadixBgs(this.radixUniBufsFree, this.freeKeyA, this.freeValA, this.freeKeyB, this.freeValB);

    this.bgPair = device.createBindGroup({
      layout: this.pPair.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.pairUniBuf } },
        { binding: 1, resource: { buffer: this.cutBuf } },
        { binding: 2, resource: { buffer: this.idleValA } },
        { binding: 3, resource: { buffer: this.freeValA } },
        { binding: 4, resource: { buffer: this.tgtBuf } },
      ],
    });

    this.bgStep = device.createBindGroup({
      layout: stepBgl,
      entries: [
        { binding: 0, resource: { buffer: this.stepUniBuf } },
        { binding: 1, resource: { buffer: this.prioBuffer } },
        { binding: 2, resource: { buffer: this.posBuf } },
        { binding: 3, resource: { buffer: this.tgtBuf } },
        { binding: 4, resource: { buffer: this.lostStateBuf } },
        { binding: 5, resource: { buffer: this.paramsBuf } },
        { binding: 6, resource: { buffer: this.displayGridBuf } },
        { binding: 7, resource: { buffer: this.telemetryBuf } },
        { binding: 8, resource: { buffer: this.anchorsBuf } },
      ],
    });

    this.bgDisplay = device.createBindGroup({
      layout: this.displayPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.displayUniBuf } },
        { binding: 1, resource: { buffer: this.displayGridBuf } },
      ],
    });

    this.reset(config);
  }

  setShadeMode(mode: ShadeMode): void {
    this.shadeMode = mode;
  }

  /** Queues a global rig shock ("door slam") injected on the next simulation step. */
  triggerShock(cy: number, cx: number, frames = 22, strength = 1.8): void {
    this.pendingShock = { cy, cx, frames, strength };
  }

  reset(config: SwarmConfig): void {
    this.seed = config.seed;
    this.transport = config.transport;
    this.speedSpec = config.speedSpec;
    this.shadeMode = config.shadeMode ?? "density";
    this.vMin = config.vMin ?? 1.0 * (this.gridWidth / 1280);
    this.jitter = config.jitter ?? 0.25;
    this.whorl = config.whorl ?? 1.1;
    this.lostLeft = 0;

    const rng = new SeededRng(this.seed);
    const noise = new Float32Array(this.cells);
    for (let i = 0; i < this.cells; i++) noise[i] = rng.next();
    this.device.queue.writeBuffer(this.noiseBuf, 0, noise.buffer);

    const pos = new Float32Array(this.particleCount * 4);
    const params = new Float32Array(this.particleCount * 4);
    const used = new Uint8Array(this.cells);
    const gridSpeed = this.gridWidth / 1280;
    const ps = parseParticleSpeeds(this.speedSpec, this.particleCount, this.seed);
    const baseVMax = (config.vMax ?? 24.0) * gridSpeed;
    const baseEase = config.ease ?? 0.3;
    let logSum = 0;

    for (let i = 0; i < this.particleCount; i++) {
      let c = rng.int(this.cells);
      while (used[c]) c = (c + 1) % this.cells;
      used[c] = 1;
      const py = Math.floor(c / this.gridWidth);
      const px = c % this.gridWidth;
      pos[4 * i] = py;
      pos[4 * i + 1] = px;
      pos[4 * i + 2] = py;
      pos[4 * i + 3] = px;

      params[4 * i] = baseVMax * ps[i];
      params[4 * i + 1] = baseEase * ps[i];
      params[4 * i + 2] = this.transport === "hilbert" ? 0 : rng.normal(0, 0.6);
      params[4 * i + 3] = rng.next(); // intrinsic per-particle greyscale seed in [0, 1)
      logSum += Math.log(ps[i]);
    }
    this.burstScale = Math.exp(logSum / Math.max(1, this.particleCount));

    this.device.queue.writeBuffer(this.posBuf, 0, pos.buffer);
    this.device.queue.writeBuffer(this.paramsBuf, 0, params.buffer);
    this.device.queue.writeBuffer(this.tgtBuf, 0, new Int32Array(this.particleCount).fill(-1));
    this.device.queue.writeBuffer(this.lostStateBuf, 0, new Float32Array(this.particleCount * 4));

    const selAb = new ArrayBuffer(16);
    const su32 = new Uint32Array(selAb);
    const sf32 = new Float32Array(selAb);
    su32[0] = this.cells;
    su32[1] = this.particleCount;
    sf32[2] = this.jitter;
    this.device.queue.writeBuffer(this.selectUniBuf, 0, selAb);
  }

  encodeStep(
    encoder: GPUCommandEncoder,
    t: number,
    frameIdx: number,
    fps: number,
    anchors: readonly ZoneAnchor[],
    options?: {
      allowLose?: boolean;
      loseRateScale?: number;
      signalGain?: number;
      bootReveal?: number;
      targetPull?: TargetPull | null;
      wormhole?: WormholeFlow | null;
      fountain?: readonly [number, number] | null;
      cameraInv?: AffineOp;
      closeBlend?: number;
      copyTelemetry?: boolean;
      targetView?: GPUTextureView;
      regime?: Regime;
      /** Draw the swarm quantum (superposition + shot noise). */
      quantum?: boolean;
      /** Per-anchor observation weight (aligned with `anchors`): 1 where a reticle was drawn. */
      observation?: readonly number[];
      /** Kick-locked swarm perturbation impulse on kick onset frames (0..1). */
      kickImpulse?: number;
      /** Display blur from focus hunting (Gaussian sigma, cells). */
      defocus?: number;
      /** Black snow ground level (darkens into the crisis). */
      snowGround?: number;
    },
  ): void {
    const allowLose = options?.allowLose ?? true;
    const loseRateScale = options?.loseRateScale ?? 1.0;
    const closeBlend = options?.closeBlend ?? 0.0;
    const useTracked = this.transport !== "hilbert" ? 1 : 0;
    const captureWhorl = this.transport === "tracked-curved" ? 1 : 0;

    let clearLost = 0;
    if (this.lostLeft > 0) {
      this.lostLeft--;
      if (this.lostLeft === 0) clearLost = 1;
    }

    let loseTrigger = 0;
    let losePickHash = 0;
    let loseRadius = 0;
    let loseBurst = 0;
    let loseSpin = 1;
    let loseFrames = 0;
    let shockY = this.gridHeight * 0.5;
    let shockX = this.gridWidth * 0.5;
    let shockNonce = 0;

    if (this.pendingShock) {
      const sh = this.pendingShock;
      this.pendingShock = null;
      this.shockCounter++;
      loseTrigger = 2;
      shockY = sh.cy;
      shockX = sh.cx;
      shockNonce = Math.imul(this.shockCounter, 2654435761) >>> 0;
      loseFrames = sh.frames;
      loseBurst = (30 / fps) * (this.gridHeight / 720) * Math.max(0.6, this.burstScale) * sh.strength;
      loseSpin = hnoise(this.seed, this.shockCounter, 801) < 0.5 ? -1 : 1;
      this.lostLeft = Math.max(this.lostLeft, sh.frames);
      clearLost = 0;
    } else if (
      allowLose &&
      this.lostLeft === 0 &&
      hnoise(this.seed, frameIdx, 501) <= (0.5 * loseRateScale) / fps
    ) {
      loseTrigger = 1;
      losePickHash = hnoise(this.seed, frameIdx, 502);
      loseRadius = (0.04 + 0.1 * hnoise(this.seed, frameIdx, 503)) * this.gridHeight;
      loseFrames = Math.max(
        2,
        Math.trunc((0.25 + 0.5 * hnoise(this.seed, frameIdx, 504)) * fps),
      );
      this.lostLeft = loseFrames;
      loseBurst = (30 / fps) * (this.gridHeight / 720) * this.burstScale;
      loseSpin = hnoise(this.seed, frameIdx, 505) < 0.5 ? -1 : 1;
    }

    for (let r = 0; r < 4; r++) {
      this.device.queue.writeBuffer(
        this.claimUniBufs[r],
        0,
        new Uint32Array([
          this.gridWidth,
          this.gridHeight,
          this.particleCount,
          useTracked,
          r,
          r === 0 ? clearLost : 0,
          frameIdx >>> 0,
          0,
        ]),
      );
    }

    // Update CompactUniforms with live loop phase t for warped Hilbert pairing
    const cmpAb = new ArrayBuffer(32);
    const cu32 = new Uint32Array(cmpAb);
    const cf32 = new Float32Array(cmpAb);
    cu32[0] = this.gridWidth;
    cu32[1] = this.gridHeight;
    cu32[2] = this.cells;
    cu32[3] = this.particleCount;
    cu32[4] = this.order;
    cf32[5] = t;
    this.device.queue.writeBuffer(this.compactUniBuf, 0, cmpAb);

    const anchorCount = Math.min(anchors.length, MAX_ANCHORS);
    const ancData = new Float32Array(MAX_ANCHORS * 4);
    for (let i = 0; i < anchorCount; i++) {
      ancData[4 * i] = anchors[i].chamberX ?? anchors[i].x;
      ancData[4 * i + 1] = anchors[i].chamberY ?? anchors[i].y;
      ancData[4 * i + 2] = anchors[i].chamberR ?? anchors[i].r;
      ancData[4 * i + 3] = options?.observation?.[i] ?? 0;
    }
    this.device.queue.writeBuffer(this.anchorsBuf, 0, ancData.buffer);

    const SHADE_CODES: Record<ShadeMode, number> = {
      "1bit": 0,
      particle: 1,
      "particle-fly": 2,
      "1bit-fly": 3,
      mono: 4,
      wide: 5,
      density: 6,
      "density-crisp": 7,
    };
    const OVERSCAN = CHAMBER_OVERSCAN;
    const aspect = this.gridWidth / this.gridHeight;
    const shadeCode = SHADE_CODES[this.shadeMode] ?? 6;
    const isDensity = shadeCode === 6 || shadeCode === 7 ? 1 : 0;
    const camInv = options?.cameraInv ?? {
      kind: "affine",
      m00: 1,
      m01: 0,
      m10: 0,
      m11: 1,
      tx: 0,
      ty: 0,
    };
    const dispAb = new ArrayBuffer(80);
    const dispU32 = new Uint32Array(dispAb);
    const dispF32 = new Float32Array(dispAb);
    dispU32[0] = this.gridWidth;
    dispU32[1] = this.gridHeight;
    dispU32[2] = isDensity;
    dispF32[3] = options?.signalGain ?? 1.0;
    dispF32[4] = camInv.m00;
    dispF32[5] = camInv.m01;
    dispF32[6] = camInv.tx;
    dispF32[7] = aspect;
    dispF32[8] = camInv.m10;
    dispF32[9] = camInv.m11;
    dispF32[10] = camInv.ty;
    dispF32[11] = OVERSCAN;
    dispF32[12] = options?.quantum ? QUANTUM_SHOT_PHOTONS * (options?.regime?.shot ?? 1.0) : 0;
    dispU32[13] = frameIdx >>> 0;
    // Optics: focus-hunt blur and black snow (display-only)
    dispF32[16] = options?.defocus ?? 0;
    dispF32[17] = options?.regime?.snow ?? 0;
    dispF32[18] = options?.snowGround ?? SNOW_GROUND;
    dispF32[19] = SNOW_INK;
    this.device.queue.writeBuffer(this.displayUniBuf, 0, dispAb);

    const toGridY = (chY: number) => ((chY - 0.5) / OVERSCAN + 0.5) * this.gridHeight;
    const toGridX = (chX: number) => ((chX / aspect - 0.5) / OVERSCAN + 0.5) * this.gridWidth;

    const stepAb = new ArrayBuffer(160);
    const u32 = new Uint32Array(stepAb);
    const f32 = new Float32Array(stepAb);
    u32[0] = this.gridWidth;
    u32[1] = this.gridHeight;
    u32[2] = this.particleCount;
    u32[3] = useTracked;
    u32[4] = captureWhorl;
    u32[5] = anchorCount;
    u32[6] = loseTrigger;
    u32[7] = this.seed >>> 0;
    f32[8] = t;
    f32[9] = this.vMin;
    f32[10] = this.whorl * (options?.regime?.whorl ?? 1.0);
    f32[11] = closeBlend;
    f32[12] = losePickHash;
    f32[13] = loseRadius;
    f32[14] = loseBurst;
    f32[15] = loseSpin;
    u32[16] = shadeCode;
    f32[17] = shockY;
    f32[18] = shockX;
    u32[19] = shockNonce;
    f32[20] = loseFrames;
    f32[21] = options?.bootReveal ?? 1.0;
    const pull = options?.targetPull ?? null;
    f32[22] = pull ? toGridY(pull.y) : 0.0;
    f32[23] = pull ? toGridX(pull.x) : 0.0;
    f32[24] = pull ? pull.strength : 0.0;
    f32[25] = OVERSCAN;
    const wh = options?.wormhole ?? null;
    f32[26] = wh ? toGridY(wh.y) : 0.0;
    f32[27] = wh ? toGridX(wh.x) : 0.0;
    f32[28] = wh ? wh.zoomRatio : 1.0;
    f32[29] = wh ? wh.rotDelta : 0.0;
    f32[30] = wh ? toGridY(wh.prevY) : 0.0;
    f32[31] = wh ? toGridX(wh.prevX) : 0.0;
    u32[32] = wh && wh.kind === "carry" ? 1 : 0;
    const fountain = options?.fountain ?? null;
    u32[34] = fountain ? 1 : 0;
    f32[35] = fountain ? toGridY(fountain[1]) : 0.0;
    f32[36] = fountain ? toGridX(fountain[0]) : 0.0;
    f32[37] = options?.regime?.speed ?? 1.0;
    f32[38] = options?.quantum ? QUANTUM_SMEAR_CELLS * (options?.regime?.smear ?? 1.0) : 0;
    f32[39] = (options?.kickImpulse ?? 0) * KICK_SWARM_CELLS * (this.gridHeight / 720);
    this.device.queue.writeBuffer(this.stepUniBuf, 0, stepAb);

    const wgCells = Math.ceil(this.cells / 256);
    const wgParts = Math.ceil(this.particleCount / 256);

    const cp = encoder.beginComputePass();

    // 1. Histogram top-N selection (build_hist processes 1024 cells per workgroup via L1 shared hist)
    cp.setPipeline(this.pClearHist);
    cp.setBindGroup(0, this.bgSelect);
    cp.dispatchWorkgroups(Math.ceil(2048 / 256));

    cp.setPipeline(this.pBuildHist);
    cp.dispatchWorkgroups(Math.ceil(this.cells / 1024));

    cp.setPipeline(this.pFindCutoff);
    cp.dispatchWorkgroups(1);

    cp.setPipeline(this.pMarkWanted);
    cp.dispatchWorkgroups(wgCells);

    // 2. Classify surviving / far-held / parked particles
    cp.setPipeline(this.pClassify);
    cp.setBindGroup(0, this.bgClaims[0]);
    cp.dispatchWorkgroups(wgParts);

    // 3. Parallel atomic local-claim rings
    if (useTracked) {
      cp.setPipeline(this.pClaimVis);
      for (let r = 0; r < 4; r++) {
        cp.setBindGroup(0, this.bgClaims[r]);
        cp.dispatchWorkgroups(wgParts);
      }
      cp.setPipeline(this.pClaimPark);
      for (let r = 0; r < 4; r++) {
        cp.setBindGroup(0, this.bgClaims[r]);
        cp.dispatchWorkgroups(wgParts);
      }
    }

    // 4. Compact leftover idle & free, GPU radix sort, pair
    cp.setPipeline(this.pCompactIdle);
    cp.setBindGroup(0, this.bgCompactIdle);
    cp.dispatchWorkgroups(wgParts);

    cp.setPipeline(this.pCompactFree);
    cp.setBindGroup(0, this.bgCompactFree);
    cp.dispatchWorkgroups(wgCells);

    for (const bgs of [this.bgRadixIdle, this.bgRadixFree]) {
      for (let pass = 0; pass < 6; pass++) {
        cp.setBindGroup(0, bgs[pass]);
        cp.setPipeline(this.pRadixHist);
        cp.dispatchWorkgroups(this.numRadixBlocks);
        cp.setPipeline(this.pRadixScan);
        cp.dispatchWorkgroups(1);
        cp.setPipeline(this.pRadixScatter);
        cp.dispatchWorkgroups(this.numRadixBlocks);
      }
    }

    cp.setPipeline(this.pPair);
    cp.setBindGroup(0, this.bgPair);
    cp.dispatchWorkgroups(wgParts);

    // 5. Clear display + telemetry, optional tracking-loss burst, step + scatter
    cp.setBindGroup(0, this.bgStep);
    cp.setPipeline(this.pClearDisplay);
    cp.dispatchWorkgroups(wgCells);

    if (loseTrigger) {
      cp.setPipeline(this.pPickLose);
      cp.dispatchWorkgroups(1);
      cp.setPipeline(this.pApplyLose);
      cp.dispatchWorkgroups(wgParts);
    }

    cp.setPipeline(this.pStepScatter);
    cp.dispatchWorkgroups(wgParts);

    cp.end();

    if (options?.copyTelemetry) {
      const dst = this.telemetryReadBufs[this.readBufToggle];
      if (dst.mapState === "unmapped") {
        encoder.copyBufferToBuffer(this.telemetryBuf, 0, dst, 0, TELEMETRY_BYTES);
      }
    }

    if (options?.targetView) {
      const rp = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: options.targetView,
            clearValue: { r: 0, g: 0, b: 0, a: 1 },
            loadOp: "clear",
            storeOp: "store",
          },
        ],
      });
      rp.setPipeline(this.displayPipeline);
      rp.setBindGroup(0, this.bgDisplay);
      rp.draw(3);
      rp.end();
    }
  }

  pollTelemetryAsync(anchors: readonly ZoneAnchor[], block: number): SwarmTelemetry {
    const idx = this.readBufToggle;
    const buf = this.telemetryReadBufs[idx];
    if (!this.mapInFlight && buf.mapState === "unmapped") {
      this.mapInFlight = true;
      this.readBufToggle = 1 - idx;
      const ancCopy = anchors.slice(0, MAX_ANCHORS);
      buf
        .mapAsync(GPUMapMode.READ)
        .then(() => {
          const data = new Uint32Array(buf.getMappedRange());
          this.lastTelemetry = this.decodeTelemetry(data, ancCopy, block);
          buf.unmap();
          this.mapInFlight = false;
        })
        .catch(() => {
          this.mapInFlight = false;
        });
    }
    return this.lastTelemetry;
  }

  async readTelemetrySync(
    anchors: readonly ZoneAnchor[],
    block: number,
  ): Promise<SwarmTelemetry> {
    const buf = this.telemetryReadBufs[this.readBufToggle];
    await buf.mapAsync(GPUMapMode.READ);
    const data = new Uint32Array(buf.getMappedRange());
    const parsed = this.decodeTelemetry(data, anchors.slice(0, MAX_ANCHORS), block);
    buf.unmap();
    this.lastTelemetry = parsed;
    return parsed;
  }

  private decodeTelemetry(
    data: Uint32Array,
    anchors: readonly ZoneAnchor[],
    block: number,
  ): SwarmTelemetry {
    const vis = data[0];
    const fly = data[1];
    const moved = data[2];
    const fluxFixed = data[3];
    const flux = moved > 0 ? (fluxFixed / 1000 / moved) * block : 0;
    const gh = this.gridHeight;
    const zones: ZoneMeasurement[] = anchors.map((anchor, i) => {
      const resolved = data[4 + i];
      const flying = data[36 + i];
      return {
        anchor,
        resolved,
        coverage: resolved / (Math.PI * (anchor.r * gh) * (anchor.r * gh) || 1),
        flying,
      };
    });
    const cWeight = data[78];
    const aspect = this.gridWidth / this.gridHeight;
    const centroid: [number, number] | undefined =
      cWeight > 0
        ? [
            (data[76] / (256 * cWeight) - 0.5) * CHAMBER_OVERSCAN * aspect + 0.5 * aspect,
            (data[77] / (256 * cWeight) - 0.5) * CHAMBER_OVERSCAN + 0.5,
          ]
        : undefined;
    this.telemetrySeq++;
    return {
      total: this.particleCount,
      visible: vis,
      flying: fly,
      parked: Math.max(0, this.particleCount - vis - fly),
      flux,
      zones,
      centroid,
      seq: this.telemetrySeq,
      diag: {
        tgtNeg: data[72],
        lost: data[73],
        oob: data[74],
        darkTgt: data[75],
      },
    };
  }

  async snapshotState(): Promise<{ pos: Float32Array; vis: Uint8Array }> {
    const n = this.particleCount;
    const posRead = this.device.createBuffer({
      size: n * 16,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    const tgtRead = this.device.createBuffer({
      size: n * 4,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    const prioRead = this.device.createBuffer({
      size: this.cells * 4,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    const enc = this.device.createCommandEncoder();
    enc.copyBufferToBuffer(this.posBuf, 0, posRead, 0, n * 16);
    enc.copyBufferToBuffer(this.tgtBuf, 0, tgtRead, 0, n * 4);
    enc.copyBufferToBuffer(this.prioBuffer, 0, prioRead, 0, this.cells * 4);
    this.device.queue.submit([enc.finish()]);

    await Promise.all([
      posRead.mapAsync(GPUMapMode.READ),
      tgtRead.mapAsync(GPUMapMode.READ),
      prioRead.mapAsync(GPUMapMode.READ),
    ]);
    const pos4 = new Float32Array(posRead.getMappedRange()).slice();
    const tgt = new Int32Array(tgtRead.getMappedRange()).slice();
    const prio = new Float32Array(prioRead.getMappedRange()).slice();
    posRead.unmap();
    tgtRead.unmap();
    prioRead.unmap();
    posRead.destroy();
    tgtRead.destroy();
    prioRead.destroy();

    const pos = new Float32Array(n * 2);
    const vis = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const py = pos4[4 * i];
      const px = pos4[4 * i + 1];
      pos[2 * i] = py;
      pos[2 * i + 1] = px;
      const c = tgt[i];
      if (c >= 0 && prio[c] > VISIBLE) {
        const ty = Math.floor(c / this.gridWidth);
        const tx = c % this.gridWidth;
        if (Math.hypot(ty - py, tx - px) < 0.5) {
          vis[i] = 1;
        }
      }
    }
    return { pos, vis };
  }

  async prepareLoopClose(startState: { pos: Float32Array; vis: Uint8Array }): Promise<void> {
    const now = await this.snapshotState();
    const match = closeLoopMatch(
      now.pos,
      now.vis,
      startState.pos,
      startState.vis,
      this.gridWidth,
      this.gridHeight,
    );
    // Write updated vec4f (current pos in xy, matched start pos in zw)
    const pos4 = new Float32Array(this.particleCount * 4);
    for (let i = 0; i < this.particleCount; i++) {
      const j = match[i];
      pos4[4 * i] = now.pos[2 * i];
      pos4[4 * i + 1] = now.pos[2 * i + 1];
      pos4[4 * i + 2] = startState.pos[2 * j];
      pos4[4 * i + 3] = startState.pos[2 * j + 1];
    }
    this.device.queue.writeBuffer(this.posBuf, 0, pos4.buffer);
  }

  dispose(): void {
    this.noiseBuf.destroy();
    this.hcellBuf.destroy();
    this.histBuf.destroy();
    this.cutBuf.destroy();
    this.wantedBuf.destroy();
    this.cellHolderBuf.destroy();
    this.posBuf.destroy();
    this.tgtBuf.destroy();
    this.lostStateBuf.destroy();
    this.paramsBuf.destroy();
    this.wasParkedBuf.destroy();
    this.idleKeyA.destroy();
    this.idleKeyB.destroy();
    this.idleValA.destroy();
    this.idleValB.destroy();
    this.freeKeyA.destroy();
    this.freeKeyB.destroy();
    this.freeValA.destroy();
    this.freeValB.destroy();
    this.blockHistBuf.destroy();
    this.displayGridBuf.destroy();
    this.telemetryBuf.destroy();
    this.telemetryReadBufs[0].destroy();
    this.telemetryReadBufs[1].destroy();
    this.anchorsBuf.destroy();
    this.selectUniBuf.destroy();
    for (const b of this.claimUniBufs) b.destroy();
    this.compactUniBuf.destroy();
    for (const b of this.radixUniBufsIdle) b.destroy();
    for (const b of this.radixUniBufsFree) b.destroy();
    this.pairUniBuf.destroy();
    this.stepUniBuf.destroy();
    this.displayUniBuf.destroy();
  }
}
