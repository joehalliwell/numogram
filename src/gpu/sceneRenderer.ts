/** WebGPU Scene + Glow/Priority Renderer for BloomScene. */

import { BloomScene } from "../core/bloom";
import { SeededRng, travel, wave } from "../core/anim";
import { SYZYGIES, ZONES, current, syzygyKey } from "../core/model";
import { ramp } from "../core/droste";
import type { SceneFrame, Vec2, XfOp } from "../core/types";
import {
  VERTEX_STRIDE,
  VertexBuilder,
  type WholeGeometry,
  buildStampGeometry,
  buildStemTemplate,
  buildWholeGeometry,
} from "./geometry";
import sceneWgsl from "./shaders/scene.wgsl?raw";
import {
  POST_BLUR_WGSL,
  POST_COMBINE_WGSL,
  POST_DOWNSAMPLE_WGSL,
} from "./shaders/postShaders";
import { AMBER, PALE } from "../config";

const MAX_WHOLES = 128;
const MAX_SPROUTS = 4096;
const MAX_DYNAMIC_VERTS = 196608;
const WHOLE_XF_FLOATS = 4 + 4 * 12; // 52 floats = 208 bytes per WholeXf
const SPROUT_INST_FLOATS = 20; // 80 bytes per SproutInstance
const DRAW_STYLE_BYTES = 256; // uniform alignment stride for dynamic offsets
const MAX_DRAW_CALLS = 8192;

interface FlowSpec {
  readonly cycles: number;
  readonly offs: readonly number[];
  readonly lats: readonly number[];
}

export class WebGpuSceneRenderer {
  public readonly gridWidth: number;
  public readonly gridHeight: number;
  public readonly prioBuffer: GPUBuffer;

  private readonly device: GPUDevice;
  private readonly sceneTex: GPUTexture;
  private readonly sceneView: GPUTextureView;

  // Scene pipelines
  private readonly wholePipeline: GPURenderPipeline;
  private readonly stemPipeline: GPURenderPipeline;
  private readonly stampPipeline: GPURenderPipeline;
  private readonly frameUniformBuf: GPUBuffer;
  private readonly wholeXfBuf: GPUBuffer;
  private readonly styleBuf: GPUBuffer;
  private readonly sproutInstBuf: GPUBuffer;
  private readonly stemTemplateBuf: GPUBuffer;
  private readonly stemTemplateCount: number;
  private readonly stemPassGlowBuf: GPUBuffer;
  private readonly stemPassCoreBuf: GPUBuffer;
  private readonly dynVertBuf: GPUBuffer;

  private readonly frameBindGroup: GPUBindGroup;
  private readonly styleBindGroup: GPUBindGroup;
  private readonly stemGlowBindGroup: GPUBindGroup;
  private readonly stemCoreBindGroup: GPUBindGroup;

  // Per-aspect static geometry
  private cachedAspect = -1;
  private cachedSeed = -1;
  private wholeGeom!: WholeGeometry;
  private wholeVertBuf: GPUBuffer | null = null;
  private stampVertBuf: GPUBuffer | null = null;
  private stampBaseRange = { offset: 0, count: 0 };
  private stampMidRange = { offset: 0, count: 0 };
  private stampGateRange = { offset: 0, count: 0 };
  private flowSpecs = new Map<string, FlowSpec>();

  // Post-processing pipelines & buffers
  private readonly k: number;
  private readonly wk: number;
  private readonly hk: number;
  private readonly downPipeline: GPUComputePipeline;
  private readonly blurHPipeline: GPUComputePipeline;
  private readonly blurVPipeline: GPUComputePipeline;
  private readonly combinePipeline: GPUComputePipeline;

  private readonly postUniformDown: GPUBuffer;
  private readonly postUniformR1: GPUBuffer;
  private readonly postUniformR2: GPUBuffer;
  private readonly postUniformCombine: GPUBuffer;
  private readonly smallBuf: GPUBuffer;
  private readonly blurTmpBuf: GPUBuffer;
  private readonly blurTightBuf: GPUBuffer;
  private readonly blurWideBuf: GPUBuffer;

  private readonly bgDown: GPUBindGroup;
  private readonly bgBlurR1H1: GPUBindGroup;
  private readonly bgBlurR1V1: GPUBindGroup;
  private readonly bgBlurR2H1: GPUBindGroup;
  private readonly bgBlurR2V1: GPUBindGroup;
  private readonly bgBlurR2H2: GPUBindGroup;
  private readonly bgBlurR2V2: GPUBindGroup;
  private readonly bgCombine: GPUBindGroup;

  // CPU staging arrays
  private readonly wholeXfData = new Float32Array(MAX_WHOLES * WHOLE_XF_FLOATS);
  private readonly sproutInstData = new Float32Array(MAX_SPROUTS * SPROUT_INST_FLOATS);
  private readonly styleStaging = new ArrayBuffer(MAX_DRAW_CALLS * DRAW_STYLE_BYTES);

