/** 140 BPM four-on-the-floor kick + sizzling offbeat open hi-hat Web Audio synth, phase-locked to the visual loop. */

export const BPM = 140;
export const LOOP_BEATS = 112; // exact 7 x 16-beat cycles = 48.0 s = 1440 frames at 30 fps
export const BEAT_SECONDS = 60 / BPM;
export const EIGHTH_SECONDS = BEAT_SECONDS / 2;

export type StepKind = "kick" | "open-hat";

export function stepKind(eighthIdx: number): StepKind {
  return ((eighthIdx % 2) + 2) % 2 === 0 ? "kick" : "open-hat";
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
    let s = 0x1337c0de;
    for (let i = 0; i < len; i++) {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      ch[i] = (s / 4294967296) * 2 - 1;
    }

    this.ctx = ctx;
    this.masterFilter = filter;
    this.driveNode = drive;
    this.masterGain = master;
    this.noiseBuf = nBuf;
    return ctx;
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
  ): void {
    this.currentTurbulence = turbulence;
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
      const kind = stepKind(this.stepIdx);
      const step = this.stepIdx; // 0..223 (112 beats = 48 + 32 + 32)
      if (kind === "kick") {
        // Accent macro-cycle Beat 1 landings (beats 0, 48, 80) and Bar 8 Beat 4 dive launches (beats 47, 79, 111)
        const isAccent =
          step === 0 || step === 96 || step === 160 || step === 94 || step === 158 || step === 222;
        this.triggerKick(this.nextStepTime, isAccent);
      } else {
        // Lift offbeat open hi-hat on Bar 8 Beat 3.5 lock (93, 157, 221) and Beat 4.5 pre-landing (95, 159, 223)
        const isLift =
          step === 93 || step === 157 || step === 221 || step === 95 || step === 159 || step === 223;
        this.triggerOpenHat(this.nextStepTime, isLift);
      }
      this.nextStepTime += EIGHTH_SECONDS;
      this.stepIdx = (this.stepIdx + 1) % totalEighths;
    }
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
