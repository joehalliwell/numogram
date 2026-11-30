/** Offline deterministic PNG still and WebCodecs MP4 (clip / seamless loop) exporter. */
import { frac } from "../core/anim";

import { ArrayBufferTarget, Muxer } from "mp4-muxer";
import { BloomScene } from "../core/bloom";
import { defaultParticles } from "../core/cpuSwarm";
import type { SwarmConfig, ZoneAnchor } from "../core/types";
import { observationWeights } from "../overlay/observe";
import { WebGpuSceneRenderer } from "../gpu/sceneRenderer";
import { WebGpuSwarmEngine } from "../gpu/swarmEngine";
import { renderOverlay } from "../overlay/overlayRenderer";
import { TrackerScope } from "../overlay/tracker";
import { LOOP_SECONDS } from "../config";
import { SCORE } from "../score";

export interface ExportStillOptions {
  width: number;
  height: number;
  t: number; // loop phase in [0, 1)
  fps?: number;
  warmSeconds?: number;
  densityScale?: number;
  config: SwarmConfig;
  quantum?: boolean; // superposition + shot noise
  log?: boolean; // draw the beat count and zone-path log
  onProgress?: (msg: string) => void;
  signal?: AbortSignal;
}

export interface ExportVideoOptions {
  width: number;
  height: number;
  fps?: number;
  startSec?: number;    // omitted => full seamless loop from 0
  durationSec?: number; // omitted => LOOP_SECONDS (90)
  seamlessLoop?: boolean;
  densityScale?: number;
  bitrate?: number;
  config: SwarmConfig;
  quantum?: boolean; // superposition + shot noise
  log?: boolean; // draw the beat count and zone-path log
  onProgress?: (msg: string) => void;
  signal?: AbortSignal;
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function computeExportGrid(
  width: number,
  height: number,
  densityScale: number,
): { block: number; gw: number; gh: number; particles: number } {
  const block = Math.max(1, Math.floor(height / 720));
  const gw = Math.max(64, Math.floor(width / block));
  const gh = Math.max(64, Math.floor(height / block));
  const particles = Math.max(
    1000,
    Math.floor(defaultParticles(gw, gh) * densityScale),
  );
  return { block, gw, gh, particles };
}

function createExportPipeline(
  device: GPUDevice,
  width: number,
  height: number,
  densityScale: number,
  config: SwarmConfig,
) {
  const { block, gw, gh, particles } = computeExportGrid(
    width,
    height,
    densityScale,
  );
  const gpuCanvas = document.createElement("canvas");
  gpuCanvas.width = width;
  gpuCanvas.height = height;
  const gpuCtx = gpuCanvas.getContext("webgpu");
  if (!gpuCtx) throw new Error("Failed to acquire offscreen WebGPU canvas context");
  const format = navigator.gpu.getPreferredCanvasFormat();
  gpuCtx.configure({ device, format, alphaMode: "opaque" });

  const compCanvas = document.createElement("canvas");
  compCanvas.width = width;
  compCanvas.height = height;
  const compCtx = compCanvas.getContext("2d");
  if (!compCtx) throw new Error("Failed to acquire 2D composite context");

  const scene = new BloomScene(SCORE, config.seed);
  const sceneRenderer = new WebGpuSceneRenderer(device, gw, gh);
  const swarm = new WebGpuSwarmEngine(
    device,
    sceneRenderer.prioBuffer,
    gw,
    gh,
    particles,
    format,
    config,
  );

  return {
    block,
    gw,
    gh,
    particles,
    gpuCanvas,
    gpuCtx,
    compCanvas,
    compCtx,
    scene,
    sceneRenderer,
    swarm,
    dispose() {
      sceneRenderer.dispose();
      swarm.dispose();
    },
  };
}

export async function exportStillPng(
  device: GPUDevice,
  opts: ExportStillOptions,
): Promise<Blob> {
  const fps = opts.fps ?? 30;
  const nLoop = fps * LOOP_SECONDS;
  const warmFrames = Math.max(1, Math.round((opts.warmSeconds ?? 3) * fps));
  const targetK = Math.round(frac(opts.t) * nLoop) % nLoop;
  const aspect = opts.width / opts.height;

  const pipe = createExportPipeline(
    device,
    opts.width,
    opts.height,
    opts.densityScale ?? 0.5,
    opts.config,
  );

  let observed: ZoneAnchor[] = [];
  try {
    for (let i = 0; i <= warmFrames; i++) {
      if (opts.signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const kk = (((targetK - warmFrames + i) % nLoop) + nLoop) % nLoop;
      const frame = pipe.scene.buildFrame(kk / nLoop, kk, aspect, 0, false);
      const isFinal = i === warmFrames;
      const enc = device.createCommandEncoder();
      pipe.sceneRenderer.encode(enc, pipe.scene, frame);
      pipe.swarm.encodeStep(enc, kk / nLoop, kk, fps, frame.zoneAnchors, {
        regime: frame.regime,
        defocus: frame.defocus,
        snowGround: frame.snowGround,
        kickImpulse: frame.kickImpulse,
        quantum: opts.quantum ?? false,
        observation: observationWeights(frame.zoneAnchors, observed),
        allowLose: true,
        targetPull: frame.targetPull,
        wormhole: frame.wormhole,
        fountain: frame.fountain,
        cameraInv: frame.cameraInv,
        copyTelemetry: isFinal,
        targetView: isFinal ? pipe.gpuCtx.getCurrentTexture().createView() : undefined,
      });
      device.queue.submit([enc.finish()]);
      if (i % 15 === 0 || isFinal) {
        await device.queue.onSubmittedWorkDone();
        opts.onProgress?.(`WARMUP ${i}/${warmFrames}`);
      }
      if (isFinal) {
        const telemetry = await pipe.swarm.readTelemetrySync(
          frame.zoneAnchors,
          pipe.block,
        );
        pipe.compCtx.drawImage(pipe.gpuCanvas, 0, 0);
        observed = renderOverlay(
          pipe.compCtx,
          opts.width,
          opts.height,
          frame,
          telemetry,
          opts.config.seed,
          false,
          null,
          opts.log ?? false,
        );
      }
    }

    const blob = await new Promise<Blob>((resolve, reject) => {
      pipe.compCanvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error("PNG encode failed"))),
        "image/png",
      );
    });
    const tStr = opts.t.toFixed(3);
    triggerDownload(
      blob,
      `numogram-still-s${opts.config.seed}-t${tStr}-${opts.height}p.png`,
    );
    return blob;
  } finally {
    pipe.dispose();
  }
}

