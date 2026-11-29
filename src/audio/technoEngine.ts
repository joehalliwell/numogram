/**
 * Four-on-the-floor kick, offbeat open hat and a ducked sawtooth drone, phase-locked to the visual
 * loop. What plays when lives in `pattern.ts`; this file only voices it.
 */

import {
  BPM,
  DRONE_CHORUS_CYCLES,
  DRONE_CHORUS_DELAY,
  DRONE_CHORUS_DEPTH,
  DRONE_CUTOFF_HZ,
  DRONE_DETUNE_CENTS,
  DRONE_LEVEL,
  DRONE_RESONANCE,
  DUCK_DEPTH,
  DUCK_RELEASE,
  LOOP_BEATS,
  LOOP_SECONDS,
  STAB_CUTOFF_HZ,
  STAB_DECAY,
  STAB_ECHO_BEATS,
  STAB_ECHO_FEEDBACK,
  STAB_ECHO_TONE_HZ,
  STAB_LEVEL,
  STAB_SEMITONES,
} from "../config";
import { hnoise } from "../core/anim";
import { DRONE_HZ, droneDrive, droneHz, stepEvent, zoneSemitones } from "./pattern";

export { stepKind, type StepKind } from "./pattern";

export const BEAT_SECONDS = 60 / BPM;
export const EIGHTH_SECONDS = BEAT_SECONDS / 2;

/** Drone gain and lowpass cutoff for a drive in [0, 1] (cutoff swept exponentially). */
function droneVoicing(drive: number): { level: number; cutoff: number } {
  const [l0, l1] = DRONE_LEVEL;
  const [c0, c1] = DRONE_CUTOFF_HZ;
  return { level: l0 + (l1 - l0) * drive, cutoff: c0 * (c1 / c0) ** drive };
}

// Classic 808/909-inspired metallic inharmonic ratios for sizzling open hi-hat
const HAT_FREQS = [205.3, 304.4, 369.6, 522.7, 540.0, 800.0] as const;

function makeDriveCurve(amount = 14): Float32Array<ArrayBuffer> {
  const n = 512;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = ((Math.PI + amount) * x) / (Math.PI + amount * Math.abs(x));
  }
  return curve;
}

