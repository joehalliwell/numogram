import { frac } from "./core/anim";
import "./style.css";
import { TechnoEngine } from "./audio/technoEngine";
import {
  BloomScene,
  KalmanTracker2D,
} from "./core/bloom";
import { defaultParticles } from "./core/cpuSwarm";
import type { SceneFrame, ShadeMode, SwarmConfig, SwarmTelemetry, TransportKind } from "./core/types";
import { exportStillPng, exportVideoMp4 } from "./export/exporter";
import { type GpuContext, initWebGpu } from "./gpu/context";
import { WebGpuSceneRenderer } from "./gpu/sceneRenderer";
import { WebGpuSwarmEngine } from "./gpu/swarmEngine";
import { overlayLocked } from "./overlay/glitch";
import { Teletype } from "./overlay/teletype";
import { renderOverlay } from "./overlay/overlayRenderer";
import { TrackerTrail, trackerGeometry } from "./overlay/tracker";
import { observationWeights } from "./overlay/observe";
import type { ZoneAnchor } from "./core/types";
import { DebugPanel } from "./ui/debugPanel";
import { StartDialog, type StartOptions, resolveStartOptions } from "./ui/startDialog";
import {
  SHOCK_SECONDS,
  CAMERA_Q_ACC,
  CAMERA_R_MEAS,
  CHAMBER_OVERSCAN,
  DEFAULTS,
  INSIGHT_STAGES,
  LOOP_SECONDS,
  LOOP_BEATS,
  SEG_BEATS,
  SEG_BOUNDS,
  FPS,
} from "./config";
import { TelemetryLink, telemetryLost } from "./core/dropout";
import { Itinerary, Steering, journeyNext, loreNext } from "./core/itinerary";

const STEP_MS = 1000 / FPS;
const TOTAL_LOOP_FRAMES = FPS * LOOP_SECONDS;

function showFatal(message: string): void {
  const el = document.createElement("div");
  el.id = "fatal-banner";
  el.textContent = message;
  document.body.appendChild(el);
}

interface AppRuntime {
  gpu: GpuContext;
  scene: BloomScene;
  sceneRenderer: WebGpuSceneRenderer;
  swarm: WebGpuSwarmEngine;
  config: SwarmConfig;
  densityScale: number;
  paused: boolean;
  frameIdx: number;
  block: number;
}

declare global {
  interface Window {
    __numogram?: {
      seek(t: number): void;
      setSeed(seed: number): void;
      setTransport(transport: TransportKind): void;
      exportStill(width?: number, height?: number): Promise<Blob>;
      exportLoop(width?: number, height?: number): Promise<Blob>;
      shock(normX?: number, normY?: number): void;
      stats(): unknown;
    };
  }
}