async function negotiateVideoCodec(
  width: number,
  height: number,
  fps: number,
  bitrate: number,
): Promise<{
  encoderConfig: VideoEncoderConfig;
  muxerCodec: "avc" | "vp9";
}> {
  const candidates: { codec: string; muxerCodec: "avc" | "vp9" }[] = [
    { codec: "avc1.640033", muxerCodec: "avc" }, // High @ L5.1 (1440p/4K)
    { codec: "avc1.640032", muxerCodec: "avc" }, // High @ L5.0
    { codec: "avc1.64002a", muxerCodec: "avc" }, // High @ L4.2 (1080p)
    { codec: "avc1.4d002a", muxerCodec: "avc" }, // Main @ L4.2
    { codec: "vp09.00.41.08", muxerCodec: "vp9" },
  ];
  for (const c of candidates) {
    const cfg: VideoEncoderConfig = {
      codec: c.codec,
      width,
      height,
      framerate: fps,
      bitrate,
    };
    try {
      const support = await VideoEncoder.isConfigSupported(cfg);
      if (support.supported) {
        return { encoderConfig: cfg, muxerCodec: c.muxerCodec };
      }
    } catch {
      // Try next codec
    }
  }
  throw new Error(
    `No supported WebCodecs video encoder found for ${width}x${height} @ ${fps}fps`,
  );
}