export class TechnoEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private masterFilter: BiquadFilterNode | null = null;
  private driveNode: WaveShaperNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private droneDuck: GainNode | null = null;
  private droneLevel: GainNode | null = null;
  private droneFilter: BiquadFilterNode | null = null;
  private droneOscs: OscillatorNode[] = [];
  private stabIn: GainNode | null = null;
  private lastActiveZone: number | null = null;
  private timerId: number | null = null;

  private nextStepTime = 0;
  private stepIdx = 0;
  private muted = true;
  private running = false;
  private paused = false;
  private currentTurbulence = 0;

  get isMuted(): boolean {
    return this.muted;
  }

  get isActive(): boolean {
    return this.running && !this.muted && this.ctx?.state === "running";
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    const ctx = new AudioCtx();
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 16000;
    filter.Q.value = 0.7;

    const drive = ctx.createWaveShaper();
    drive.curve = makeDriveCurve(12);
    drive.oversample = "2x";

    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : 0.44;

    filter.connect(drive);
    drive.connect(master);
    master.connect(ctx.destination);

    // Pre-generate 0.6 s white noise buffer for sizzling open hi-hat body
    const len = Math.floor(ctx.sampleRate * 0.6);
    const nBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const ch = nBuf.getChannelData(0);
    for (let i = 0; i < len; i++) ch[i] = hnoise(0x1337c0de, i) * 2 - 1;

    this.ctx = ctx;
    this.masterFilter = filter;
    this.driveNode = drive;
    this.masterGain = master;
    this.noiseBuf = nBuf;
    this.buildDrone(ctx, filter);
    this.buildStabBus(ctx, filter);
    return ctx;
  }

  /** Detuned saw stack -> stereo chorus -> resonant lowpass -> kick duck -> phrase level. */
  private buildDrone(ctx: AudioContext, out: AudioNode): void {
    const stack = ctx.createGain();
    stack.gain.value = 1 / 3;
    for (const cents of [-DRONE_DETUNE_CENTS, 0, DRONE_DETUNE_CENTS]) {
      const o = ctx.createOscillator();
      o.type = "sawtooth";
      o.frequency.value = DRONE_HZ;
      o.detune.value = cents;
      o.connect(stack);
      o.start();
      this.droneOscs.push(o);
    }

    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.Q.value = DRONE_RESONANCE;
    stack.connect(lp); // dry, centre
    DRONE_CHORUS_CYCLES.forEach((cycles, side) => {
      const delay = ctx.createDelay(DRONE_CHORUS_DELAY + DRONE_CHORUS_DEPTH + 0.01);
      delay.delayTime.value = DRONE_CHORUS_DELAY;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = cycles / LOOP_SECONDS;
      const depth = ctx.createGain();
      depth.gain.value = DRONE_CHORUS_DEPTH;
      lfo.connect(depth);
      depth.connect(delay.delayTime);
      lfo.start();
      const pan = ctx.createStereoPanner();
      pan.pan.value = side === 0 ? -0.7 : 0.7;
      stack.connect(delay);
      delay.connect(pan);
      pan.connect(lp);
    });

    const duck = ctx.createGain();
    const level = ctx.createGain();
    const rest = droneVoicing(0);
    level.gain.value = rest.level;
    lp.frequency.value = rest.cutoff;
    lp.connect(duck);
    duck.connect(level);
    level.connect(out);

    this.droneFilter = lp;
    this.droneDuck = duck;
    this.droneLevel = level;
  }

  /** Stab input -> dry + dub echo (feedback delay with a darkening lowpass in the loop). */
  private buildStabBus(ctx: AudioContext, out: AudioNode): void {
    const input = ctx.createGain();
    input.connect(out);
    const delay = ctx.createDelay(2);
    delay.delayTime.value = STAB_ECHO_BEATS * BEAT_SECONDS;
    const tone = ctx.createBiquadFilter();
    tone.type = "lowpass";
    tone.frequency.value = STAB_ECHO_TONE_HZ;
    const fb = ctx.createGain();
    fb.gain.value = STAB_ECHO_FEEDBACK;
    input.connect(delay);
    delay.connect(tone);
    tone.connect(fb);
    fb.connect(delay);
    tone.connect(out);
    this.stabIn = input;
  }

  /** Re-anchor the drone's phrase automation at the current loop position (after a resync). */
  private resetDrone(loopSec: number): void {
    if (!this.ctx || !this.droneLevel || !this.droneFilter) return;
    const now = this.ctx.currentTime;
    const v = droneVoicing(droneDrive(loopSec / BEAT_SECONDS));
    this.droneLevel.gain.cancelScheduledValues(now);
    this.droneLevel.gain.setValueAtTime(v.level, now);
    this.droneFilter.frequency.cancelScheduledValues(now);
    this.droneFilter.frequency.setValueAtTime(v.cutoff, now);
    const hz = droneHz(loopSec / BEAT_SECONDS);
    for (const o of this.droneOscs) {
      o.frequency.cancelScheduledValues(now);
      o.frequency.setValueAtTime(hz, now);
    }
    this.droneDuck?.gain.cancelScheduledValues(now);
    this.droneDuck?.gain.setValueAtTime(1, now);
  }

  /** Aligns audio scheduler phase onto the exact 140 BPM grid position of the visual loop. */
  resyncToLoopSec(loopSec: number): void {
    if (!this.ctx) return;
    const totalEighths = LOOP_BEATS * 2;
    const eighthFloat = (((loopSec / EIGHTH_SECONDS) % totalEighths) + totalEighths) % totalEighths;
    let nextIdx = Math.ceil(eighthFloat);
    let waitSec = (nextIdx - eighthFloat) * EIGHTH_SECONDS;
    if (waitSec < 0.012) {
      nextIdx += 1;
      waitSec += EIGHTH_SECONDS;
    }
    this.stepIdx = nextIdx % totalEighths;
    this.nextStepTime = this.ctx.currentTime + waitSec;
    this.resetDrone(loopSec);
  }

  async start(loopSec = 0): Promise<boolean> {
    const ctx = this.ensureContext();
    if (!ctx) return false;
    if (ctx.state === "suspended") {
      try {
        await ctx.resume();
      } catch {
        return false;
      }
    }
    if (ctx.state !== "running") return false;

    if (!this.running) {
      this.running = true;
      this.resyncToLoopSec(loopSec);
      this.timerId = window.setInterval(() => this.schedule(), 20);
    }
    this.syncGain();
    return true;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.syncGain();
  }

  async toggle(loopSec = 0): Promise<boolean> {
    if (!this.running || this.ctx?.state !== "running") {
      this.muted = false;
      return this.start(loopSec);
    }
    this.muted = !this.muted;
    this.syncGain();
    return !this.muted;
  }

  private syncGain(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setTargetAtTime(
      this.muted || this.paused ? 0.0 : 0.44,
      now,
      0.02,
    );
  }

  /** Keeps audio phase locked to visual loop time and modulates filter with quench/turbulence. */
  updateSync(
    loopSec: number,
    paused: boolean,
    signalGain: number,
    turbulence: number,
    activeZone: number | null = null,
  ): void {
    this.currentTurbulence = turbulence;
    if (activeZone !== this.lastActiveZone) {
      this.lastActiveZone = activeZone;
      if (activeZone !== null && this.ctx && this.isActive && !paused) {
        // Quantised onto the next unscheduled eighth of the audio clock
        this.triggerStab(Math.max(this.nextStepTime, this.ctx.currentTime + 0.005), activeZone);
      }
    }
    if (paused !== this.paused) {
      this.paused = paused;
      this.syncGain();
      if (!paused && this.ctx) {
        this.resyncToLoopSec(loopSec);
      }
    }
    if (!this.ctx || !this.masterFilter || this.ctx.state !== "running") return;

    // Gentle drift guard: if visual & audio beat phase diverge > 55 ms (e.g. tab switch), re-lock
    if (!paused && this.running) {
      const totalEighths = LOOP_BEATS * 2;
      const visEighth = (((loopSec / EIGHTH_SECONDS) % totalEighths) + totalEighths) % totalEighths;
      const dtToNext = this.nextStepTime - this.ctx.currentTime;
      const audEighth = (((this.stepIdx - dtToNext / EIGHTH_SECONDS) % totalEighths) + totalEighths) % totalEighths;
      let diff = (visEighth - audEighth) * EIGHTH_SECONDS;
      const period = LOOP_BEATS * BEAT_SECONDS;
      if (diff > period / 2) diff -= period;
      if (diff < -period / 2) diff += period;
      if (Math.abs(diff) > 0.055) {
        this.resyncToLoopSec(loopSec);
      }
    }

    const now = this.ctx.currentTime;
    const targetHz =
      signalGain < 0.15
        ? 220
        : Math.min(18500, 3800 + 11800 * Math.min(1, signalGain) + 3200 * turbulence);
    this.masterFilter.frequency.setTargetAtTime(targetHz, now, 0.035);
  }

  private schedule(): void {
    if (!this.ctx || this.ctx.state !== "running" || !this.running || this.paused) return;
    const lookahead = 0.095;
    const totalEighths = LOOP_BEATS * 2;
    while (this.nextStepTime < this.ctx.currentTime + lookahead) {
      const ev = stepEvent(this.stepIdx);
      if (ev.kind === "kick") {
        this.triggerKick(this.nextStepTime, ev.accent);
        this.duckDrone(this.nextStepTime);
      } else {
        this.triggerOpenHat(this.nextStepTime, ev.lift);
      }
      this.driveDrone(this.nextStepTime, this.stepIdx / 2, ev.land);
      this.nextStepTime += EIGHTH_SECONDS;
      this.stepIdx = (this.stepIdx + 1) % totalEighths;
    }
  }

  /** Sidechain: the drone drops under each kick and releases (mirrors `duckGain`). */
  private duckDrone(time: number): void {
    if (!this.droneDuck) return;
    this.droneDuck.gain.setValueAtTime(1 - DUCK_DEPTH, time);
    this.droneDuck.gain.setTargetAtTime(1, time, DUCK_RELEASE);
  }

  /**
   * Ramp the drone's phrase build to its value at this eighth (sample-accurate, on the audio
   * clock); on a landing hold the peak right up to the kick and cut there.
   */
  private driveDrone(time: number, beat: number, land: boolean): void {
    if (!this.droneLevel || !this.droneFilter) return;
    const v = droneVoicing(droneDrive(beat));
    if (land) {
      const peak = droneVoicing(1);
      this.droneLevel.gain.linearRampToValueAtTime(peak.level, time);
      this.droneFilter.frequency.exponentialRampToValueAtTime(peak.cutoff, time);
      this.droneLevel.gain.setValueAtTime(v.level, time);
      this.droneFilter.frequency.setValueAtTime(v.cutoff, time);
      for (const o of this.droneOscs) o.frequency.setValueAtTime(droneHz(beat), time); // new world, new key
      return;
    }
    this.droneLevel.gain.linearRampToValueAtTime(v.level, time);
    this.droneFilter.frequency.exponentialRampToValueAtTime(v.cutoff, time);
  }

  /** The active zone's note: a plucked saw pair with a sub, into the dub echo. */
  private triggerStab(time: number, zone: number): void {
    if (!this.ctx || !this.stabIn) return;
    const ctx = this.ctx;
    const hz = 440 * 2 ** ((STAB_SEMITONES + zoneSemitones(zone)) / 12);
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.Q.value = 4;
    lp.frequency.setValueAtTime(STAB_CUTOFF_HZ[1], time);
    lp.frequency.exponentialRampToValueAtTime(STAB_CUTOFF_HZ[0], time + STAB_DECAY);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(STAB_LEVEL, time + 0.004);
    env.gain.exponentialRampToValueAtTime(0.0001, time + STAB_DECAY);
    const voices: [OscillatorType, number, number][] = [
      ["sawtooth", hz, -7],
      ["sawtooth", hz, 7],
      ["sine", hz / 2, 0],
    ];
    for (const [type, f, cents] of voices) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = f;
      o.detune.value = cents;
      o.connect(lp);
      o.start(time);
      o.stop(time + STAB_DECAY + 0.02);
    }
    lp.connect(env);
    env.connect(this.stabIn);
  }

  private triggerKick(time: number, accent = false): void {
    if (!this.ctx || !this.masterFilter) return;
    const ctx = this.ctx;
    const peak = accent ? 1.12 : 0.96;

    // Tight, driving 140 BPM 909-style sub kick
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(accent ? 168 : 158, time);
    osc.frequency.exponentialRampToValueAtTime(54, time + 0.044);
    osc.frequency.exponentialRampToValueAtTime(40, time + 0.21);

    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(peak, time + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.34, time + 0.08);
    gain.gain.exponentialRampToValueAtTime(0.0008, time + 0.28);

    osc.connect(gain);
    gain.connect(this.masterFilter);
    osc.start(time);
    osc.stop(time + 0.3);

    // Punchy beater click transient
    const click = ctx.createOscillator();
    const clickGain = ctx.createGain();
    click.type = "triangle";
    click.frequency.setValueAtTime(1250, time);
    click.frequency.exponentialRampToValueAtTime(150, time + 0.015);
    clickGain.gain.setValueAtTime(accent ? 0.36 : 0.28, time);
    clickGain.gain.exponentialRampToValueAtTime(0.001, time + 0.017);

    click.connect(clickGain);
    clickGain.connect(this.masterFilter);
    click.start(time);
    click.stop(time + 0.02);
  }

  private triggerOpenHat(time: number, phraseEnd = false): void {
    if (!this.ctx || !this.masterFilter || !this.noiseBuf) return;
    const ctx = this.ctx;
    // Long, loud, sizzling warehouse 909 open hi-hat riding all the way up to the next kick
    const decay = Math.min(
      EIGHTH_SECONDS * 1.26,
      (phraseEnd ? 0.255 : 0.235) + 0.03 * this.currentTurbulence,
    );

    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.setValueAtTime(phraseEnd ? 5800 : 6200, time);

    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(9200, time);
    bp.Q.setValueAtTime(0.75, time);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.001, time);
    env.gain.linearRampToValueAtTime(phraseEnd ? 0.66 : 0.58, time + 0.004);
    env.gain.exponentialRampToValueAtTime(phraseEnd ? 0.38 : 0.32, time + decay * 0.62);
    env.gain.exponentialRampToValueAtTime(0.001, time + decay);

    // Metallic 6-oscillator cluster
    const metalBus = ctx.createGain();
    metalBus.gain.value = 0.34;
    for (const freq of HAT_FREQS) {
      const o = ctx.createOscillator();
      o.type = "square";
      o.frequency.setValueAtTime(freq * 1.48, time);
      o.connect(metalBus);
      o.start(time);
      o.stop(time + decay + 0.02);
    }

    // Crisp noise hiss layer
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuf;
    const noiseGain = ctx.createGain();
    noiseGain.gain.value = 0.88;

    metalBus.connect(hp);
    noise.connect(noiseGain);
    noiseGain.connect(hp);
    hp.connect(bp);
    bp.connect(env);
    env.connect(this.masterFilter);

    noise.start(time);
    noise.stop(time + decay + 0.02);
  }

  dispose(): void {
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    this.running = false;
    this.driveNode?.disconnect();
    this.masterFilter?.disconnect();
    this.masterGain?.disconnect();
    this.ctx?.close().catch(() => {});
    this.ctx = null;
  }
}