async function main(): Promise<void> {
  const gpuCanvas = document.getElementById("gpu-canvas") as HTMLCanvasElement;
  const overlayCanvas = document.getElementById("overlay-canvas") as HTMLCanvasElement;
  const aboutLink = document.getElementById("about-link") as HTMLAnchorElement | null;
  const overlayCtx = overlayCanvas.getContext("2d");
  if (!gpuCanvas || !overlayCanvas || !overlayCtx) {
    showFatal("NUMOGRAM // CANVAS INIT FAILED");
    return;
  }

  let lastGpuErr = "";
  let lastTelemetry: ReturnType<WebGpuSwarmEngine["pollTelemetryAsync"]> | null = null;
  let panelRef: DebugPanel | null = null;
  const gpu = await initWebGpu(gpuCanvas, (msg) => {
    if (!lastGpuErr) {
      lastGpuErr = msg;
      panelRef?.setStatus(`GPU ERR: ${msg.slice(0, 80)}`);
    }
  });
  if (!gpu) {
    showFatal(
      "NUMOGRAM // WEBGPU UNAVAILABLE\n\n" +
        "This renderer requires WebGPU (Chrome/Chromium, Edge, Firefox, or Safari with WebGPU enabled).",
    );
    return;
  }

  const params = new URLSearchParams(window.location.search);
  const initialSeed = Number(params.get("seed") ?? DEFAULTS.seed) || DEFAULTS.seed;
  const initialTransport = (params.get("transport") as TransportKind) || DEFAULTS.transport;
  const initialShade = (params.get("shade") as ShadeMode) || DEFAULTS.shade;
  const initialSpeed = params.get("speed") || DEFAULTS.speed;
  const initialDensity = Math.max(
    0.2,
    Math.min(1.5, Number(params.get("density") ?? DEFAULTS.density) || DEFAULTS.density),
  );
  const flag = (name: string, dflt: boolean): boolean => {
    const v = params.get(name);
    if (v === null) return dflt;
    return v === "1" || v === "true" || v === "on";
  };
  const startDefaults = resolveStartOptions(params);
  const initialFlicker = flag("flicker", DEFAULTS.flicker);
  const initialLog = flag("log", DEFAULTS.log);
  const initialQuantum = flag("quantum", DEFAULTS.quantum);
  const initialInsightFull = params.has("insight") ? params.get("insight") === "full" : DEFAULTS.insightFull;

  const config: SwarmConfig = {
    seed: initialSeed,
    transport: initialTransport,
    shadeMode: initialShade,
    speedSpec: initialSpeed,
  };

  let densityScale = initialDensity;
  let gainFlicker = initialFlicker;
  let whiteFlash = startDefaults.flash;
  let gatesOpen = startDefaults.gates;
  const hasExplicitSeed = params.has("seed");
  let itinerarySeed = hasExplicitSeed ? config.seed : Date.now() & 0x7fffffff;
  let started = false;
  let paused = false;
  let frameIdx = 0;
  let loopCount = 0;
  // The zones as last drawn (viewport-height units), for click-to-steer hit tests
  let lastZoneAnchors: readonly ZoneAnchor[] = [];
  let relockSec: number | undefined = undefined;
  let relockNonce = 0;
  let insightFull = initialInsightFull;
  let log = initialLog;
  let quantum = initialQuantum;
  const effectiveFlicker = (): boolean => whiteFlash && gainFlicker;
  const makeScene = (seed: number): BloomScene => {
    const sc = new BloomScene(seed, effectiveFlicker(), whiteFlash);
    if (insightFull) sc.insightStages = [2, 2, 2];
    return sc;
  };
  let scene = makeScene(config.seed);
  let sceneRenderer!: WebGpuSceneRenderer;
  let swarm!: WebGpuSwarmEngine;
  let block = 2;

  const computeViewportDims = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(320, Math.round(window.innerWidth * dpr));
    const height = Math.max(240, Math.round(window.innerHeight * dpr));
    return { width, height };
  };

  const rebuildPipeline = () => {
    const { width, height } = computeViewportDims();
    gpuCanvas.width = width;
    gpuCanvas.height = height;
    overlayCanvas.width = width;
    overlayCanvas.height = height;

    // Constant screen-space particle sharpness regardless of CHAMBER_OVERSCAN or densityScale:
    // keep ~580 crisp vertical cells across the visible viewport (~940 across the 1.62x chamber),
    // and let densityScale control particle count rather than enlarging cell size.
    const gh = Math.max(
      320,
      Math.min(height, Math.round(580 * CHAMBER_OVERSCAN)),
    );
    const gw = Math.max(160, Math.round((gh * width) / height));
    block = Math.max(1, (height / gh) * CHAMBER_OVERSCAN);
    const visGw = Math.round(gw / CHAMBER_OVERSCAN);
    const visGh = Math.round(gh / CHAMBER_OVERSCAN);
    const particles = Math.max(
      2000,
      Math.floor(defaultParticles(visGw, visGh) * 1.45 * densityScale),
    );

    sceneRenderer?.dispose();
    swarm?.dispose();
    sceneRenderer = new WebGpuSceneRenderer(gpu.device, gw, gh);
    swarm = new WebGpuSwarmEngine(
      gpu.device,
      sceneRenderer.prioBuffer,
      gw,
      gh,
      particles,
      gpu.format,
      config,
    );

    // Pre-settle the swarm onto the current canonical numogram before presenting frame 0
    // so startup never reveals uniformly distributed plane snow.
    const kWarm = frameIdx % TOTAL_LOOP_FRAMES;
    const tWarm = kWarm / TOTAL_LOOP_FRAMES;
    const warmFrame = scene.buildFrame(tWarm, kWarm, width / height, loopCount, true);
    for (let w = 0; w < 30; w++) {
      const enc = gpu.device.createCommandEncoder();
      if (w === 0) {
        sceneRenderer.encode(enc, scene, warmFrame);
      }
      swarm.encodeStep(enc, tWarm, (kWarm + w) % TOTAL_LOOP_FRAMES, FPS, warmFrame.zoneAnchors, {
        regime: warmFrame.regime,
        quantum,
        allowLose: false,
        signalGain: 0,
        bootReveal: 1,
        copyTelemetry: false,
      });
      gpu.device.queue.submit([enc.finish()]);
    }
  };

  rebuildPipeline();

  let exportAbort: AbortController | null = null;

  const currentLoopSec = () =>
    ((frameIdx % TOTAL_LOOP_FRAMES) / TOTAL_LOOP_FRAMES) * LOOP_SECONDS;

  const audio = new TechnoEngine();

  // The itinerary: journeys to the least-visited zone with gates open, primary currents only when closed; user picks always override.
  // Shared by the scene and the audio so both play the same world. A fresh one on seek / reseed.
  const currentWorldIdx = (): number => {
    const t = (frameIdx % TOTAL_LOOP_FRAMES) / TOTAL_LOOP_FRAMES;
    const beat = t * LOOP_BEATS;
    let seg = SEG_BEATS.length - 1;
    while (seg > 0 && beat < SEG_BOUNDS[seg] * LOOP_BEATS) seg--;
    return Math.max(0, loopCount) * SEG_BEATS.length + seg;
  };
  const nextZoneStrategy = () => (gatesOpen ? journeyNext(itinerarySeed) : loreNext);
  let itinerary = new Itinerary(undefined, nextZoneStrategy());
  const resetItinerary = () => {
    itinerary = new Itinerary(undefined, nextZoneStrategy());
    scene.setItinerary(itinerary);
    audio.setItinerary(itinerary);
  };
  resetItinerary();

  // The teletype: the instrument's log, read off consecutive frames
  const teletype = new Teletype();
  let teletypePrev: SceneFrame | null = null;

  // The user's next-zone selection always wins: queued until a pick window opens, latest pick kept
  const steering = new Steering();
  const applySteering = (): void => {
    const t = (frameIdx % TOTAL_LOOP_FRAMES) / TOTAL_LOOP_FRAMES;
    const beat = t * LOOP_BEATS;
    let seg = SEG_BEATS.length - 1;
    while (seg > 0 && beat < SEG_BOUNDS[seg] * LOOP_BEATS) seg--;
    const x = beat - SEG_BOUNDS[seg] * LOOP_BEATS;
    const w = Math.max(0, loopCount) * SEG_BEATS.length + seg;
    steering.apply(itinerary, w, seg, x);
  };
  /** Steer the next dive into `zone`: lands at once if the pick window is open, else as soon as one opens. */
  const tryPick = (zone: number): void => {
    steering.request(zone);
    audio.announce(zone);
    applySteering();
  };

  // 0-9 -> steer the next dive into that zone
  window.addEventListener("keydown", (e) => {
    if (!started) return;
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (/^[0-9]$/.test(e.key)) tryPick(Number(e.key));
  });
  audio.setMuted(!startDefaults.audio);

  // Heavy 2D Kalman gimbal tracking the GPU intensity-weighted particle center of mass
  // (predicts every tick; updates only on fresh async telemetry packets to eliminate readback jitter)
  const liveKalman = new KalmanTracker2D(
    0.5 * (gpuCanvas.width / Math.max(1, gpuCanvas.height)),
    0.5,
    CAMERA_Q_ACC,
    CAMERA_R_MEAS,
  );
  // The readback link: stalls on the loop's dropout schedule, holding the last good packet
  const telemetryLink = new TelemetryLink<SwarmTelemetry>();
  // What the detector looked at last frame (its drawn reticles): the swarm collapses there
  let observed: ZoneAnchor[] = [];
  const liveTrail = new TrackerTrail();

  const createDebugPanel = (): DebugPanel => {
    const panel = new DebugPanel(
      {
        paused,
        t: 0,
        seed: config.seed,
        transport: config.transport,
        shadeMode: config.shadeMode ?? "density",
        speedSpec: config.speedSpec,
        densityScale,
        gainFlicker: effectiveFlicker(),
        whiteFlash,
        gatesOpen,
        insightFull,
        log,
        quantum,
        exportRes: "viewport",
      },
      {
        onTogglePause: () => {
          paused = !paused;
          panel.setPaused(paused);
        },
        onToggleAudio: () => audio.toggle(currentLoopSec()),
        onToggleGainFlicker: () => {
          gainFlicker = !gainFlicker;
          scene.gainFlicker = effectiveFlicker();
          return scene.gainFlicker;
        },
        onToggleQuantum: () => {
          quantum = !quantum;
          return quantum;
        },
        onToggleLog: () => {
          log = !log;
          return log;
        },
        onToggleInsight: () => {
          insightFull = !insightFull;
          scene.insightStages = insightFull ? [2, 2, 2] : INSIGHT_STAGES;
          return insightFull;
        },
        onToggleWhiteFlash: () => {
          whiteFlash = !whiteFlash;
          scene.whiteFlash = whiteFlash;
          scene.gainFlicker = effectiveFlicker();
          panel.setGainFlicker(scene.gainFlicker);
          return whiteFlash;
        },
        onToggleGates: () => {
          gatesOpen = !gatesOpen;
          itinerary.setStrategy(nextZoneStrategy(), currentWorldIdx() + 1);
          return gatesOpen;
        },
        onSeek: (t) => {
          frameIdx = Math.floor(frac(t) * TOTAL_LOOP_FRAMES);
          teletype.clear();
          teletypePrev = null;
          resetItinerary();
          liveKalman.reset(0.5 * (gpuCanvas.width / Math.max(1, gpuCanvas.height)), 0.5);
          liveTrail.clear();
        },
        onConfigChange: (partial) => {
          let needsRebuild = false;
          let needsReset = false;
          if (partial.seed !== undefined && partial.seed !== config.seed) {
            config.seed = partial.seed;
            itinerarySeed = partial.seed;
            scene = makeScene(config.seed);
            loopCount = 0;
            resetItinerary();
            needsRebuild = true;
          }
          if (partial.transport !== undefined) {
            config.transport = partial.transport;
            needsReset = true;
          }
          if (partial.speedSpec !== undefined) {
            config.speedSpec = partial.speedSpec;
            needsReset = true;
          }
          if (partial.shadeMode !== undefined) {
            config.shadeMode = partial.shadeMode;
            swarm.setShadeMode(partial.shadeMode);
          }
          if (partial.densityScale !== undefined && partial.densityScale !== densityScale) {
            densityScale = partial.densityScale;
            needsRebuild = true;
          }
          if (needsRebuild) {
            rebuildPipeline();
          } else if (needsReset) {
            swarm.reset(config);
          }
        },
        onSnap: async (width, height) => {
          exportAbort = new AbortController();
          await exportStillPng(gpu.device, {
            width,
            height,
            t: (frameIdx % TOTAL_LOOP_FRAMES) / TOTAL_LOOP_FRAMES,
            fps: FPS,
            densityScale,
            config: { ...config },
            quantum,
            log,
            onProgress: (m) => panel.setStatus(m),
            signal: exportAbort.signal,
          });
        },
        onRecordClip: async (width, height) => {
          exportAbort = new AbortController();
          const startSec = ((frameIdx % TOTAL_LOOP_FRAMES) / TOTAL_LOOP_FRAMES) * LOOP_SECONDS;
          await exportVideoMp4(gpu.device, {
            width,
            height,
            fps: FPS,
            startSec,
            durationSec: 5,
            seamlessLoop: false,
            densityScale,
            config: { ...config },
            quantum,
            log,
            onProgress: (m) => panel.setStatus(m),
            signal: exportAbort.signal,
          });
        },
        onRecordLoop: async (width, height) => {
          exportAbort = new AbortController();
          await exportVideoMp4(gpu.device, {
            width,
            height,
            fps: FPS,
            seamlessLoop: true,
            densityScale,
            config: { ...config },
            quantum,
            log,
            onProgress: (m) => panel.setStatus(m),
            signal: exportAbort.signal,
          });
        },
        onAbortExport: () => {
          exportAbort?.abort();
        },
        getViewportSize: computeViewportDims,
      },
    );
    if (lastGpuErr) panel.setStatus(`GPU ERR: ${lastGpuErr.slice(0, 80)}`);
    return panel;
  };

  const triggerChamberShock = (nx = 0.5, ny = 0.5) => {
    swarm.triggerShock(ny * swarm.gridHeight, nx * swarm.gridWidth);
    // Quench rig lock and replay the stuttering startup lock-on alongside particle reacquisition
    relockSec = 0;
    relockNonce++;
  };

  // Scripted automation hooks
  window.__numogram = {
    seek(t: number) {
      frameIdx = Math.floor(frac(t) * TOTAL_LOOP_FRAMES);
      audio.resyncToLoopSec(currentLoopSec());
    },
    setSeed(seed: number) {
      config.seed = seed;
      itinerarySeed = seed;
      scene = makeScene(seed);
      resetItinerary();
      rebuildPipeline();
    },
    setTransport(transport: TransportKind) {
      config.transport = transport;
      swarm.reset(config);
    },
    exportStill(width = 2560, height = 1440) {
      return exportStillPng(gpu.device, {
        width,
        height,
        t: (frameIdx % TOTAL_LOOP_FRAMES) / TOTAL_LOOP_FRAMES,
        fps: FPS,
        densityScale,
        config: { ...config },
        quantum,
        log,
      });
    },
    exportLoop(width = 2560, height = 1440) {
      return exportVideoMp4(gpu.device, {
        width,
        height,
        fps: FPS,
        seamlessLoop: true,
        densityScale,
        config: { ...config },
        quantum,
        log,
      });
    },
    shock(normX = 0.5, normY = 0.5) {
      triggerChamberShock(normX, normY);
    },
    stats() {
      return {
        frameIdx,
        t: (frameIdx % TOTAL_LOOP_FRAMES) / TOTAL_LOOP_FRAMES,
        lastGpuErr,
        telemetry: lastTelemetry,
      };
    },
  };

  // M -> audio on / off
  window.addEventListener("keydown", (e) => {
    if (!started) return;
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "m" || e.key === "M") {
      void audio.toggle(currentLoopSec()).then((on) => panelRef?.setAudioActive(on));
    }
  });

  // Click a zone on the canvas -> steer there (clicking elsewhere does nothing: no chamber shock)
  gpuCanvas.addEventListener("pointerdown", (ev) => {
    if (!started) return;
    const rect = gpuCanvas.getBoundingClientRect();
    // Anchors are in viewport-height units
    const hx = rect.height > 0 ? (ev.clientX - rect.left) / rect.height : 0;
    const hy = rect.height > 0 ? (ev.clientY - rect.top) / rect.height : 0;
    const hit = lastZoneAnchors
      .filter((a) => !a.diveTarget && a.alpha > 0.05 && Math.hypot(a.x - hx, a.y - hy) <= Math.max(a.r, 0.03) * 1.2)
      .sort((a, b) => Math.hypot(a.x - hx, a.y - hy) - Math.hypot(b.x - hx, b.y - hy))[0];
    if (hit) tryPick(hit.zone);
  });

  // Device shake (mobile accelerometer) -> same chamber shock & signal re-lock
  let lastShakeMs = 0;
  window.addEventListener("devicemotion", (ev) => {
    if (!started) return;
    const a = ev.acceleration ?? ev.accelerationIncludingGravity;
    if (!a) return;
    const mag = Math.hypot(a.x ?? 0, a.y ?? 0, a.z ?? 0);
    const thresh = ev.acceleration ? 14 : 24;
    const nowMs = performance.now();
    if (mag > thresh && nowMs - lastShakeMs > 1200) {
      lastShakeMs = nowMs;
      triggerChamberShock(0.5, 0.5);
    }
  });

  // Debounced resize handler
  let resizeTimer: number | null = null;
  window.addEventListener("resize", () => {
    if (resizeTimer !== null) window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      rebuildPipeline();
      liveKalman.reset(0.5 * (gpuCanvas.width / Math.max(1, gpuCanvas.height)), 0.5);
      liveTrail.clear();
      resizeTimer = null;
    }, 150);
  });

  // Fixed 30 Hz simulation loop
  let lastNow = performance.now();
  let accumMs = 0;
  let smoothFrameMs = 0;
  let fpsCount = 0;
  let fpsStart = lastNow;
  let displayedFps = FPS;

  const tick = (now: number) => {
    requestAnimationFrame(tick);
    const dt = Math.min(100, now - lastNow);
    lastNow = now;
    if (!paused) accumMs += dt;

    if (accumMs < STEP_MS && !paused) return;

    // Never stack >1 GPU simulation step per display frame (prevents catch-up oscillation on iGPUs)
    const steps = 1;
    if (!paused) accumMs = Math.min(accumMs - STEP_MS, STEP_MS);

    const tStart = performance.now();
    const width = gpuCanvas.width;
    const height = gpuCanvas.height;
    const aspect = width / height;

    // Async Kalman step: update ONLY when a fresh GPU centroid packet arrives, predict smoothly in between
    if (!paused) applySteering(); // a queued pick lands as soon as its window opens
    const linkLost = telemetryLost((frameIdx % TOTAL_LOOP_FRAMES) / TOTAL_LOOP_FRAMES, scene.seed);
    const link = lastTelemetry ? telemetryLink.receive(lastTelemetry, linkLost) : null;
    const measured = link?.packet.centroid;
    let trackedCentroid: [number, number] | undefined = undefined;
    if (measured) {
      if (paused) {
        trackedCentroid = liveKalman.position;
      } else if (link.fresh) {
        trackedCentroid = liveKalman.update(measured[0], measured[1], 1 / FPS);
      } else {
        trackedCentroid = liveKalman.predict(1 / FPS);
      }
      if (!paused) liveTrail.push(trackedCentroid);
    }

    let lastFrame = scene.buildFrame(
      (frameIdx % TOTAL_LOOP_FRAMES) / TOTAL_LOOP_FRAMES,
      frameIdx % TOTAL_LOOP_FRAMES,
      aspect,
      loopCount,
      true,
      relockSec,
      relockNonce,
      trackedCentroid,
    );

    const enc = gpu.device.createCommandEncoder();
    for (let s = 0; s < steps; s++) {
      const k = frameIdx % TOTAL_LOOP_FRAMES;
      const t = k / TOTAL_LOOP_FRAMES;
      lastFrame = scene.buildFrame(
        t,
        k,
        aspect,
        loopCount,
        true,
        relockSec,
        relockNonce,
        trackedCentroid,
      );
      if (lastFrame.kalmanReset) {
        // Fresh world landed: move the tracker onto the exit zone (where the mass is), keeping its momentum
        liveKalman.moveTo(lastFrame.kalmanReset[0], lastFrame.kalmanReset[1]);
        liveTrail.clear(); // the jump onto the exit zone is not a path the mass took
      }
      const isLast = s === steps - 1;
      sceneRenderer.encode(enc, scene, lastFrame);
      swarm.encodeStep(enc, t, k, FPS, lastFrame.zoneAnchors, {
        regime: lastFrame.regime,
        defocus: lastFrame.defocus,
        snowGround: lastFrame.snowGround,
        quantum,
        observation: observationWeights(lastFrame.zoneAnchors, observed),
        allowLose: !paused && !lastFrame.inBoot,
        // Tighten particle lock as crisis intensifies so recursive branches crystallize sharply instead of blowing into noise
        loseRateScale: 0.42 * (1.0 - 0.72 * Math.min(1.0, lastFrame.turbulence)),
        signalGain: lastFrame.signalGain,
        kickImpulse: lastFrame.kickImpulse,
        bootReveal: lastFrame.bootReveal,
        targetPull: lastFrame.targetPull,
        wormhole: lastFrame.wormhole,
        fountain: lastFrame.fountain,
        cameraInv: lastFrame.cameraInv,
        copyTelemetry: isLast,
        targetView: isLast ? gpu.context.getCurrentTexture().createView() : undefined,
      });
      if (!paused) {
        const next = frameIdx + 1;
        if (next >= TOTAL_LOOP_FRAMES) {
          frameIdx = 0;
          loopCount++;
        } else {
          frameIdx = next;
        }
        if (relockSec !== undefined) {
          relockSec += 1 / FPS;
          if (relockSec >= SHOCK_SECONDS) {
            relockSec = undefined;
          }
        }
      }
    }
    gpu.device.queue.submit([enc.finish()]);

    const telemetry = swarm.pollTelemetryAsync(lastFrame.zoneAnchors, block);
    lastTelemetry = telemetry;
    const trackerGeom = measured
      ? trackerGeometry(
          lastFrame,
          { pos: liveKalman.position, vel: liveKalman.velocity, residual: liveKalman.residual },
          liveTrail.points,
        )
      : null;
    // Through a stall the detector reads the last packet that got through
    const shownTelemetry = linkLost && link ? link.packet : telemetry;
    if (!paused) {
      teletype.step(teletypePrev, lastFrame, scene.seed);
      teletype.tick();
      teletypePrev = lastFrame;
    }
    observed = renderOverlay(overlayCtx, width, height, lastFrame, shownTelemetry, config.seed, true, trackerGeom, log, teletype.lines());
    audio.updateSync(
      lastFrame.t * LOOP_SECONDS,
      paused,
      lastFrame.signalGain,
      lastFrame.turbulence,
      lastFrame.zoneAnchors.find((a) => a.active)?.zone ?? null,
      loopCount,
      lastFrame.inBoot,
    );
    lastZoneAnchors = lastFrame.zoneAnchors;
    // The servos' efforts drive their whines: roll from its RollState, pan per axis from the
    // tracker's error (the mass it is chasing minus where the camera is), none while diving
    const tracking = !!measured && !!trackedCentroid && lastFrame.wormhole?.kind !== "dive";
    audio.updateServos(lastFrame.roll, {
      x: tracking ? measured![0] - trackedCentroid![0] : 0,
      y: tracking ? measured![1] - trackedCentroid![1] : 0,
      tracking,
    });
    if (aboutLink) {
      const txt = overlayLocked(lastFrame) ? lastFrame.timeloopText : null;
      if (aboutLink.textContent !== (txt ?? "")) {
        aboutLink.textContent = txt ?? "";
      }
      aboutLink.style.pointerEvents = txt ? "auto" : "none";
    }

    const elapsed = performance.now() - tStart;
    smoothFrameMs = smoothFrameMs === 0 ? elapsed : smoothFrameMs * 0.9 + elapsed * 0.1;

    fpsCount++;
    if (now - fpsStart >= 500) {
      displayedFps = (fpsCount * 1000) / (now - fpsStart);
      fpsCount = 0;
      fpsStart = now;
    }

    panelRef?.updatePerf({
      t: (frameIdx % TOTAL_LOOP_FRAMES) / TOTAL_LOOP_FRAMES,
      fps: displayedFps,
      frameMs: smoothFrameMs,
      gw: swarm.gridWidth,
      gh: swarm.gridHeight,
      particles: swarm.particleCount,
      adapter: gpu.adapterInfo,
      visible: telemetry.visible,
      flying: telemetry.flying,
      parked: telemetry.parked,
      diag: telemetry.diag,
    });
  };

  // Prevent unused type warning
  const _rtCheck: Partial<AppRuntime> = { gpu, block };
  void _rtCheck;

  const startPlayback = (opts: StartOptions) => {
    whiteFlash = opts.flash;
    scene.whiteFlash = whiteFlash;
    scene.gainFlicker = effectiveFlicker();
    gatesOpen = opts.gates;
    resetItinerary();
    audio.setMuted(!opts.audio);

    const panel = createDebugPanel();
    panelRef = panel;
    if (opts.audio) {
      void audio.start(0, 0).then((on) => panel.setAudioActive(on));
    } else {
      panel.setAudioActive(false);
    }

    started = true;
    lastNow = performance.now();
    fpsStart = lastNow;
    accumMs = STEP_MS;
    requestAnimationFrame(tick);
  };

  new StartDialog(startDefaults, startPlayback);
}

main().catch((err) => {
  showFatal(`NUMOGRAM // FATAL\n\n${err instanceof Error ? err.stack ?? err.message : String(err)}`);
});