  constructor(device: GPUDevice, gridWidth: number, gridHeight: number) {
    this.device = device;
    this.gridWidth = gridWidth;
    this.gridHeight = gridHeight;

    this.sceneTex = device.createTexture({
      size: [gridWidth, gridHeight],
      format: "rgba8unorm",
      usage:
        GPUTextureUsage.RENDER_ATTACHMENT |
        GPUTextureUsage.TEXTURE_BINDING |
        GPUTextureUsage.COPY_SRC,
    });
    this.sceneView = this.sceneTex.createView();

    this.prioBuffer = device.createBuffer({
      size: gridWidth * gridHeight * 4,
      usage:
        GPUBufferUsage.STORAGE |
        GPUBufferUsage.COPY_SRC |
        GPUBufferUsage.COPY_DST,
    });

    const sceneMod = device.createShaderModule({ code: sceneWgsl });

    const frameBgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } },
        { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: "read-only-storage" } },
      ],
    });
    const styleBgl = device.createBindGroupLayout({
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
          buffer: { type: "uniform", hasDynamicOffset: true },
        },
      ],
    });
    const sproutBgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: "read-only-storage" } },
        { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: "uniform" } },
      ],
    });

    const blendState: GPUBlendState = {
      color: {
        srcFactor: "one",
        dstFactor: "one-minus-src-alpha",
        operation: "add",
      },
      alpha: {
        srcFactor: "one",
        dstFactor: "one-minus-src-alpha",
        operation: "add",
      },
    };

    const wholeVertexLayout: GPUVertexBufferLayout = {
      arrayStride: VERTEX_STRIDE,
      attributes: [
        { shaderLocation: 0, offset: 0, format: "float32x2" },
        { shaderLocation: 1, offset: 8, format: "float32x2" },
        { shaderLocation: 2, offset: 16, format: "float32x2" },
        { shaderLocation: 3, offset: 24, format: "float32x2" },
      ],
    };

    this.wholePipeline = device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [frameBgl, styleBgl] }),
      vertex: { module: sceneMod, entryPoint: "vs_whole", buffers: [wholeVertexLayout] },
      fragment: {
        module: sceneMod,
        entryPoint: "fs_scene",
        targets: [{ format: "rgba8unorm", blend: blendState }],
      },
      primitive: { topology: "triangle-list" },
    });

    this.stemPipeline = device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [frameBgl, sproutBgl] }),
      vertex: {
        module: sceneMod,
        entryPoint: "vs_stem",
        buffers: [
          {
            arrayStride: 8,
            attributes: [{ shaderLocation: 0, offset: 0, format: "float32x2" }],
          },
        ],
      },
      fragment: {
        module: sceneMod,
        entryPoint: "fs_scene",
        targets: [{ format: "rgba8unorm", blend: blendState }],
      },
      primitive: { topology: "triangle-list" },
    });

    this.stampPipeline = device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [frameBgl, sproutBgl] }),
      vertex: { module: sceneMod, entryPoint: "vs_stamp", buffers: [wholeVertexLayout] },
      fragment: {
        module: sceneMod,
        entryPoint: "fs_scene",
        targets: [{ format: "rgba8unorm", blend: blendState }],
      },
      primitive: { topology: "triangle-list" },
    });

    this.frameUniformBuf = device.createBuffer({
      size: 48,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.wholeXfBuf = device.createBuffer({
      size: this.wholeXfData.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.styleBuf = device.createBuffer({
      size: this.styleStaging.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.sproutInstBuf = device.createBuffer({
      size: this.sproutInstData.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.dynVertBuf = device.createBuffer({
      size: MAX_DYNAMIC_VERTS * VERTEX_STRIDE,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });

    const stemTpl = buildStemTemplate(13);
    this.stemTemplateCount = stemTpl.vertexCount;
    this.stemTemplateBuf = device.createBuffer({
      size: stemTpl.vertices.byteLength,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(this.stemTemplateBuf, 0, stemTpl.vertices.buffer);

    this.stemPassGlowBuf = device.createBuffer({
      size: 16,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.stemPassCoreBuf = device.createBuffer({
      size: 16,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(this.stemPassGlowBuf, 0, new Float32Array([1.0, 0.32, 0.0, 0.0]));
    device.queue.writeBuffer(this.stemPassCoreBuf, 0, new Float32Array([0.38, 0.95, 1.0, 0.0]));

    this.frameBindGroup = device.createBindGroup({
      layout: frameBgl,
      entries: [
        { binding: 0, resource: { buffer: this.frameUniformBuf } },
        { binding: 1, resource: { buffer: this.wholeXfBuf } },
      ],
    });
    this.styleBindGroup = device.createBindGroup({
      layout: styleBgl,
      entries: [{ binding: 0, resource: { buffer: this.styleBuf, size: 64 } }],
    });
    this.stemGlowBindGroup = device.createBindGroup({
      layout: sproutBgl,
      entries: [
        { binding: 0, resource: { buffer: this.sproutInstBuf } },
        { binding: 1, resource: { buffer: this.stemPassGlowBuf } },
      ],
    });
    this.stemCoreBindGroup = device.createBindGroup({
      layout: sproutBgl,
      entries: [
        { binding: 0, resource: { buffer: this.sproutInstBuf } },
        { binding: 1, resource: { buffer: this.stemPassCoreBuf } },
      ],
    });

    // Post-processing pipeline
    this.k = gridHeight >= 360 ? 4 : 2;
    this.wk = Math.max(1, Math.floor(gridWidth / this.k));
    this.hk = Math.max(1, Math.floor(gridHeight / this.k));

    const downMod = device.createShaderModule({ code: POST_DOWNSAMPLE_WGSL });
    const blurMod = device.createShaderModule({ code: POST_BLUR_WGSL });
    const combineMod = device.createShaderModule({ code: POST_COMBINE_WGSL });
    this.downPipeline = device.createComputePipeline({
      layout: "auto",
      compute: { module: downMod, entryPoint: "downsample_4x" },
    });
    this.blurHPipeline = device.createComputePipeline({
      layout: "auto",
      compute: { module: blurMod, entryPoint: "blur_h" },
    });
    this.blurVPipeline = device.createComputePipeline({
      layout: "auto",
      compute: { module: blurMod, entryPoint: "blur_v" },
    });
    this.combinePipeline = device.createComputePipeline({
      layout: "auto",
      compute: { module: combineMod, entryPoint: "combine_prio" },
    });

    const smallBytes = this.wk * this.hk * 16;
    const mkStorage = () =>
      device.createBuffer({
        size: smallBytes,
        usage: GPUBufferUsage.STORAGE,
      });
    this.smallBuf = mkStorage();
    this.blurTmpBuf = mkStorage();
    this.blurTightBuf = mkStorage();
    this.blurWideBuf = mkStorage();

    const r1 = 1; // crisp ±4px tight halo so 10px syzygy moats & zone interiors never blur into blobs
    const r2 = Math.max(4, Math.floor(this.wk / 40));

    const mkPostUniform = (radius: number, gain = 1.0) => {
      const buf = device.createBuffer({
        size: 48,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      this.writePostUniform(buf, radius, gain);
      return buf;
    };
    this.postUniformDown = mkPostUniform(1, 1.0);
    this.postUniformR1 = mkPostUniform(r1, 1.0);
    this.postUniformR2 = mkPostUniform(r2, 1.0);
    this.postUniformCombine = mkPostUniform(1, 1.0);

    this.bgDown = device.createBindGroup({
      layout: this.downPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.postUniformDown } },
        { binding: 1, resource: this.sceneView },
        { binding: 2, resource: { buffer: this.smallBuf } },
      ],
    });

    const mkBlurBg = (
      pipe: GPUComputePipeline,
      uni: GPUBuffer,
      inBuf: GPUBuffer,
      outBuf: GPUBuffer,
    ) =>
      device.createBindGroup({
        layout: pipe.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: uni } },
          { binding: 1, resource: { buffer: inBuf } },
          { binding: 2, resource: { buffer: outBuf } },
        ],
      });

    // 1 pass for tight blur (small -> tmp -> tight)
    this.bgBlurR1H1 = mkBlurBg(this.blurHPipeline, this.postUniformR1, this.smallBuf, this.blurTmpBuf);
    this.bgBlurR1V1 = mkBlurBg(this.blurVPipeline, this.postUniformR1, this.blurTmpBuf, this.blurTightBuf);

    // 2 passes for wide blur (small -> tmp -> wide -> tmp -> wide)
    this.bgBlurR2H1 = mkBlurBg(this.blurHPipeline, this.postUniformR2, this.smallBuf, this.blurTmpBuf);
    this.bgBlurR2V1 = mkBlurBg(this.blurVPipeline, this.postUniformR2, this.blurTmpBuf, this.blurWideBuf);
    this.bgBlurR2H2 = mkBlurBg(this.blurHPipeline, this.postUniformR2, this.blurWideBuf, this.blurTmpBuf);
    this.bgBlurR2V2 = mkBlurBg(this.blurVPipeline, this.postUniformR2, this.blurTmpBuf, this.blurWideBuf);

    this.bgCombine = device.createBindGroup({
      layout: this.combinePipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.postUniformCombine } },
        { binding: 1, resource: this.sceneView },
        { binding: 2, resource: { buffer: this.blurTightBuf } },
        { binding: 3, resource: { buffer: this.blurWideBuf } },
        { binding: 4, resource: { buffer: this.prioBuffer } },
      ],
    });
  }

  private writePostUniform(buf: GPUBuffer, radius: number, gain: number): void {
    const ab = new ArrayBuffer(48);
    const u32 = new Uint32Array(ab);
    const f32 = new Float32Array(ab);
    u32[0] = this.gridWidth;
    u32[1] = this.gridHeight;
    u32[2] = this.wk;
    u32[3] = this.hk;
    u32[4] = this.k;
    u32[5] = radius;
    f32[6] = 0.42; // tight swarm bloom weight so syzygy interiors & fine moats stay razor-sharp
    f32[7] = gain;
    f32[8] = 0.06; // background floor
    this.device.queue.writeBuffer(buf, 0, ab);
  }

  private ensureGeometry(scene: BloomScene, aspect: number): void {
    if (Math.abs(aspect - this.cachedAspect) < 1e-5 && scene.seed === this.cachedSeed) {
      return;
    }
    this.cachedAspect = aspect;
    this.cachedSeed = scene.seed;
    const { lay, zoom, stamp } = scene.getLayout(aspect);

    this.wholeGeom = buildWholeGeometry(lay, zoom.lensR);
    this.wholeVertBuf?.destroy();
    this.wholeVertBuf = this.device.createBuffer({
      size: this.wholeGeom.vertices.byteLength,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    this.device.queue.writeBuffer(this.wholeVertBuf, 0, this.wholeGeom.vertices.buffer);

    const st = buildStampGeometry(stamp);
    this.stampBaseRange = st.baseRange;
    this.stampMidRange = st.midRange;
    this.stampGateRange = st.gateRange;
    this.stampVertBuf?.destroy();
    this.stampVertBuf = this.device.createBuffer({
      size: st.vertices.byteLength,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    this.device.queue.writeBuffer(this.stampVertBuf, 0, st.vertices.buffer);

    this.flowSpecs.clear();
    const rng = new SeededRng(scene.seed);
    for (const s of SYZYGIES) {
      const key = syzygyKey(s);
      const path = lay.currents.get(key)!;
      const count = 10 + 4 * current(s);
      const cycles = Math.max(3, Math.round(4.0 / path.length));
      const offs = Array.from({ length: count }, () => rng.next());
      const lats = Array.from({ length: count }, () => rng.uniform(-0.8, 0.8));
      this.flowSpecs.set(key, { cycles, offs, lats });
    }
  }

  private packWholeXfs(frame: SceneFrame): void {
    const count = Math.min(frame.wholes.length, MAX_WHOLES);
    const f32 = this.wholeXfData;
    const u32 = new Uint32Array(f32.buffer);
    for (let i = 0; i < count; i++) {
      const base = i * WHOLE_XF_FLOATS;
      const ops: readonly XfOp[] = frame.wholes[i].ops;
      const opCount = Math.min(4, ops.length);
      u32[base] = opCount;
      for (let j = 0; j < opCount; j++) {
        const ob = base + 4 + j * 12;
        const op = ops[j];
        if (op.kind === "affine") {
          u32[ob] = 0;
          f32[ob + 4] = op.m00;
          f32[ob + 5] = op.m01;
          f32[ob + 6] = op.tx;
          f32[ob + 7] = 0;
          f32[ob + 8] = op.m10;
          f32[ob + 9] = op.m11;
          f32[ob + 10] = op.ty;
          f32[ob + 11] = 0;
        } else {
          u32[ob] = 1;
          f32[ob + 4] = op.cx;
          f32[ob + 5] = op.cy;
          f32[ob + 6] = op.qx;
          f32[ob + 7] = op.qy;
          f32[ob + 8] = op.s;
          f32[ob + 9] = Number.isFinite(op.lam) ? op.lam : 1e6;
          f32[ob + 10] = Number.isFinite(op.lam) ? 0.0 : 1.0;
          f32[ob + 11] = 0;
        }
      }
    }
    this.device.queue.writeBuffer(
      this.wholeXfBuf,
      0,
      f32.buffer,
      0,
      count * WHOLE_XF_FLOATS * 4,
    );
  }

  private packSprouts(frame: SceneFrame): number {
    const count = Math.min(frame.sprouts.length, MAX_SPROUTS);
    const f32 = this.sproutInstData;
    const u32 = new Uint32Array(f32.buffer);
    for (let i = 0; i < count; i++) {
      const sp = frame.sprouts[i];
      const b = i * SPROUT_INST_FLOATS;
      u32[b] = Math.min(sp.wholeIndex, MAX_WHOLES - 1);
      u32[b + 1] = sp.zone;
      u32[b + 2] = sp.detail ? 1 : 0;
      u32[b + 3] = 0;
      f32[b + 4] = sp.cx;
      f32[b + 5] = sp.cy;
      f32[b + 6] = sp.radius;
      f32[b + 7] = sp.angle;
      f32[b + 8] = sp.alpha;
      f32[b + 9] = sp.pop;
      f32[b + 10] = sp.stemGrow;
      f32[b + 11] = sp.screenR;
      f32[b + 12] = sp.stemOriginX;
      f32[b + 13] = sp.stemOriginY;
      f32[b + 14] = sp.stemCtrlX;
      f32[b + 15] = sp.stemCtrlY;
      f32[b + 16] = sp.stemEndX;
      f32[b + 17] = sp.stemEndY;
      f32[b + 18] = 0;
      f32[b + 19] = 0;
    }
    if (count > 0) {
      this.device.queue.writeBuffer(
        this.sproutInstBuf,
        0,
        f32.buffer,
        0,
        count * SPROUT_INST_FLOATS * 4,
      );
    }
    return count;
  }

  encode(encoder: GPUCommandEncoder, scene: BloomScene, frame: SceneFrame): void {
    this.ensureGeometry(scene, frame.aspect);
    const { lay, zoom, demonPaths } = scene.getLayout(frame.aspect);

    // 140 BPM beat-locked marching ants (56 cycles/48s = 1 clump period every 2 beats)
    this.device.queue.writeBuffer(
      this.frameUniformBuf,
      0,
      new Float32Array([
        frame.aspect,
        frame.t,
        travel(frame.t, 56),
        this.gridHeight,
        // Post-landing acquisition front (chamber space); radius 1e6 = whole diagram tracked
        frame.acquire?.x ?? 0,
        frame.acquire?.y ?? 0,
        frame.acquire?.r ?? 1e6,
        frame.acquire?.soft ?? 1,
        frame.acquire?.gain ?? 1,
        0,
        0,
        0,
      ]),
    );
    this.packWholeXfs(frame);
    const sproutCount = this.packSprouts(frame);

    // Build dynamic geometry for this frame (dust, ripples, flow dots, demon arcs, dial ticks)
    const dyn = new VertexBuilder();
    const wholeCalls: {
      isDyn: boolean;
      offset: number;
      count: number;
      styleIdx: number;
    }[][] = Array.from({ length: Math.min(frame.wholes.length, MAX_WHOLES) }, () => []);

    // Group contiguous sprout instance ranges by wholeIndex so each whole's sprouts draw right before that whole
    const sproutRanges = new Map<
      number,
      { first: number; count: number; hasMid: boolean; hasGates: boolean }
    >();
    for (let i = 0; i < sproutCount; i++) {
      const sp = frame.sprouts[i];
      const wi = Math.min(sp.wholeIndex, MAX_WHOLES - 1);
      const pxR = sp.screenR * this.gridHeight;
      const cur = sproutRanges.get(wi);
      if (!cur) {
        sproutRanges.set(wi, {
          first: i,
          count: 1,
          hasMid: pxR >= 5,
          hasGates: sp.detail && pxR > 40,
        });
      } else {
        cur.count++;
        if (pxR >= 5) cur.hasMid = true;
        if (sp.detail && pxR > 40) cur.hasGates = true;
      }
    }

    let styleIdx = 0;
    const pushStyle = (
      r: number,
      g: number,
      b: number,
      a: number,
      wholeIdx: number,
      mode: number,
      widthScale = 1.0,
      dashPeriod = 0.0,
      r2 = 0,
      g2 = 0,
      b2 = 0,
      a2 = 0,
    ): number => {
      const idx = Math.min(styleIdx++, MAX_DRAW_CALLS - 1);
      const byteOff = idx * DRAW_STYLE_BYTES;
      const f32 = new Float32Array(this.styleStaging, byteOff, 16);
      const u32 = new Uint32Array(this.styleStaging, byteOff, 16);
      f32[0] = r;
      f32[1] = g;
      f32[2] = b;
      f32[3] = Math.max(0, Math.min(1, a));
      f32[4] = r2;
      f32[5] = g2;
      f32[6] = b2;
      f32[7] = Math.max(0, Math.min(1, a2));
      u32[8] = wholeIdx;
      u32[9] = mode;
      f32[10] = widthScale;
      f32[11] = dashPeriod;
      return idx;
    };

    const drawStatic = (
      wi: number,
      range: { offset: number; count: number },
      sIdx: number,
    ) => {
      if (range.count > 0) {
        wholeCalls[wi].push({ isDyn: false, offset: range.offset, count: range.count, styleIdx: sIdx });
      }
    };

    // Dust (screen-space mode=4)
    const dustStart = dyn.vertexCount;
    for (const d of frame.dust) {
      dyn.addDisc(d.x, d.y, 0.0014, 6, 0, d.alpha);
    }
    const dustCount = dyn.vertexCount - dustStart;
    const dustStyle = pushStyle(AMBER[0], AMBER[1], AMBER[2], 0.14, 0, 4);

    // Pre-build calls for each WholeDraw
    const wholeCount = Math.min(frame.wholes.length, MAX_WHOLES);
    const wg = this.wholeGeom;
    const beatFrac = (frame.t * 112) % 1;
    const kickPulse = Math.pow(1.0 - beatFrac, 5);
    const hatPulse = Math.pow(1.0 - ((beatFrac + 0.5) % 1), 2.2);
    for (let wi = 0; wi < wholeCount; wi++) {
      const w = frame.wholes[wi];
      const alpha = w.alpha;
      const sigma = w.sigma;
      // During a target-zone anomaly, drain priority consistently from the calm chamber so the
      // fixed-budget swarm physically evacuates non-active clutter and concentrates into the active node.
      const chamberDrain = 1.0 - 0.88 * w.flareEnv;
      const calmAlpha = alpha * chamberDrain;

      // 1. Bridges (capsules + ripples)
      for (let si = 0; si < SYZYGIES.length; si++) {
        const s = SYZYGIES[si];
        const isDom = si === w.dominantIdx;
        const isCrossingPair =
          w.crossingSyzygetic &&
          w.crossingEnv > 0 &&
          ((s[0] === w.crossingPair[0] && s[1] === w.crossingPair[1]) ||
            (s[0] === w.crossingPair[1] && s[1] === w.crossingPair[0]));
        const surge = isCrossingPair ? 0.35 * w.crossingEnv : 0.0;
        const col = isDom || isCrossingPair ? PALE : AMBER;
        const breathe = wave(frame.t, 9, s[1] / 5);
        // Keep syzygy capsule interiors black at rest (only faint surge during active syzygetic crossings)
        // so the moat between capsule rim, zone rims, and traveling ripples stays razor-sharp.
        if (sigma >= 0.25 && surge > 0.01) {
          drawStatic(
            wi,
            wg.capsuleFills[si],
            pushStyle(col[0], col[1], col[2], calmAlpha * surge * 0.22, wi, 0),
          );
        }
        drawStatic(
          wi,
          wg.capsuleRims[si],
          pushStyle(
            col[0],
            col[1],
            col[2],
            calmAlpha * Math.min(0.85, 0.48 + 0.22 * breathe + (isDom ? 0.08 : 0) + surge + 0.14 * kickPulse),
            wi,
            0,
            Math.max(0.12, sigma) * (0.9 + surge * 0.7 + 0.16 * kickPulse),
          ),
        );

        const ripple = ramp(sigma, 0.15, 0.4);
        if (ripple > 0 && dyn.vertexCount < MAX_DYNAMIC_VERTS - 400) {
          const aPt = lay.pos[s[0]];
          const bPt = lay.pos[s[1]];
          const dx = bPt[0] - aPt[0];
          const dy = bPt[1] - aPt[1];
          const dLen = Math.hypot(dx, dy) || 1;
          const nx = -dy / dLen;
          const ny = dx / dLen;
          const rStart = dyn.vertexCount;
          // 3 well-spaced counter-propagating wavelets per direction (6 total, not 18 fused bars)
          for (let k = 0; k < 3; k++) {
            for (const [dir, ph] of [
              [1, 0.0],
              [-1, 0.5],
            ] as const) {
              let f = travel(frame.t, 3, k / 3 + ph);
              if (dir < 0) f = 1 - f;
              const px = aPt[0] + dx * f;
              const py = aPt[1] + dy * f;
              const hw = lay.r * 0.72 * Math.sin(Math.PI * f);
              if (hw < 0.002) continue;
              const p0: Vec2 = [px - nx * hw, py - ny * hw];
              const p1: Vec2 = [px + nx * hw, py + ny * hw];
              dyn.addPolyline([p0, p1], 0.001, 0, 1.0, false);
            }
          }
          wholeCalls[wi].push({
            isDyn: true,
            offset: rStart,
            count: dyn.vertexCount - rStart,
            styleIdx: pushStyle(PALE[0], PALE[1], PALE[2], calmAlpha * ripple * 0.44, wi, 0),
          });
        }
      }

      // 2. Gates (skip on tiny lens miniatures so internal Droste stays crisp filigree instead of solid mush)
      if (sigma >= 0.25) {
        for (let gIdx = 0; gIdx < 9; gIdx++) {
          const n = gIdx + 1;
          const flare = Math.pow(wave(frame.t, 1, n / 10 + 0.5), 24);
          const col = flare > 0.3 ? PALE : AMBER;
          const ga = calmAlpha * Math.min(1, 0.64 + 0.36 * flare + 0.22 * hatPulse);
          drawStatic(
            wi,
            wg.gatePaths[gIdx],
            pushStyle(col[0], col[1], col[2], ga, wi, 1, 1.25 + 0.8 * flare + 0.28 * hatPulse, 0.036),
          );
          drawStatic(
            wi,
            wg.gateArrows[gIdx],
            pushStyle(col[0], col[1], col[2], ga, wi, 0),
          );
          if (w.detail > 0) {
            drawStatic(
              wi,
              wg.gateBadgesFill[gIdx],
              pushStyle(0.08, 0.045, 0.015, calmAlpha * w.detail, wi, 0),
            );
            drawStatic(
              wi,
              wg.gateBadgesRim[gIdx],
              pushStyle(col[0], col[1], col[2], calmAlpha * w.detail * (0.8 + 0.2 * flare), wi, 0),
            );
          }
        }
      }

      // 3. Currents (bands + arrows + flow dots)
      for (let si = 0; si < SYZYGIES.length; si++) {
        const s = SYZYGIES[si];
        const isDom = si === w.dominantIdx;
        const flare = w.flareEnv * (w.currentFlare[si] ?? 0.0);
        const col = isDom || flare > 0.25 ? PALE : AMBER;
        const c = current(s);
        const curBaseAlpha = flare > 0.01 ? alpha : calmAlpha;
        const ca =
          curBaseAlpha *
          w.currentFade *
          Math.min(1.0, 0.6 + 0.25 * wave(frame.t, c) + (isDom ? 0.15 : 0) + 0.65 * flare);
        drawStatic(
          wi,
          wg.currentBands[si],
          pushStyle(col[0], col[1], col[2], ca, wi, 2, 1.0 + 1.15 * flare),
        );
        drawStatic(
          wi,
          wg.currentArrows[si],
          pushStyle(col[0], col[1], col[2], Math.min(1.0, ca * 0.95 + 0.2 * flare * w.currentFade), wi, 0),
        );
        if (w.detail > 0 && w.currentFade > 0.01 && dyn.vertexCount < MAX_DYNAMIC_VERTS - 800) {
          const key = syzygyKey(s);
          const path = lay.currents.get(key)!;
          const head = Math.min(0.45, (lay.r * 0.6) / path.length);
          const fs = this.flowSpecs.get(key)!;
          const fStart = dyn.vertexCount;
          for (let j = 0; j < fs.offs.length; j++) {
            const p = travel(frame.t, fs.cycles, fs.offs[j]) * (1 - head);
            const [px, py] = path.at(p);
            const [tx, ty] = path.tangent(p);
            const hw = (lay.r * (0.5 - 0.2 * p)) / 2;
            dyn.addDisc(
              px - ty * fs.lats[j] * hw,
              py + tx * fs.lats[j] * hw,
              0.0024 * (1 + 0.45 * flare),
              6,
              0,
              1.0,
            );
          }
          wholeCalls[wi].push({
            isDyn: true,
            offset: fStart,
            count: dyn.vertexCount - fStart,
            styleIdx: pushStyle(
              PALE[0],
              PALE[1],
              PALE[2],
              alpha * w.detail * w.currentFade * Math.min(1.0, 0.88 + 0.2 * flare),
              wi,
              0,
            ),
          });
        }
      }

      // 4. Active demon crossing arc
      if (w.crossingEnv > 0 && w.crossingProg > 0.01 && dyn.vertexCount < MAX_DYNAMIC_VERTS - 1200) {
        const dPath = demonPaths[w.crossingIdx];
        const pts = dPath.upto(w.crossingProg);
        const dStart = dyn.vertexCount;
        dyn.addPolyline(pts, w.crossingSyzygetic ? 0.0018 : 0.0012, 0, 1.0, false);
        wholeCalls[wi].push({
          isDyn: true,
          offset: dStart,
          count: dyn.vertexCount - dStart,
          styleIdx: pushStyle(PALE[0], PALE[1], PALE[2], alpha * w.crossingEnv * 0.9, wi, 0),
        });
      }

      // 5. Zone lenses (dark glass + rim + dial ticks + partner pointer)
      for (const z of ZONES) {
        const rs = w.zoneScreenR[z];
        if (rs < 0.0015) continue;
        const lum = w.zoneLums[z];
        const domPair = SYZYGIES[w.dominantIdx];
        const inDom = domPair && (z === domPair[0] || z === domPair[1]);
        const hotBoost = Math.max(0, Math.min(1, lum - 1.0));
        const rimCol = inDom || hotBoost > 0.15 ? PALE : AMBER;
        const zoneAlpha = hotBoost > 0.05 ? alpha : calmAlpha;

        // Keep lens glass strictly darker than prio floorVal (0.06) so zone interiors stay crisp & hollow
        drawStatic(
          wi,
          wg.lensGlass[z],
          pushStyle(
            0.02, 0.012, 0.004, alpha,
            wi, 3, 1.0, 0.0,
            0.052, 0.03, 0.01, alpha,
          ),
        );
        drawStatic(
          wi,
          wg.lensRim[z],
          pushStyle(
            rimCol[0],
            rimCol[1],
            rimCol[2],
            zoneAlpha * Math.min(1, lum),
            wi,
            0,
            0.85 + 0.45 * hotBoost,
          ),
        );
        drawStatic(
          wi,
          wg.lensPointers[z],
          pushStyle(PALE[0], PALE[1], PALE[2], zoneAlpha * Math.min(1, lum), wi, 0),
        );

        if (rs > 0.012 && dyn.vertexCount < MAX_DYNAMIC_VERTS - 300) {
          const [zx, zy] = lay.pos[z];
          const tickAlpha = zoneAlpha * ramp(rs, 0.012, 0.03);
          const spin = w.dialSpins[z];
          const tStart = dyn.vertexCount;
          for (let j = 0; j < 10; j++) {
            const ang = spin + (j * Math.PI * 2) / 10 - Math.PI / 2;
            const inner = zoom.lensR * (j === z ? 0.8 : 0.88);
            const outer = zoom.lensR * 0.97;
            dyn.addPolyline(
              [
                [zx + inner * Math.cos(ang), zy + inner * Math.sin(ang)],
                [zx + outer * Math.cos(ang), zy + outer * Math.sin(ang)],
              ],
              j === z ? 0.002 : 0.0012,
              0,
              1.0,
              false,
            );
          }
          wholeCalls[wi].push({
            isDyn: true,
            offset: tStart,
            count: dyn.vertexCount - tStart,
            styleIdx: pushStyle(AMBER[0], AMBER[1], AMBER[2], tickAlpha * 0.88, wi, 0),
          });
        }
      }
    }

    // Upload style buffer & dynamic vertices
    if (styleIdx > 0) {
      this.device.queue.writeBuffer(
        this.styleBuf,
        0,
        this.styleStaging,
        0,
        Math.min(styleIdx, MAX_DRAW_CALLS) * DRAW_STYLE_BYTES,
      );
    }
    const dynArr = dyn.toFloat32Array();
    if (dynArr.length > 0) {
      this.device.queue.writeBuffer(
        this.dynVertBuf,
        0,
        dynArr.buffer,
        0,
        Math.min(dynArr.byteLength, MAX_DYNAMIC_VERTS * VERTEX_STRIDE),
      );
    }

    // Render pass into offscreen scene texture
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: this.sceneView,
          clearValue: { r: 0.022, g: 0.014, b: 0.008, a: 1.0 },
          loadOp: "clear",
          storeOp: "store",
        },
      ],
    });

    // 1. Dust
    if (dustCount > 0) {
      pass.setPipeline(this.wholePipeline);
      pass.setBindGroup(0, this.frameBindGroup);
      pass.setBindGroup(1, this.styleBindGroup, [dustStyle * DRAW_STYLE_BYTES]);
      pass.setVertexBuffer(0, this.dynVertBuf);
      pass.draw(dustCount, 1, dustStart, 0);
    }

    // 2. For each whole in painter's order: draw its sprouts first, then the whole itself
    for (let wi = 0; wi < wholeCount; wi++) {
      const sr = sproutRanges.get(wi);
      if (sr && sr.count > 0 && this.stampVertBuf) {
        pass.setPipeline(this.stemPipeline);
        pass.setBindGroup(0, this.frameBindGroup);
        pass.setVertexBuffer(0, this.stemTemplateBuf);
        pass.setBindGroup(1, this.stemGlowBindGroup);
        pass.draw(this.stemTemplateCount, sr.count, 0, sr.first);
        pass.setBindGroup(1, this.stemCoreBindGroup);
        pass.draw(this.stemTemplateCount, sr.count, 0, sr.first);

        pass.setPipeline(this.stampPipeline);
        pass.setBindGroup(0, this.frameBindGroup);
        pass.setBindGroup(1, this.stemGlowBindGroup);
        pass.setVertexBuffer(0, this.stampVertBuf);
        pass.draw(this.stampBaseRange.count, sr.count, this.stampBaseRange.offset, sr.first);
        if (sr.hasMid) {
          pass.draw(this.stampMidRange.count, sr.count, this.stampMidRange.offset, sr.first);
        }
        if (sr.hasGates) {
          pass.draw(this.stampGateRange.count, sr.count, this.stampGateRange.offset, sr.first);
        }
      }

      if (this.wholeVertBuf && wholeCalls[wi].length > 0) {
        pass.setPipeline(this.wholePipeline);
        pass.setBindGroup(0, this.frameBindGroup);
        let boundDyn: boolean | null = null;
        for (const c of wholeCalls[wi]) {
          if (boundDyn !== c.isDyn) {
            pass.setVertexBuffer(0, c.isDyn ? this.dynVertBuf : this.wholeVertBuf);
            boundDyn = c.isDyn;
          }
          pass.setBindGroup(1, this.styleBindGroup, [c.styleIdx * DRAW_STYLE_BYTES]);
          pass.draw(c.count, 1, c.offset, 0);
        }
      }
    }

    pass.end();

    // Post-processing compute passes: 4x downsample -> 2x tight blur + 2x wide blur -> combine_prio
    this.writePostUniform(this.postUniformCombine, 1, frame.flicker);
    const wgSmallX = Math.ceil(this.wk / 16);
    const wgSmallY = Math.ceil(this.hk / 16);
    const wgFullX = Math.ceil(this.gridWidth / 16);
    const wgFullY = Math.ceil(this.gridHeight / 16);

    const cp = encoder.beginComputePass();
    cp.setPipeline(this.downPipeline);
    cp.setBindGroup(0, this.bgDown);
    cp.dispatchWorkgroups(wgSmallX, wgSmallY);

    const runBlur = (pipe: GPUComputePipeline, bg: GPUBindGroup) => {
      cp.setPipeline(pipe);
      cp.setBindGroup(0, bg);
      cp.dispatchWorkgroups(wgSmallX, wgSmallY);
    };
    // 1-pass tight blur preserves narrow gaps (syzygy capsule moats, zone dial ticks) without fusing rims
    runBlur(this.blurHPipeline, this.bgBlurR1H1);
    runBlur(this.blurVPipeline, this.bgBlurR1V1);

    runBlur(this.blurHPipeline, this.bgBlurR2H1);
    runBlur(this.blurVPipeline, this.bgBlurR2V1);
    runBlur(this.blurHPipeline, this.bgBlurR2H2);
    runBlur(this.blurVPipeline, this.bgBlurR2V2);

    cp.setPipeline(this.combinePipeline);
    cp.setBindGroup(0, this.bgCombine);
    cp.dispatchWorkgroups(wgFullX, wgFullY);
    cp.end();
  }

  dispose(): void {
    this.sceneTex.destroy();
    this.prioBuffer.destroy();
    this.frameUniformBuf.destroy();
    this.wholeXfBuf.destroy();
    this.styleBuf.destroy();
    this.sproutInstBuf.destroy();
    this.stemTemplateBuf.destroy();
    this.stemPassGlowBuf.destroy();
    this.stemPassCoreBuf.destroy();
    this.dynVertBuf.destroy();
    this.wholeVertBuf?.destroy();
    this.stampVertBuf?.destroy();
    this.postUniformDown.destroy();
    this.postUniformR1.destroy();
    this.postUniformR2.destroy();
    this.postUniformCombine.destroy();
    this.smallBuf.destroy();
    this.blurTmpBuf.destroy();
    this.blurTightBuf.destroy();
    this.blurWideBuf.destroy();
  }
}