export async function exportVideoMp4(
  device: GPUDevice,
  opts: ExportVideoOptions,
): Promise<Blob> {
  if (typeof VideoEncoder === "undefined") {
    throw new Error("WebCodecs VideoEncoder is not available in this browser");
  }
  // H.264 requires even dimensions
  const width = opts.width & ~1;
  const height = opts.height & ~1;
  const fps = opts.fps ?? 30;
  const nLoop = fps * LOOP_SECONDS;
  const seamlessLoop = opts.seamlessLoop ?? (opts.startSec === undefined && opts.durationSec === undefined);
  const startK = Math.round((opts.startSec ?? 0) * fps) % nLoop;
  const totalFrames = seamlessLoop
    ? nLoop
    : Math.max(1, Math.round((opts.durationSec ?? 5) * fps));
  const warmFrames = seamlessLoop ? Math.round(6 * fps) : Math.round(3 * fps);
  const closeFrames = seamlessLoop ? Math.max(4, Math.floor(fps / 2)) : 0;
  const noLoseTail = seamlessLoop ? Math.round(1.5 * fps) : 0;
  const bitrate = opts.bitrate ?? (height >= 1440 ? 28_000_000 : 14_000_000);

  const { encoderConfig, muxerCodec } = await negotiateVideoCodec(
    width,
    height,
    fps,
    bitrate,
  );

  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: { codec: muxerCodec, width, height },
    fastStart: "in-memory",
  });

  let encodeError: Error | null = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (err) => {
      encodeError = err instanceof Error ? err : new Error(String(err));
    },
  });
  encoder.configure(encoderConfig);

  const aspect = width / height;
  const pipe = createExportPipeline(
    device,
    width,
    height,
    opts.densityScale ?? 0.5,
    opts.config,
  );

  try {
    let startSnapshot: { pos: Float32Array; vis: Uint8Array } | null = null;
    let observed: ZoneAnchor[] = [];
    const scope = new TrackerScope();
    let closePrepared = false;

    const totalSteps = warmFrames + totalFrames;
    for (let j = 0; j < totalSteps; j++) {
      if (opts.signal?.aborted) throw new DOMException("Aborted", "AbortError");
      if (encodeError) throw encodeError;

      const k = j - warmFrames; // negative during warm-up, 0..totalFrames-1 during output
      const kk = (((startK - warmFrames + j) % nLoop) + nLoop) % nLoop;
      const frame = pipe.scene.buildFrame(kk / nLoop, kk, aspect, seamlessLoop ? 2 : 0, false);

      const inCloseWindow = seamlessLoop && k >= totalFrames - closeFrames;
      if (inCloseWindow && !closePrepared && startSnapshot) {
        await device.queue.onSubmittedWorkDone();
        await pipe.swarm.prepareLoopClose(startSnapshot);
        closePrepared = true;
      }

      const closeBlend = inCloseWindow
        ? (k - (totalFrames - closeFrames) + 1) / (closeFrames + 1)
        : 0.0;
      const allowLose = !(
        seamlessLoop &&
        (k >= totalFrames - noLoseTail || (k < 0 && j >= warmFrames - noLoseTail))
      );
      const isOutput = k >= 0;

      const cmd = device.createCommandEncoder();
      pipe.sceneRenderer.encode(cmd, pipe.scene, frame);
      pipe.swarm.encodeStep(cmd, kk / nLoop, kk, fps, frame.zoneAnchors, {
        regime: frame.regime,
        defocus: frame.defocus,
        snowGround: frame.snowGround,
        kickImpulse: frame.kickImpulse,
        quantum: opts.quantum ?? false,
        observation: observationWeights(frame.zoneAnchors, observed),
        allowLose,
        targetPull: frame.targetPull,
        wormhole: frame.wormhole,
        fountain: frame.fountain,
        cameraInv: frame.cameraInv,
        closeBlend,
        copyTelemetry: isOutput,
        targetView: isOutput ? pipe.gpuCtx.getCurrentTexture().createView() : undefined,
      });
      device.queue.submit([cmd.finish()]);

      if (!isOutput) {
        if (j % 15 === 0) {
          await device.queue.onSubmittedWorkDone();
          opts.onProgress?.(`WARMUP ${j}/${warmFrames}`);
        }
        continue;
      }

      await device.queue.onSubmittedWorkDone();
      if (seamlessLoop && k === 0) {
        startSnapshot = await pipe.swarm.snapshotState();
      }
      const telemetry = await pipe.swarm.readTelemetrySync(
        frame.zoneAnchors,
        pipe.block,
      );

      pipe.compCtx.drawImage(pipe.gpuCanvas, 0, 0);
      observed = renderOverlay(
        pipe.compCtx,
        width,
        height,
        frame,
        telemetry,
        opts.config.seed,
        false,
        scope.step(frame, telemetry.centroid, 1 / fps),
        opts.log ?? false,
      );

      const vf = new VideoFrame(pipe.compCanvas, {
        timestamp: Math.round((k * 1_000_000) / fps),
        duration: Math.round(1_000_000 / fps),
      });
      encoder.encode(vf, { keyFrame: k % (fps * 2) === 0 });
      vf.close();

      // Backpressure so encoder queue never runs away
      while (encoder.encodeQueueSize > 8) {
        await new Promise((r) => setTimeout(r, 4));
      }

      if (k % 10 === 0 || k === totalFrames - 1) {
        opts.onProgress?.(`REC ${k + 1}/${totalFrames} (${Math.round(((k + 1) * 100) / totalFrames)}%)`);
      }
    }

    await encoder.flush();
    encoder.close();
    muxer.finalize();

    const blob = new Blob([target.buffer], { type: "video/mp4" });
    const tag = seamlessLoop ? "loop" : `clip-${opts.startSec ?? 0}s`;
    triggerDownload(
      blob,
      `numogram-${tag}-s${opts.config.seed}-${height}p.mp4`,
    );
    return blob;
  } finally {
    if (encoder.state !== "closed") {
      try {
        encoder.close();
      } catch {
        // Ignore close errors on abort
      }
    }
    pipe.dispose();
  }
}
