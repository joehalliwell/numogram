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
  BASS_CUTOFF_HZ,
  BASS_ENV_DECAY,
  BASS_ENV_OCTAVES,
  BASS_GATE,
  BASS_LEVEL,
  BASS_RESONANCE,
  BASS_SUB,
  STAB_DECAY,
  ECHO_SENDS,
  SCORE_ECHO_SENDS,
  SCORE_ROOM_SENDS,
  SCORE_SWARM_TAU,
  VOICE_BUS,
  BIG_VERB_HIGH_CUT_HZ,
  WHINE_LEVEL,
  PAN_WHINE_LEVEL,
  MOTOR_STEREO,
  MOTOR_FILTER_HZ,
  MOTOR_FILTER_Q,
  DEEP_BUBBLE_LEVEL,
  DEEP_HUM_FORMANTS_HZ,
  DEEP_HUM_LEVEL,
  BUZZ_FLOOR,
  CORE_LEVEL,
  CORE_OCTAVES,
  CORE_PARTIALS,
  CORE_SWELL_CYCLES,
  VOID_HZ,
  VOID_LEVEL,
  HOOVER_CHORUS,
  HOOVER_OSC_GAINS,
  HOOVER_PWM_DEPTH,
  HOOVER_PWM_HZ,
  HOOVER_CUTOFF_HZ,
  HOOVER_HOLD,
  HOOVER_SUSTAIN,
  HOOVER_DECAY,
  HOOVER_DRIVE,
  HOOVER_LEVEL,
  HOOVER_OCTAVES,
  HOOVER_FROM,
  HOOVER_TO,
  BUZZ_LEVEL,
  BUZZ_OCTAVES,
  BUZZ_Q,
  BUZZ_SWIRL_CYCLES,
  BUZZ_SWIRL_HZ,
  BUZZ_WING_HZ,
  EYE_SUB_LEVEL,
  EYE_TCH_LEVEL,
  BREATH_CUTOFF_HZ,
  BREATH_GLIDE,
  BREATH_LEVEL,
  BREATH_NOISE,
  BREATH_OCTAVES,
  DEEP_HUM_Q,
  WOBBLE_CYCLES,
  WOBBLE_DEPTH,
  ZONES,
  SNARE_BODY,
  SNARE_BODY_HZ,
  SNARE_CRACK_HZ,
  SNARE_DECAY,
  SNARE_LEVEL,
  ARP_CUTOFF_HZ,
  ARP_ENV_OCTAVES,
  ARP_RESONANCE,
  ARP_DECAY,
  ARP_LEVEL,
  ARP_OCTAVES,
  KLAXON_BEND,
  KLAXON_ATTACK,
  KLAXON_LOW_CUT_HZ,
  KLAXON_PRESENCE_DB,
  KLAXON_PRESENCE_HZ,
  KLAXON_RASP_HZ,
  KLAXON_RASP_Q,
  KLAXON_DETUNE_CENTS,
  KLAXON_DRIVE,
  KLAXON_DRIVE_CURVE,
  KLAXON_LEVEL,
  KLAXON_OCTAVES,
  KLAXON_SECONDS,
  KLAXON_SUB,
  BIG_VERB_DAMP,
  BIG_VERB_LOW_CUT_HZ,
  BIG_VERB_MIX,
  BIG_VERB_SECONDS,
  KERCHUNK_CLANG_DECAY,
  KERCHUNK_CLANG_HZ,
  KERCHUNK_CRACKS,
  KERCHUNK_DRAG_EIGHTHS,
  KERCHUNK_GROAN_DRIVE,
  KERCHUNK_KER_EIGHTHS,
  KERCHUNK_CLICK,
  KERCHUNK_GROAN_HZ,
  KERCHUNK_JUDDER,
  KERCHUNK_LEVEL,
  KERCHUNK_RATTLE,
  KERCHUNK_SCREECH_HZ,
  KERCHUNK_SCREECH_Q,
  KERCHUNK_THUD_HZ,
  SWEEP_HZ,
  SWEEP_LEVEL,
  SWEEP_Q,
  ROOM_SENDS,
  SEGMENTS,
  STAB_LEVEL,
  STAB_SEMITONES,
} from "../config";
import { hnoise } from "../core/anim";
import type { Itinerary } from "../core/itinerary";
import type { Acoustic } from "../core/types";
import {
  DRONE_HZ,
  droneDrive,
  droneHz,
  impulseResponse,
  musicBusSwarm,
  stepEvent,
  worldAcoustic,
  scoreAcoustic,
  zoneSemitones,
  bassHz,
  bassNote,
  segmentOf,
  arpNote,
  phraseProgress,
  bubbleAt,
  buzzGate,
  hooverAt,
  eyeFall,
  tchAt,
  breathLine,
  breathSwell,
  servoWhine,
  panWhine,
  entryVoice,
  hatAt,
  snareAt,
  klaxonAt,
  sweepFade,
  sweepPos,
  stabMotif,
} from "./pattern";

type Voice = keyof typeof VOICE_BUS;

/** A servo motor voice. */
interface Motor {
  oscs: [OscillatorNode, number][];
  flutter: OscillatorNode;
  level: GainNode;
  filters: BiquadFilterNode[];
}

/** The world's acoustic space: dry bus through the air band, a room per world, one dub echo. */
/** One FX chain: in -> air band -> wobble -> out, a convolver room per acoustic, one dub echo. */
interface Chain {
  in: GainNode;
  airLow: BiquadFilterNode;
  airHigh: BiquadFilterNode;
  wobbleDepth: GainNode;
  /** One room: on a landing it loads the new world's impulse response, cutting the old world's tail. */
  room: { send: GainNode; conv: ConvolverNode; acoustic: Acoustic | null };
  roomSend: Record<string, GainNode>;
  /** The echo's return (muted across a landing so the old world's repeats drain out unheard). */
  echoOut: GainNode;
  echoSend: Record<string, GainNode>;
  echoDelay: DelayNode;
  echoTone: BiquadFilterNode;
  echoFb: GainNode;
}

interface Space {
  /** Non-diegetic dry sound and machinery's dry signal: straight to the master bus. */
  instrumentIn: GainNode;
  /** The lab (zone motif, servos): outside the worlds, straight to the master gain, no filter or drive. */
  labIn: GainNode;
  /** The world's own (diegetic) sounds. */
  world: Chain;
  /** The non-diegetic rhythm track: its own chain, coloured per zone. */
  score: Chain;
  /** Low-pass filter and gain on the music (score) bus driven by visual swarm gain. */
  scoreSwarmFilter: BiquadFilterNode;
  scoreSwarmGain: GainNode;
  /** The big machine reverb send (klaxon, landing ker-chunk), independent of the world's room. */
  bigVerb: GainNode;
}

/** Every distinct acoustic, world and score (its index seeds its room's impulse response). */
const ACOUSTICS = [...new Set(Object.values(ZONES).flatMap((e) => [e.acoustic, e.score ?? e.acoustic]))];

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
  private space: Space | null = null;
  private bass: {
    saw: OscillatorNode;
    sub: OscillatorNode;
    filter: BiquadFilterNode;
    env: GainNode;
  } | null = null;
  private kerchunks = 0; // seeds each landing's drag (deterministic, never the same twice running)
  private groanCurve: Float32Array<ArrayBuffer> | null = null;
  private hooverCurve: Float32Array<ArrayBuffer> | null = null;
  private hooverBus: GainNode | null = null;
  private irCache = new Map<Acoustic, AudioBuffer>();
  private hooverDuck: GainNode | null = null;
  private hooverEnv: GainNode | null = null; // the sounding stab, choked by the next (monophonic)
  private klaxonCurve: Float32Array<ArrayBuffer> | null = null;
  // Zone voices: built when their world starts, stopped and dropped on the landing out of it
  private sweep: { filter: BiquadFilterNode; duck: GainNode; level: GainNode; sources: AudioScheduledSourceNode[] } | null = null;
  private hum: { oscs: OscillatorNode[]; level: GainNode; sources: AudioScheduledSourceNode[] } | null = null;
  private buzz: { oscs: OscillatorNode[]; gate: GainNode; sources: AudioScheduledSourceNode[] } | null = null;
  private eye: { sub: OscillatorNode; level: GainNode; sources: AudioScheduledSourceNode[] } | null = null;
  private core: { oscs: OscillatorNode[]; level: GainNode; sources: AudioScheduledSourceNode[] } | null = null;
  private voidVoice: { level: GainNode; sources: AudioScheduledSourceNode[] } | null = null;
  private noiseLoops = new Map<number, AudioBuffer>();
  private breath: { oscs: OscillatorNode[]; breathBp: BiquadFilterNode; strings: BiquadFilterNode; level: GainNode; sources: AudioScheduledSourceNode[] } | null = null;
  private motors: Partial<Record<keyof typeof MOTOR_STEREO, Motor>> = {};
  private lastActiveZone: number | null = null;
  /** The last zone whose motif played (a pick or the handover): never announce the same one twice running. */
  private announced: number | null = null;
  private itinerary: Itinerary | null = null;
  /** Loop count of the step being scheduled, and the visuals' latest loop count. */
  private loop = 0;
  private visLoop = 0;
  /** Zone of the world the step being scheduled sits in (undefined: follow the lore). */
  private stepZone: number | undefined = undefined;
  private timerId: number | null = null;

  private nextStepTime = 0;
  /** Eighths of music scheduled since the engine started (a running count, not loop position). */
  private eighthsPlayed = 0;
  private stepIdx = 0;
  private muted = true;
  private running = false;
  private paused = false;
  private currentTurbulence = 0;
  private swarmGain = 1;
  private swarmInBoot = false;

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
    this.space = this.buildSpace(ctx, filter, master);
    this.buildDrone(ctx);
    this.buildBass(ctx);
    for (const k of Object.keys(MOTOR_STEREO) as (keyof typeof MOTOR_STEREO)[]) {
      this.motors[k] = this.buildMotor(ctx, MOTOR_STEREO[k]);
    }
    this.applyAcoustic(ctx.currentTime, 0);
    return ctx;
  }

  /** Detuned saw stack -> stereo chorus -> resonant lowpass -> kick duck -> phrase level. */
  private buildDrone(ctx: AudioContext): void {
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
    this.route(level, "drone");

    this.droneFilter = lp;
    this.droneDuck = duck;
    this.droneLevel = level;
  }

  /**
   * Two FX chains (the world's, and the rhythm track's own) sharing the room impulse responses,
   * plus the dry bus and the machinery reverb. Each chain: in -> air band (highpass floor, lowpass
   * ceiling) -> wobble -> out; per-voice sends feed a convolver room per acoustic (only the current
   * one is fed, so the last rings out) and a dub echo (feedback delay, darkening lowpass in the
   * loop); rooms and echo return into the chain.
   */
  private buildSpace(ctx: AudioContext, out: AudioNode, master: AudioNode): Space {
    const labIn = ctx.createGain();
    labIn.connect(master);
    const instrumentIn = ctx.createGain();
    instrumentIn.connect(out);
    const world = this.buildChain(ctx, out, ROOM_SENDS, ECHO_SENDS);
    const scoreSwarmFilter = ctx.createBiquadFilter();
    scoreSwarmFilter.type = "lowpass";
    scoreSwarmFilter.Q.value = 0.7;
    const scoreSwarmGain = ctx.createGain();
    const initialSwarm = musicBusSwarm(this.swarmGain, this.swarmInBoot);
    scoreSwarmFilter.frequency.value = initialSwarm.cutoffHz;
    scoreSwarmGain.gain.value = initialSwarm.gain;
    scoreSwarmFilter.connect(scoreSwarmGain);
    scoreSwarmGain.connect(out);
    const score = this.buildChain(ctx, scoreSwarmFilter, SCORE_ROOM_SENDS, SCORE_ECHO_SENDS);

    const bigVerb = ctx.createGain();
    bigVerb.gain.value = BIG_VERB_MIX;
    const kir = impulseResponse(BIG_VERB_SECONDS, BIG_VERB_DAMP, ctx.sampleRate, 0x4b1a);
    const kbuf = ctx.createBuffer(2, kir[0].length, ctx.sampleRate);
    kbuf.copyToChannel(kir[0], 0);
    kbuf.copyToChannel(kir[1], 1);
    const kconv = ctx.createConvolver();
    kconv.buffer = kbuf;
    const kcut = ctx.createBiquadFilter();
    kcut.type = "highpass";
    kcut.frequency.value = BIG_VERB_LOW_CUT_HZ;
    const khi = ctx.createBiquadFilter();
    khi.type = "lowpass";
    khi.frequency.value = BIG_VERB_HIGH_CUT_HZ;
    bigVerb.connect(kconv);
    kconv.connect(kcut);
    kcut.connect(khi);
    khi.connect(instrumentIn); // machinery reverb is not the zone's: no air band, no wobble
    return { instrumentIn, labIn, world, score, scoreSwarmFilter, scoreSwarmGain, bigVerb };
  }

  private buildChain(
    ctx: AudioContext,
    out: AudioNode,
    roomSends: Readonly<Record<string, number>>,
    echoSends: Readonly<Record<string, number>>,
  ): Chain {
    const input = ctx.createGain();
    const airLow = ctx.createBiquadFilter();
    airLow.type = "highpass";
    const airHigh = ctx.createBiquadFilter();
    airHigh.type = "lowpass";
    // Wobble: a slowly modulated short delay on the chain (vibrato; depth 0 = still)
    const wobble = ctx.createDelay(0.05);
    wobble.delayTime.value = 0.012;
    const wobbleLfo = ctx.createOscillator();
    wobbleLfo.frequency.value = WOBBLE_CYCLES / LOOP_SECONDS;
    const wobbleDepth = ctx.createGain();
    wobbleDepth.gain.value = 0;
    wobbleLfo.connect(wobbleDepth);
    wobbleDepth.connect(wobble.delayTime);
    wobbleLfo.start();
    input.connect(airLow);
    airLow.connect(airHigh);
    airHigh.connect(wobble);
    wobble.connect(out);

    const roomBus = ctx.createGain();
    const roomSend: Record<string, GainNode> = {};
    for (const [v, level] of Object.entries(roomSends)) {
      const g = ctx.createGain();
      g.gain.value = level;
      g.connect(roomBus);
      roomSend[v] = g;
    }
    const conv = ctx.createConvolver();
    const send = ctx.createGain();
    send.gain.value = 0;
    roomBus.connect(send);
    send.connect(conv);
    conv.connect(input);
    const room = { send, conv, acoustic: null as Acoustic | null };

    const echoIn = ctx.createGain();
    const echoDelay = ctx.createDelay(4);
    const echoTone = ctx.createBiquadFilter();
    echoTone.type = "lowpass";
    const echoFb = ctx.createGain();
    echoIn.connect(echoDelay);
    echoDelay.connect(echoTone);
    echoTone.connect(echoFb);
    echoFb.connect(echoDelay);
    const echoOut = ctx.createGain();
    echoTone.connect(echoOut);
    echoOut.connect(input);
    const echoSend: Record<string, GainNode> = {};
    for (const [v, level] of Object.entries(echoSends)) {
      const g = ctx.createGain();
      g.gain.value = level;
      g.connect(echoIn);
      echoSend[v] = g;
    }
    return { in: input, airLow, airHigh, wobbleDepth, room, roomSend, echoOut, echoSend, echoDelay, echoTone, echoFb };
  }

  /**
   * Connect a voice's output to its bus (VOICE_BUS): lab straight to the master gain; instrument dry; score through the rhythm
   * track's chain; zone through the world's chain; machine dry + machinery reverb.
   */
  private route(node: AudioNode, voice: Voice): void {
    if (!this.space) return;
    const sp = this.space;
    const bus = VOICE_BUS[voice];
    if (bus === "zone" || bus === "score") {
      const chain = bus === "zone" ? sp.world : sp.score;
      node.connect(chain.in);
      const room = chain.roomSend[voice];
      if (room) node.connect(room);
      const echo = chain.echoSend[voice];
      if (echo) node.connect(echo);
      return;
    }
    if (bus === "lab") {
      node.connect(sp.labIn);
      return;
    }
    node.connect(sp.instrumentIn);
    if (bus === "machine") node.connect(sp.bigVerb);
  }

  /** Set a chain to an acoustic at `time` (a cut). */
  private setChain(c: Chain, a: Acoustic, time: number): void {
    c.wobbleDepth.gain.setValueAtTime(a.wobble * WOBBLE_DEPTH, time);
    c.room.send.gain.setValueAtTime(a.roomMix, time);
    if (c.room.acoustic !== a) {
      // A new world: cut the old one's room and echo dead at `time`
      const first = c.room.acoustic === null;
      const old = c.room.acoustic;
      c.room.acoustic = a;
      const buf = this.roomIR(a);
      const swap = () => {
        c.room.conv.buffer = buf; // reloading the impulse response drops the old tail
      };
      const wait = first || !this.ctx ? 0 : Math.max(0, time - this.ctx.currentTime);
      if (wait <= 0.002) swap();
      else window.setTimeout(swap, wait * 1000);
      if (old) {
        const drain = old.echoBeats * BEAT_SECONDS + 0.02;
        c.echoOut.gain.setValueAtTime(0, time);
        c.echoOut.gain.setValueAtTime(1, time + drain);
        c.echoFb.gain.setValueAtTime(0, time);
        c.echoFb.gain.setValueAtTime(a.echoFeedback, time + drain);
      } else c.echoFb.gain.setValueAtTime(a.echoFeedback, time);
    } else c.echoFb.gain.setValueAtTime(a.echoFeedback, time);
    c.echoDelay.delayTime.setValueAtTime(a.echoBeats * BEAT_SECONDS, time);
    c.echoTone.frequency.setValueAtTime(a.echoToneHz, time);
    c.airLow.frequency.setValueAtTime(a.lowCutHz, time);
    c.airHigh.frequency.setValueAtTime(a.highCutHz, time);
  }

  /** An acoustic's room impulse response, built the first time a world needs it and kept. */
  private roomIR(a: Acoustic): AudioBuffer {
    const ctx = this.ctx!;
    let buf = this.irCache.get(a);
    if (!buf) {
      const ir = impulseResponse(a.roomSeconds, a.roomDamp, ctx.sampleRate, 0x900d + ACOUSTICS.indexOf(a));
      buf = ctx.createBuffer(2, ir[0].length, ctx.sampleRate);
      buf.copyToChannel(ir[0], 0);
      buf.copyToChannel(ir[1], 1);
      this.irCache.set(a, buf);
    }
    return buf;
  }

  /** Switch both chains to the zone of the world playing at `beat`, at `time` (a cut, like the drone's). */
  private applyAcoustic(time: number, beat: number): void {
    if (!this.space) return;
    this.setChain(this.space.world, worldAcoustic(beat, this.stepZone), time);
    this.setChain(this.space.score, scoreAcoustic(beat, this.stepZone), time);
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
    const hz = droneHz(loopSec / BEAT_SECONDS, this.zoneAt(Math.floor(loopSec / EIGHTH_SECONDS)));
    for (const o of this.droneOscs) {
      o.frequency.cancelScheduledValues(now);
      o.frequency.setValueAtTime(hz, now);
    }
    this.applyAcoustic(now, loopSec / BEAT_SECONDS);
    this.driveSweep(now, loopSec / BEAT_SECONDS, true);
    this.driveBreath(now, loopSec / BEAT_SECONDS, true);
    this.driveEye(now, loopSec / BEAT_SECONDS, true);
    this.driveTextures(now, loopSec / BEAT_SECONDS, true);
    this.gateBuzz(now, Math.floor(loopSec / (EIGHTH_SECONDS / 2)), true);
    this.sweep?.duck.gain.cancelScheduledValues(now);
    this.sweep?.duck.gain.setValueAtTime(1, now);
    this.hooverDuck?.gain.cancelScheduledValues(now);
    this.hooverDuck?.gain.setValueAtTime(1, now);
    if (this.bass) {
      this.bass.env.gain.cancelScheduledValues(now);
      this.bass.env.gain.setValueAtTime(0, now);
      for (const p of [this.bass.saw.frequency, this.bass.sub.frequency, this.bass.filter.frequency]) {
        p.cancelScheduledValues(now);
      }
    }
    this.droneDuck?.gain.cancelScheduledValues(now);
    this.droneDuck?.gain.setValueAtTime(1, now);
  }

  /** Aligns audio scheduler phase onto the exact beat-grid position of the visual loop. */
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
    this.loop = this.visLoop + Math.floor(nextIdx / totalEighths);
    this.stepIdx = nextIdx % totalEighths;
    this.nextStepTime = this.ctx.currentTime + waitSec;
    this.stepZone = this.zoneAt(this.stepIdx);
    this.resetDrone(loopSec);
  }

  async start(loopSec = 0, initialSwarmGain?: number): Promise<boolean> {
    if (initialSwarmGain !== undefined) {
      this.swarmGain = initialSwarmGain;
      this.swarmInBoot = initialSwarmGain < 1;
    }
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

  /** Keeps audio phase locked to visual loop time and pulls up the music bus with swarm gain. */
  updateSync(
    loopSec: number,
    paused: boolean,
    signalGain: number,
    turbulence: number,
    activeZone: number | null = null,
    loopCount = 0,
    inBoot = false,
  ): void {
    this.currentTurbulence = turbulence;
    this.visLoop = loopCount;
    this.swarmGain = signalGain;
    this.swarmInBoot = inBoot;
    if (activeZone !== this.lastActiveZone) {
      this.lastActiveZone = activeZone;
      if (activeZone !== null && !paused) this.announce(activeZone);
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
    const masterHz = Math.min(18500, 15600 + 2900 * turbulence);
    this.masterFilter.frequency.setTargetAtTime(masterHz, now, 0.035);

    if (this.space) {
      const { gain, cutoffHz } = musicBusSwarm(signalGain, inBoot);
      this.space.scoreSwarmFilter.frequency.setTargetAtTime(cutoffHz, now, SCORE_SWARM_TAU);
      this.space.scoreSwarmGain.gain.setTargetAtTime(gain, now, SCORE_SWARM_TAU);
    }
  }

  private schedule(): void {
    if (!this.ctx || this.ctx.state !== "running" || !this.running || this.paused) return;
    const lookahead = 0.095;
    const totalEighths = LOOP_BEATS * 2;
    while (this.nextStepTime < this.ctx.currentTime + lookahead) {
      this.stepZone = this.zoneAt(this.stepIdx);
      const ev = stepEvent(this.stepIdx);
      if (ev.kind === "kick") {
        this.triggerKick(this.nextStepTime, ev.accent);
        this.duckDrone(this.nextStepTime);
      } else if (hatAt(this.eighthsPlayed, this.stepIdx)) {
        this.triggerOpenHat(this.nextStepTime, ev.lift);
      }
      if (snareAt(this.eighthsPlayed, this.stepIdx)) this.triggerSnare(this.nextStepTime);
      this.eighthsPlayed++;
      this.driveDrone(this.nextStepTime, this.stepIdx / 2, ev.land);
      if (ev.land) this.applyAcoustic(this.nextStepTime, this.stepIdx / 2);
      // The ker-chunk starts dragging KERCHUNK_DRAG_EIGHTHS before a landing and seats on it
      if (stepEvent(this.stepIdx + KERCHUNK_DRAG_EIGHTHS).land) {
        this.triggerKerchunk(this.nextStepTime, this.nextStepTime + KERCHUNK_DRAG_EIGHTHS * EIGHTH_SECONDS);
      }
      this.driveSweep(this.nextStepTime, this.stepIdx / 2, ev.land);
      this.driveHum(this.nextStepTime, this.stepIdx / 2, ev.land);
      this.driveEye(this.nextStepTime, this.stepIdx / 2, ev.land);
      this.driveTextures(this.nextStepTime, this.stepIdx / 2, ev.land);
      this.driveBreath(this.nextStepTime, this.stepIdx / 2, ev.land);
      const hoover = hooverAt(this.stepIdx, this.stepZone);
      if (hoover) this.triggerHoover(this.nextStepTime, this.stepIdx / 2, hoover.semis, hoover.vel);
      if (klaxonAt(this.stepIdx, this.stepZone)) this.triggerKlaxon(this.nextStepTime, this.stepIdx / 2);
      for (let j = 0; j < 2; j++) {
        const s = this.stepIdx * 2 + j;
        const t16 = this.nextStepTime + (j * EIGHTH_SECONDS) / 2;
        this.playBass(t16, s);
        const arp = arpNote(s, this.stepZone);
        if (arp) this.triggerArp(t16, s, arp.semis, arp.vel);
        const bubble = bubbleAt(s, this.stepZone);
        if (bubble !== null) this.triggerBubble(t16, bubble);
        this.gateBuzz(t16, s, ev.land && j === 0);
        if (tchAt(s, this.stepZone)) this.triggerTch(t16);
      }
      this.nextStepTime += EIGHTH_SECONDS;
      this.stepIdx = (this.stepIdx + 1) % totalEighths;
      if (this.stepIdx === 0) this.loop++;
    }
  }

  /** Steer by `it`: each scheduled step plays the world its absolute index lands in. */
  setItinerary(it: Itinerary | null): void {
    this.itinerary = it;
  }

  /** The zone of the world loop eighth `e` (of the loop being scheduled) sits in. */
  private zoneAt(e: number): number | undefined {
    if (!this.itinerary) return undefined;
    return this.itinerary.from(this.loop * SEGMENTS.length + segmentOf(e / 2));
  }

  /** Play `zone`'s motif on the next unscheduled eighth, unless it was the last one announced. */
  announce(zone: number): void {
    if (zone === this.announced || !this.ctx || !this.isActive || this.paused) return;
    this.announced = zone;
    this.triggerStab(Math.max(this.nextStepTime, this.ctx.currentTime + 0.005), zone);
  }

  /** Sidechain: the drone drops under each kick and releases (mirrors `duckGain`). */
  private duckDrone(time: number): void {
    for (const duck of [this.droneDuck, this.sweep?.duck, this.hooverDuck]) {
      if (!duck) continue;
      duck.gain.setValueAtTime(1 - DUCK_DEPTH, time);
      duck.gain.setTargetAtTime(1, time, DUCK_RELEASE);
    }
  }

  /** Build a zone voice if its world wants it now (null otherwise): `x ??= this.summon(want, build)`. */
  private summon<T>(want: boolean, build: () => T): T | null {
    return want && this.ctx && this.space ? build() : null;
  }

  /** Stop a zone voice's sources just after `time` (its world is over) and drop it. */
  private dismiss(v: { sources: AudioScheduledSourceNode[] }, time: number): null {
    for (const src of v.sources) src.stop(time + 0.05);
    return null;
  }

  /** A looped hnoise buffer (`seconds` long, seeded), generated once and kept. */
  private noiseLoop(seconds: number, seed: number): AudioBuffer {
    const ctx = this.ctx!;
    let buf = this.noiseLoops.get(seed);
    if (!buf) {
      const len = Math.floor(ctx.sampleRate * seconds);
      buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < len; i++) ch[i] = hnoise(seed, i) * 2 - 1;
      this.noiseLoops.set(seed, buf);
    }
    return buf;
  }

  /** Looped white noise -> resonant band-pass (the sweep) -> kick duck -> level (0 outside its world). */
  private buildSweep(ctx: AudioContext): NonNullable<TechnoEngine["sweep"]> {
    const src = ctx.createBufferSource();
    src.buffer = this.noiseLoop(7.3, 0x5ee9); // long: a short periodic loop is audible under a resonant band-pass
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.Q.value = SWEEP_Q;
    filter.frequency.value = SWEEP_HZ[0];
    const duck = ctx.createGain();
    const level = ctx.createGain();
    level.gain.value = 0;
    src.connect(filter);
    filter.connect(duck);
    duck.connect(level);
    this.route(level, "sweep");
    src.start();
    return { filter, duck, level, sources: [src] };
  }

  /** Ramp the sweep to its value at this eighth; jump on a landing (or a resync). */
  private driveSweep(time: number, beat: number, jump: boolean): void {
    const p = sweepPos(beat, this.stepZone);
    if (!(this.sweep ??= this.summon(p !== null, () => this.buildSweep(this.ctx!)))) return;
    const level = p === null ? 0 : SWEEP_LEVEL * sweepFade(beat);
    const hz = SWEEP_HZ[0] * (SWEEP_HZ[1] / SWEEP_HZ[0]) ** (p ?? 0);
    const { filter, level: g } = this.sweep;
    if (jump) {
      g.gain.cancelScheduledValues(time);
      filter.frequency.cancelScheduledValues(time);
      g.gain.setValueAtTime(level, time);
      filter.frequency.setValueAtTime(hz, time);
    } else {
      g.gain.linearRampToValueAtTime(level, time);
      filter.frequency.exponentialRampToValueAtTime(hz, time);
    }
    if (p === null && jump) this.sweep = this.dismiss(this.sweep, time);
  }

  /** A servo motor: square + detuned 2nd + faint 3rd harmonic, a gear-tooth flutter, silent until driven. */
  private buildMotor(ctx: AudioContext, stereo: number): Motor {
    const level = ctx.createGain();
    level.gain.value = 0;
    const tone = ctx.createGain();
    const flutter = ctx.createOscillator();
    const flutterDepth = ctx.createGain();
    flutterDepth.gain.value = 0.25;
    flutter.connect(flutterDepth);
    flutterDepth.connect(tone.gain);
    tone.gain.value = 0.75;
    flutter.start();
    const oscs: [OscillatorNode, number][] = [];
    for (const [type, mult, amp] of [["square", 1, 0.5], ["sawtooth", 2.013, 0.3], ["sine", 3, 0.15]] as const) {
      const o = ctx.createOscillator();
      o.type = type;
      const g = ctx.createGain();
      g.gain.value = amp;
      o.connect(g);
      g.connect(tone);
      o.start();
      oscs.push([o, mult]);
    }
    // Heavy filter: two resonant low-pass stages (24 dB/octave), opening a little with effort
    const filters = [0, 1].map(() => {
      const f = ctx.createBiquadFilter();
      f.type = "lowpass";
      f.frequency.value = MOTOR_FILTER_HZ[0];
      f.Q.value = MOTOR_FILTER_Q;
      return f;
    });
    const pan = ctx.createStereoPanner();
    pan.pan.value = stereo;
    tone.connect(filters[0]);
    filters[0].connect(filters[1]);
    filters[1].connect(level);
    level.connect(pan);
    this.route(pan, "servo"); // the lab: outside the worlds, no FX at all
    return { oscs, flutter, level, filters };
  }

  private driveMotor(m: Motor | undefined, w: { level: number; hz: number }, peak: number, now: number): void {
    if (!m) return;
    m.level.gain.setTargetAtTime(this.paused ? 0 : w.level * peak, now, 0.04);
    for (const [o, mult] of m.oscs) o.frequency.setTargetAtTime(w.hz * mult, now, 0.05);
    m.flutter.frequency.setTargetAtTime(w.hz / 12, now, 0.05); // gear teeth
    const cut = MOTOR_FILTER_HZ[0] * (MOTOR_FILTER_HZ[1] / MOTOR_FILTER_HZ[0]) ** w.level;
    for (const f of m.filters) f.frequency.setTargetAtTime(cut, now, 0.05);
  }

  /**
   * Drive the servo motors from their effort (called every frame; silent while paused): the roll
   * servo from the frame's RollState, the pan servos from the tracker's per-axis error.
   */
  updateServos(
    roll: { angle: number; target: number; servo: number },
    panErr: { x: number; y: number; tracking: boolean },
  ): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this.driveMotor(this.motors.roll, servoWhine(roll), WHINE_LEVEL, now);
    this.driveMotor(this.motors.panX, panWhine(panErr.x, panErr.tracking), PAN_WHINE_LEVEL, now);
    this.driveMotor(this.motors.panY, panWhine(panErr.y, panErr.tracking), PAN_WHINE_LEVEL, now);
  }

  /** The breath line: three detuned saws (soft strings) plus breath noise around the note (0 outside breath worlds). */
  private buildBreath(ctx: AudioContext): NonNullable<TechnoEngine["breath"]> {
    const level = ctx.createGain();
    level.gain.value = 0;
    const strings = ctx.createBiquadFilter();
    strings.type = "lowpass";
    strings.frequency.value = BREATH_CUTOFF_HZ;
    strings.Q.value = 0.7;
    strings.connect(level);
    const oscs = [-12, 0, 12].map((cents) => {
      const o = ctx.createOscillator();
      o.type = "sawtooth";
      o.detune.value = cents;
      o.frequency.value = DRONE_HZ * 8;
      const g = ctx.createGain();
      g.gain.value = 1 / 3;
      o.connect(g);
      g.connect(strings);
      o.start();
      return o;
    });
    const src = ctx.createBufferSource();
    src.buffer = this.noiseLoop(5.3, 0xb4ea7);
    src.loop = true;
    const breathBp = ctx.createBiquadFilter();
    breathBp.type = "bandpass";
    breathBp.Q.value = 2;
    breathBp.frequency.value = DRONE_HZ * 16;
    const ng = ctx.createGain();
    ng.gain.value = BREATH_NOISE;
    src.connect(breathBp);
    breathBp.connect(ng);
    ng.connect(level);
    src.start();
    this.route(level, "breath");
    return { oscs, breathBp, strings, level, sources: [...oscs, src] };
  }

  /** Ramp the breath line's fade to this eighth and glide to its note; on a landing (or resync) jump. */
  private driveBreath(time: number, beat: number, jump: boolean): void {
    const semis = breathLine(beat, this.stepZone);
    if (!(this.breath ??= this.summon(semis !== null, () => this.buildBreath(this.ctx!)))) return;
    const swell = breathSwell(beat);
    const level = semis === null ? 0 : BREATH_LEVEL * sweepFade(beat) * (0.35 + 0.65 * swell);
    const g = this.breath.level.gain;
    const cut = BREATH_CUTOFF_HZ * (0.45 + 0.75 * swell); // the air opens as it breathes in
    if (jump) this.breath.strings.frequency.setValueAtTime(cut, time);
    else this.breath.strings.frequency.linearRampToValueAtTime(cut, time);
    if (jump) {
      g.cancelScheduledValues(time);
      g.setValueAtTime(level, time);
    } else {
      g.linearRampToValueAtTime(level, time);
    }
    if (semis === null) {
      if (jump) this.breath = this.dismiss(this.breath, time);
      return;
    }
    const hz = droneHz(beat, this.stepZone) * 2 ** (BREATH_OCTAVES + semis / 12);
    for (const o of this.breath.oscs) {
      if (jump) o.frequency.setValueAtTime(hz, time);
      else o.frequency.setTargetAtTime(hz, time, BREATH_GLIDE);
    }
    if (jump) this.breath.breathBp.frequency.setValueAtTime(hz * 2, time);
    else this.breath.breathBp.frequency.setTargetAtTime(hz * 2, time, BREATH_GLIDE);
  }

  /** The hoover's own thick, fast chorus (a modulated delay per voice, spread in stereo, plus dry), built once. */
  private hooverIn(): GainNode | null {
    if (this.hooverBus || !this.ctx || !this.space) return this.hooverBus;
    const ctx = this.ctx;
    const input = ctx.createGain();
    const out = ctx.createGain();
    input.connect(out); // dry
    HOOVER_CHORUS.rates.forEach((rate, i) => {
      const delay = ctx.createDelay(0.05);
      delay.delayTime.value = HOOVER_CHORUS.delay;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = rate;
      const depth = ctx.createGain();
      depth.gain.value = HOOVER_CHORUS.depth;
      lfo.connect(depth);
      depth.connect(delay.delayTime);
      lfo.start();
      const pan = ctx.createStereoPanner();
      pan.pan.value = HOOVER_CHORUS.pans[i];
      const wet = ctx.createGain();
      wet.gain.value = HOOVER_CHORUS.wet / HOOVER_CHORUS.rates.length * 2;
      input.connect(delay);
      delay.connect(wet);
      wet.connect(pan);
      pan.connect(out);
    });
    const duck = ctx.createGain(); // the kick sidechain
    out.connect(duck);
    this.route(duck, "hoover");
    this.hooverDuck = duck;
    this.hooverBus = input;
    return input;
  }

  /**
   * A hoover stab, after the Alpha Juno recipe: three oscillators an octave apart, each a pulse
   * (a saw minus the same saw delayed by the pulse width) whose width a fast LFO sweeps, the
   * swirl; neeee (held an octave up) ... yoooowww (swept down through the note); driven, through a
   * closing low-pass, into its thick fast chorus.
   */
  private triggerHoover(time: number, beat: number, semis: number, vel: number): void {
    const bus = this.hooverIn();
    if (!this.ctx || !bus) return;
    const ctx = this.ctx;
    const hz = droneHz(beat, this.stepZone) * 2 ** (HOOVER_OCTAVES + semis / 12);
    const end = time + HOOVER_DECAY;
    const stack = ctx.createGain();
    stack.gain.value = 0.3;
    const pwm = ctx.createOscillator();
    pwm.frequency.value = HOOVER_PWM_HZ;
    pwm.start(time);
    pwm.stop(end + 0.02);
    [0.5, 1, 2].forEach((mult, i) => {
      const f = hz * mult;
      const saw = ctx.createOscillator();
      saw.type = "sawtooth";
      // neeee ... yoooowww
      saw.frequency.setValueAtTime(f * 2 ** (HOOVER_FROM / 12), time);
      saw.frequency.setValueAtTime(f * 2 ** (HOOVER_FROM / 12), time + HOOVER_DECAY * HOOVER_HOLD);
      saw.frequency.exponentialRampToValueAtTime(f * 2 ** (HOOVER_TO / 12), end);
      // Pulse = saw - saw delayed by the width; the width (in s, set at the held pitch) swept by the LFO
      // The width follows the pitch sweep, so the pulse stays centred on a square all the way down
      const p0 = 1 / (f * 2 ** (HOOVER_FROM / 12));
      const p1 = 1 / (f * 2 ** (HOOVER_TO / 12));
      const width = ctx.createDelay(1);
      const sweep = ctx.createGain();
      for (const [param, k] of [[width.delayTime, 0.5], [sweep.gain, HOOVER_PWM_DEPTH]] as const) {
        param.setValueAtTime(k * p0, time);
        param.setValueAtTime(k * p0, time + HOOVER_DECAY * HOOVER_HOLD);
        param.exponentialRampToValueAtTime(k * p1, end);
      }
      pwm.connect(sweep);
      sweep.connect(width.delayTime);
      const inv = ctx.createGain();
      inv.gain.value = -1;
      const g = ctx.createGain();
      g.gain.value = HOOVER_OSC_GAINS[i];
      saw.connect(g);
      saw.connect(width);
      width.connect(inv);
      inv.connect(g);
      g.connect(stack);
      saw.start(time);
      saw.stop(end + 0.02);
    });
    const shaper = ctx.createWaveShaper();
    shaper.curve = (this.hooverCurve ??= makeDriveCurve(HOOVER_DRIVE));
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.Q.value = 2;
    lp.frequency.setValueAtTime(HOOVER_CUTOFF_HZ[0], time);
    lp.frequency.exponentialRampToValueAtTime(HOOVER_CUTOFF_HZ[1], end);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(HOOVER_LEVEL * vel, time + 0.01);
    env.gain.setValueAtTime(HOOVER_LEVEL * vel, time + HOOVER_DECAY * HOOVER_SUSTAIN); // loud through the dive
    env.gain.exponentialRampToValueAtTime(0.0001, end);
    stack.connect(shaper);
    shaper.connect(lp);
    lp.connect(env);
    env.connect(bus);
    // Monophonic: this stab cuts the last one off
    if (this.hooverEnv) {
      const prev = this.hooverEnv.gain;
      prev.cancelScheduledValues(time);
      prev.setTargetAtTime(0, time, 0.005);
    }
    this.hooverEnv = env;
  }

  /**
   * The buzz: a detuned square cluster two octaves up, wing-beat tremolo, through a resonant band-pass
   * swirling in whole cycles per loop; gated per sixteenth (bursts over a faint swarm), 0 elsewhere.
   */
  private buildBuzz(ctx: AudioContext): NonNullable<TechnoEngine["buzz"]> {
    const gate = ctx.createGain();
    gate.gain.value = 0;
    const wings = ctx.createGain();
    wings.gain.value = 0.55;
    const wing = ctx.createOscillator();
    wing.type = "triangle";
    wing.frequency.value = BUZZ_WING_HZ;
    const wingDepth = ctx.createGain();
    wingDepth.gain.value = 0.45;
    wing.connect(wingDepth);
    wingDepth.connect(wings.gain);
    wing.start();
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.Q.value = BUZZ_Q;
    const [lo, hi] = BUZZ_SWIRL_HZ;
    bp.frequency.value = Math.sqrt(lo * hi);
    const swirl = ctx.createOscillator();
    swirl.frequency.value = BUZZ_SWIRL_CYCLES / LOOP_SECONDS;
    const swirlDepth = ctx.createGain();
    swirlDepth.gain.value = (hi - lo) / 2;
    swirl.connect(swirlDepth);
    swirlDepth.connect(bp.frequency);
    swirl.start();
    const oscs = [-18, -6, 7, 19].map((cents) => {
      const o = ctx.createOscillator();
      o.type = "square";
      o.detune.value = cents;
      o.frequency.value = DRONE_HZ * 4;
      const g = ctx.createGain();
      g.gain.value = 0.25;
      o.connect(g);
      g.connect(wings);
      o.start();
      return o;
    });
    wings.connect(bp);
    bp.connect(gate);
    this.route(gate, "buzz");
    return { oscs, gate, sources: [...oscs, wing, swirl] };
  }

  /** Gate the buzz for sixteenth `s` at `time`; retune on the world's first sixteenth. */
  private gateBuzz(time: number, s: number, land: boolean): void {
    const g = buzzGate(s, this.stepZone);
    const fresh = !this.buzz && g !== null;
    if (!(this.buzz ??= this.summon(g !== null, () => this.buildBuzz(this.ctx!)))) return;
    const level = g === null ? 0 : BUZZ_LEVEL * (BUZZ_FLOOR + (1 - BUZZ_FLOOR) * g);
    const p = this.buzz.gate.gain;
    p.setTargetAtTime(level, time, 0.004);
    if (land || fresh) {
      const hz = droneHz(s / 4, this.stepZone) * 2 ** BUZZ_OCTAVES;
      for (const o of this.buzz.oscs) o.frequency.setValueAtTime(hz, time);
    }
    if (g === null && land) this.buzz = this.dismiss(this.buzz, time);
  }

  /** The eye: a deep sine sub at the world's root, sinking over the world (0 outside eye worlds). */
  private buildEye(ctx: AudioContext): NonNullable<TechnoEngine["eye"]> {
    const sub = ctx.createOscillator();
    sub.frequency.value = DRONE_HZ / 2;
    const level = ctx.createGain();
    level.gain.value = 0;
    sub.connect(level);
    sub.start();
    this.route(level, "eye");
    return { sub, level, sources: [sub] };
  }

  private driveEye(time: number, beat: number, jump: boolean): void {
    const fall = eyeFall(beat, this.stepZone);
    const fresh = !this.eye && fall !== null;
    if (!(this.eye ??= this.summon(fall !== null, () => this.buildEye(this.ctx!)))) return;
    jump ||= fresh;
    const level = fall === null ? 0 : EYE_SUB_LEVEL * sweepFade(beat);
    const hz = droneHz(beat, this.stepZone) * 2 ** ((fall ?? 0) / 12);
    const g = this.eye.level.gain;
    if (jump) {
      g.cancelScheduledValues(time);
      g.setValueAtTime(level, time);
      this.eye.sub.frequency.cancelScheduledValues(time);
      this.eye.sub.frequency.setValueAtTime(hz, time);
    } else {
      g.linearRampToValueAtTime(level, time);
      this.eye.sub.frequency.linearRampToValueAtTime(hz, time);
    }
    if (fall === null && jump) this.eye = this.dismiss(this.eye, time);
  }

  /** The core: an inharmonic metal tone (plate / bell partials) at the world's root, slowly swelling. */
  private buildCore(ctx: AudioContext): NonNullable<TechnoEngine["core"]> {
    const level = ctx.createGain();
    level.gain.value = 0;
    const swell = ctx.createGain();
    swell.gain.value = 0.65;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = CORE_SWELL_CYCLES / LOOP_SECONDS;
    const depth = ctx.createGain();
    depth.gain.value = 0.35;
    lfo.connect(depth);
    depth.connect(swell.gain);
    lfo.start();
    const oscs = CORE_PARTIALS.map((_, i) => {
      const o = ctx.createOscillator();
      o.frequency.value = DRONE_HZ * 2;
      const g = ctx.createGain();
      g.gain.value = 0.5 / (1 + i * 0.8);
      o.connect(g);
      g.connect(swell);
      o.start();
      return o;
    });
    swell.connect(level);
    this.route(level, "core");
    return { oscs, level, sources: [...oscs, lfo] };
  }

  /** The void: faint black-snow hiss, an unvoiced whisper (band-passed looped noise). */
  private buildVoid(ctx: AudioContext): NonNullable<TechnoEngine["voidVoice"]> {
    const src = ctx.createBufferSource();
    src.buffer = this.noiseLoop(6.1, 0x0ba11);
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = VOID_HZ;
    bp.Q.value = 0.6;
    const level = ctx.createGain();
    level.gain.value = 0;
    src.connect(bp);
    bp.connect(level);
    src.start();
    this.route(level, "void");
    return { level, sources: [src] };
  }

  /** Fade the core and the void in their own worlds (silent elsewhere); retune the core on landings. */
  private driveTextures(time: number, beat: number, jump: boolean): void {
    const voice = entryVoice(beat, this.stepZone);
    const fade = sweepFade(beat);
    const set = (p: AudioParam, v: number) => {
      if (jump) {
        p.cancelScheduledValues(time);
        p.setValueAtTime(v, time);
      } else p.linearRampToValueAtTime(v, time);
    };
    const coreFresh = !this.core && voice === "core";
    if ((this.core ??= this.summon(voice === "core", () => this.buildCore(this.ctx!)))) {
      set(this.core.level.gain, voice === "core" ? CORE_LEVEL * fade : 0);
      if (jump || coreFresh) {
        const hz = droneHz(beat, this.stepZone) * 2 ** CORE_OCTAVES;
        this.core.oscs.forEach((o, i) => o.frequency.setValueAtTime(hz * CORE_PARTIALS[i], time));
      }
      if (voice !== "core" && jump) this.core = this.dismiss(this.core, time);
    }
    if ((this.voidVoice ??= this.summon(voice === "void", () => this.buildVoid(this.ctx!)))) {
      set(this.voidVoice.level.gain, voice === "void" ? VOID_LEVEL * fade : 0);
      if (voice !== "void" && jump) this.voidVoice = this.dismiss(this.voidVoice, time);
    }
  }

  /** A 'tch': a tiny high-passed noise tick, like a signal dropping out. */
  private triggerTch(time: number): void {
    if (!this.ctx || !this.space || !this.noiseBuf) return;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 3500;
    const g = ctx.createGain();
    g.gain.setValueAtTime(EYE_TCH_LEVEL, time);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.018);
    src.connect(hp);
    hp.connect(g);
    this.route(g, "eye");
    src.start(time, 0.12);
    src.stop(time + 0.03);
  }

  /** The 'mnm' hum: saw + triangle on the world's root through nasal formants (0 outside deep worlds). */
  private buildHum(ctx: AudioContext): NonNullable<TechnoEngine["hum"]> {
    const bus = ctx.createGain();
    const oscs = (["sawtooth", "triangle"] as const).map((type, i) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.detune.value = i === 0 ? -6 : 6;
      o.frequency.value = DRONE_HZ * 2;
      o.connect(bus);
      o.start();
      return o;
    });
    const level = ctx.createGain();
    level.gain.value = 0;
    DEEP_HUM_FORMANTS_HZ.forEach((hz, i) => {
      const f = ctx.createBiquadFilter();
      f.type = "bandpass";
      f.frequency.value = hz;
      f.Q.value = DEEP_HUM_Q;
      const g = ctx.createGain();
      g.gain.value = i === 0 ? 1 : 0.35;
      bus.connect(f);
      f.connect(g);
      g.connect(level);
    });
    this.route(level, "deep");
    return { oscs, level, sources: oscs };
  }

  /** Ramp the hum's fade to this eighth; on a landing (or resync) retune and jump. */
  private driveHum(time: number, beat: number, jump: boolean): void {
    const on = entryVoice(beat, this.stepZone) === "deep";
    const fresh = !this.hum && on;
    if (!(this.hum ??= this.summon(on, () => this.buildHum(this.ctx!)))) return;
    jump ||= fresh;
    const level = on ? DEEP_HUM_LEVEL * sweepFade(beat) : 0;
    const g = this.hum.level.gain;
    if (jump) {
      g.cancelScheduledValues(time);
      g.setValueAtTime(level, time);
      const hz = droneHz(beat, this.stepZone) * 2;
      for (const o of this.hum.oscs) o.frequency.setValueAtTime(hz, time);
    } else {
      g.linearRampToValueAtTime(level, time);
    }
    if (!on && jump) this.hum = this.dismiss(this.hum, time);
  }

  /** A bubble: a short sine blip rising fast in pitch. */
  private triggerBubble(time: number, ratio: number): void {
    if (!this.ctx || !this.space) return;
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    const f0 = 500 * ratio;
    o.frequency.setValueAtTime(f0, time);
    o.frequency.exponentialRampToValueAtTime(f0 * 3, time + 0.05);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(DEEP_BUBBLE_LEVEL, time + 0.004);
    env.gain.exponentialRampToValueAtTime(0.0001, time + 0.07);
    o.connect(env);
    o.start(time);
    o.stop(time + 0.09);
    this.route(env, "deep");
  }

  /**
   * A dive klaxon blast: a wide-detuned saw/square stack with a sub-octave saw and detuned octave and
   * twelfth above, bent up into pitch,
   * slammed through its own waveshaper, then high-pass -> snapping resonant low-pass -> presence peak.
   */
  private triggerKlaxon(time: number, beat: number): void {
    if (!this.ctx || !this.space) return;
    const ctx = this.ctx;
    const hz = droneHz(beat, this.stepZone) * 2 ** KLAXON_OCTAVES;
    const d = KLAXON_DETUNE_CENTS;
    const voices: [OscillatorType, number, number][] = [
      ["sawtooth", 1, -d],
      ["sawtooth", 1, d],
      ["square", 1, -d / 2],
      ["square", 1, d / 2],
      ["sawtooth", 0.5, 0],
      // Harmonic spread above the fundamental: octave and twelfth, detuned against each other
      ["sawtooth", 2, -d * 1.5],
      ["sawtooth", 2, d * 1.5],
      ["square", 3, d],
    ];
    const pre = ctx.createGain();
    pre.gain.value = KLAXON_DRIVE / voices.length;
    const shaper = ctx.createWaveShaper();
    shaper.curve = (this.klaxonCurve ??= makeDriveCurve(KLAXON_DRIVE_CURVE));
    shaper.oversample = "4x";
    const lowCut = ctx.createBiquadFilter();
    lowCut.type = "highpass";
    lowCut.frequency.value = KLAXON_LOW_CUT_HZ;
    const rasp = ctx.createBiquadFilter();
    rasp.type = "lowpass";
    rasp.Q.value = KLAXON_RASP_Q;
    rasp.frequency.setValueAtTime(KLAXON_RASP_HZ[0], time);
    rasp.frequency.exponentialRampToValueAtTime(KLAXON_RASP_HZ[1], time + KLAXON_SECONDS);
    const presence = ctx.createBiquadFilter();
    presence.type = "peaking";
    presence.frequency.value = KLAXON_PRESENCE_HZ;
    presence.gain.value = KLAXON_PRESENCE_DB;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(KLAXON_LEVEL, time + KLAXON_ATTACK);
    env.gain.setValueAtTime(KLAXON_LEVEL, time + KLAXON_SECONDS * 0.8);
    env.gain.exponentialRampToValueAtTime(0.0001, time + KLAXON_SECONDS);
    for (const [type, mult, cents] of voices) {
      const o = ctx.createOscillator();
      o.type = type;
      o.detune.value = cents;
      o.frequency.setValueAtTime(hz * mult * 2 ** (-KLAXON_BEND / 12), time);
      o.frequency.exponentialRampToValueAtTime(hz * mult, time + KLAXON_SECONDS * 0.3);
      o.connect(pre);
      o.start(time);
      o.stop(time + KLAXON_SECONDS + 0.02);
    }
    pre.connect(shaper);
    shaper.connect(lowCut);
    lowCut.connect(rasp);
    rasp.connect(presence);
    presence.connect(env);
    this.route(env, "klaxon");

    // Sub: a clean sine an octave down, bypassing the drive and the low cut (dry only, no verb)
    const sub = ctx.createOscillator();
    sub.frequency.setValueAtTime((hz / 2) * 2 ** (-KLAXON_BEND / 12), time);
    sub.frequency.exponentialRampToValueAtTime(hz / 2, time + KLAXON_SECONDS * 0.3);
    const subEnv = ctx.createGain();
    subEnv.gain.setValueAtTime(0.0001, time);
    subEnv.gain.linearRampToValueAtTime(KLAXON_SUB, time + 0.01);
    subEnv.gain.setValueAtTime(KLAXON_SUB, time + KLAXON_SECONDS * 0.8);
    subEnv.gain.exponentialRampToValueAtTime(0.0001, time + KLAXON_SECONDS);
    sub.connect(subEnv);
    subEnv.connect(this.space.instrumentIn);
    sub.start(time);
    sub.stop(time + KLAXON_SECONDS + 0.02);
  }

  /**
   * Electro arp pluck: square + detuned saw through a resonant low-pass that snaps open on each
   * note (the squelch) and whose floor opens slowly across the phrase; short staccato decay.
   */
  private triggerArp(time: number, s: number, semis: number, vel: number): void {
    if (!this.ctx || !this.space) return;
    const ctx = this.ctx;
    const beat = s / 4;
    const hz = droneHz(beat, this.stepZone) * 2 ** (ARP_OCTAVES + semis / 12);
    const [c0, c1] = ARP_CUTOFF_HZ;
    const floor = c0 * (c1 / c0) ** phraseProgress(beat);
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.Q.value = ARP_RESONANCE;
    lp.frequency.setValueAtTime(Math.min(16000, floor * 2 ** (ARP_ENV_OCTAVES * vel)), time);
    lp.frequency.exponentialRampToValueAtTime(floor, time + ARP_DECAY * 0.6);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(ARP_LEVEL * vel, time + 0.002);
    env.gain.exponentialRampToValueAtTime(0.0001, time + ARP_DECAY);
    for (const [type, cents] of [["square", 0], ["sawtooth", 8]] as const) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = hz;
      o.detune.value = cents;
      o.connect(lp);
      o.start(time);
      o.stop(time + ARP_DECAY + 0.02);
    }
    lp.connect(env);
    this.route(env, "arp");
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
      for (const o of this.droneOscs) o.frequency.setValueAtTime(droneHz(beat, this.stepZone), time); // new world, new key
      return;
    }
    this.droneLevel.gain.linearRampToValueAtTime(v.level, time);
    this.droneFilter.frequency.exponentialRampToValueAtTime(v.cutoff, time);
  }

  /** The active zone's note: a plucked saw pair with a sub, into the dub echo. */
  private triggerStab(time: number, zone: number): void {
    for (const n of stabMotif(zone)) this.triggerBeep(time + n.at * BEAT_SECONDS, n.degree, n.vel);
  }

  /** One chime note: a piezo-beeper square on a scale degree, flat-gated (no tail), in the lab. */
  private triggerBeep(time: number, degree: number, vel = 1): void {
    if (!this.ctx || !this.space) return;
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = "square";
    o.frequency.value = 440 * 2 ** ((STAB_SEMITONES + zoneSemitones(degree)) / 12);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, time);
    env.gain.linearRampToValueAtTime(STAB_LEVEL * vel, time + 0.003);
    env.gain.setValueAtTime(STAB_LEVEL * vel, time + STAB_DECAY - 0.003);
    env.gain.linearRampToValueAtTime(0, time + STAB_DECAY);
    o.connect(env);
    o.start(time);
    o.stop(time + STAB_DECAY + 0.02);
    this.route(env, "stab");
  }

  /** Mono bass voice: saw + square an octave down -> resonant lowpass -> amp envelope. */
  private buildBass(ctx: AudioContext): void {
    const saw = ctx.createOscillator();
    saw.type = "sawtooth";
    const sub = ctx.createOscillator();
    sub.type = "square";
    const subGain = ctx.createGain();
    subGain.gain.value = BASS_SUB;
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.Q.value = BASS_RESONANCE;
    filter.frequency.value = BASS_CUTOFF_HZ[0];
    const env = ctx.createGain();
    env.gain.value = 0;
    saw.connect(filter);
    sub.connect(subGain);
    subGain.connect(filter);
    filter.connect(env);
    this.route(env, "bass");
    saw.start();
    sub.start();
    this.bass = { saw, sub, filter, env };
  }

  /** Play loop sixteenth `s` at `time`: a short gated pluck with a filter snap. */
  private playBass(time: number, s: number): void {
    const note = bassNote(s);
    if (!this.bass || !note) return;
    const { saw, sub, filter, env } = this.bass;
    const hz = bassHz(s, note.semis, this.stepZone);
    saw.frequency.setValueAtTime(hz, time);
    sub.frequency.setValueAtTime(hz / 2, time);
    const [c0, c1] = BASS_CUTOFF_HZ;
    const floor = c0 * (c1 / c0) ** droneDrive(s / 4);
    env.gain.setTargetAtTime(BASS_LEVEL * note.vel, time, 0.002);
    filter.frequency.setValueAtTime(Math.min(18000, floor * 2 ** (BASS_ENV_OCTAVES * note.vel)), time);
    filter.frequency.setTargetAtTime(floor, time, BASS_ENV_DECAY);
    env.gain.setTargetAtTime(0, time + BASS_GATE * (EIGHTH_SECONDS / 2), 0.012);
  }

  /**
   * Landing ker-chunk: giant machinery dragging the new world into place, almost breaking.
   * Drag (from `start`, through the dive): a distorted falling groan and a sagging metal screech,
   * juddering stick-slip, with cracks. Chunk (at `land`): a sub thud, a long inharmonic clang, a
   * slam, then debris rattling. Dry through the world's air (muffled underwater), and always into
   * the big machine reverb.
   */
  private triggerKerchunk(start: number, land: number): void {
    if (!this.ctx || !this.space || !this.noiseBuf) return;
    const ctx = this.ctx;
    const seed = ++this.kerchunks;
    const rnd = (k: number, i: number) => hnoise(0xc4a7, seed, k, i);
    const L = KERCHUNK_LEVEL;
    const drag = land - start;
    const out = ctx.createGain();
    this.route(out, "kerchunk");

    const noiseSrc = (at: number, dur: number, offset: number) => {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      src.loop = true;
      src.start(at, offset);
      src.stop(at + dur + 0.02);
      return src;
    };
    /** Stick-slip: an envelope of irregular jerks between `a` and `b`, peaking at `peak`. */
    const judder = (g: AudioParam, a: number, b: number, peak: number, k: number) => {
      g.setValueAtTime(0.0001, a);
      const slot = (b - a) / KERCHUNK_JUDDER; // jitter < 0.6 slot, release 0.3 slot: events stay ordered
      for (let i = 0; i < KERCHUNK_JUDDER; i++) {
        const t = a + (i + rnd(k, i) * 0.6) * slot;
        const grip = peak * (0.35 + 0.65 * rnd(k + 1, i)) * (0.5 + (0.5 * (t - a)) / (b - a));
        g.linearRampToValueAtTime(grip, t);
        g.linearRampToValueAtTime(grip * (0.15 + 0.3 * rnd(k + 2, i)), t + 0.3 * slot);
      }
      g.linearRampToValueAtTime(peak, b);
      g.exponentialRampToValueAtTime(0.0001, b + 0.08);
    };

    // Drag: the groan (two detuned saws, falling, distorted, through a closing resonant low-pass)
    const groan = ctx.createGain();
    const shaper = ctx.createWaveShaper();
    shaper.curve = (this.groanCurve ??= makeDriveCurve(KERCHUNK_GROAN_DRIVE));
    const groanLp = ctx.createBiquadFilter();
    groanLp.type = "lowpass";
    groanLp.Q.value = 7;
    groanLp.frequency.setValueAtTime(900, start);
    groanLp.frequency.exponentialRampToValueAtTime(160, land);
    const groanEnv = ctx.createGain();
    for (const cents of [-35, 35]) {
      const o = ctx.createOscillator();
      o.type = "sawtooth";
      o.detune.value = cents;
      o.frequency.setValueAtTime(KERCHUNK_GROAN_HZ[0], start);
      o.frequency.exponentialRampToValueAtTime(KERCHUNK_GROAN_HZ[1], land);
      o.connect(groan);
      o.start(start);
      o.stop(land + 0.12);
    }
    groan.gain.value = 0.6;
    groan.connect(shaper);
    shaper.connect(groanLp);
    groanLp.connect(groanEnv);
    groanEnv.connect(out);
    judder(groanEnv.gain, start, land, L * 0.55, 1);

    // Drag: the screech (noise through narrow resonances that sag as the metal gives)
    const screech = noiseSrc(start, drag + 0.1, 0.11);
    const screechEnv = ctx.createGain();
    KERCHUNK_SCREECH_HZ.forEach((hz, i) => {
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.Q.value = KERCHUNK_SCREECH_Q;
      bp.frequency.setValueAtTime(hz, start);
      bp.frequency.exponentialRampToValueAtTime(hz * (0.78 + 0.08 * rnd(7, i)), land);
      const g = ctx.createGain();
      g.gain.value = 6 / (1 + i);
      screech.connect(bp);
      bp.connect(g);
      g.connect(screechEnv);
    });
    screechEnv.connect(out);
    judder(screechEnv.gain, start, land, L * 0.35, 4);

    // Drag: cracks and snaps (the structure almost failing)
    for (let i = 0; i < KERCHUNK_CRACKS; i++) {
      const at = start + (0.15 + 0.8 * rnd(10, i)) * drag;
      const src = noiseSrc(at, 0.03, 0.2 + 0.3 * rnd(11, i));
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 2000 + 3000 * rnd(12, i);
      const g = ctx.createGain();
      g.gain.setValueAtTime(L * (0.4 + 0.5 * rnd(13, i)), at);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.025);
      src.connect(hp);
      hp.connect(g);
      g.connect(out);
    }

    // Ker: the mechanism catching (a scrape over a falling knock), on the off-beat before the seat
    const ker = land - KERCHUNK_KER_EIGHTHS * EIGHTH_SECONDS;
    const scrape = noiseSrc(ker, 0.07, 0.05);
    const scrapeBp = ctx.createBiquadFilter();
    scrapeBp.type = "bandpass";
    scrapeBp.frequency.value = 1400;
    scrapeBp.Q.value = 2.5;
    const scrapeG = ctx.createGain();
    scrapeG.gain.setValueAtTime(0.0001, ker);
    scrapeG.gain.linearRampToValueAtTime(L * 0.6, ker + 0.002);
    scrapeG.gain.exponentialRampToValueAtTime(0.0001, ker + 0.07);
    scrape.connect(scrapeBp);
    scrapeBp.connect(scrapeG);
    scrapeG.connect(out);
    const knock = ctx.createOscillator();
    knock.type = "triangle";
    knock.frequency.setValueAtTime(170, ker);
    knock.frequency.exponentialRampToValueAtTime(70, ker + 0.04);
    const knockG = ctx.createGain();
    knockG.gain.setValueAtTime(0.0001, ker);
    knockG.gain.linearRampToValueAtTime(L * 0.55, ker + 0.002);
    knockG.gain.exponentialRampToValueAtTime(0.0001, ker + 0.08);
    knock.connect(knockG);
    knockG.connect(out);
    knock.start(ker);
    knock.stop(ker + 0.1);

    // Chunk: the seat - latch-and-bolt click, sub thud, slam, long clang
    for (const [dt, hz, lvl] of [[0, 3600, 1], [0.018, 2400, 0.8]] as const) {
      const at = land + dt;
      const tick = noiseSrc(at, 0.006, 0.17 + dt);
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = hz;
      const tg = ctx.createGain();
      tg.gain.setValueAtTime(L * KERCHUNK_CLICK * lvl, at);
      tg.gain.exponentialRampToValueAtTime(0.0001, at + 0.006);
      tick.connect(hp);
      hp.connect(tg);
      tg.connect(out);
      const ping = ctx.createOscillator();
      ping.type = "square";
      ping.frequency.value = hz * 0.9;
      const pg = ctx.createGain();
      pg.gain.setValueAtTime(L * KERCHUNK_CLICK * lvl * 0.4, at);
      pg.gain.exponentialRampToValueAtTime(0.0001, at + 0.012);
      ping.connect(pg);
      pg.connect(out);
      ping.start(at);
      ping.stop(at + 0.015);
    }
    const tone = (type: OscillatorType, f0: number, f1: number, fall: number, dur: number, peak: number) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.setValueAtTime(f0, land);
      o.frequency.exponentialRampToValueAtTime(f1, land + fall);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, land);
      g.gain.linearRampToValueAtTime(peak, land + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0001, land + dur);
      o.connect(g);
      g.connect(out);
      o.start(land);
      o.stop(land + dur + 0.02);
    };
    tone("sine", KERCHUNK_THUD_HZ[0], KERCHUNK_THUD_HZ[1], 0.35, 0.7, L);
    tone("triangle", KERCHUNK_THUD_HZ[0] * 2, KERCHUNK_THUD_HZ[1] * 2, 0.2, 0.3, L * 0.5);
    const slam = noiseSrc(land, 0.15, 0.31);
    const slamLp = ctx.createBiquadFilter();
    slamLp.type = "lowpass";
    slamLp.frequency.value = 700;
    const slamG = ctx.createGain();
    slamG.gain.setValueAtTime(L * 0.9, land);
    slamG.gain.exponentialRampToValueAtTime(0.0001, land + 0.15);
    slam.connect(slamLp);
    slamLp.connect(slamG);
    slamG.connect(out);
    const clang = ctx.createBiquadFilter();
    clang.type = "lowpass";
    clang.frequency.value = 1300;
    clang.connect(out);
    KERCHUNK_CLANG_HZ.forEach((hz, i) => {
      const o = ctx.createOscillator();
      o.type = i % 2 === 0 ? "square" : "sine";
      o.frequency.value = hz;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, land);
      g.gain.linearRampToValueAtTime((L * 0.22) / (1 + i * 0.35), land + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, land + KERCHUNK_CLANG_DECAY / (1 + i * 0.25));
      o.connect(g);
      g.connect(clang);
      o.start(land);
      o.stop(land + KERCHUNK_CLANG_DECAY + 0.02);
    });

    // Rattle: debris settling after the seat
    for (let i = 0; i < 9; i++) {
      const at = land + 0.05 + KERCHUNK_RATTLE * (i / 9) * (0.7 + 0.6 * rnd(20, i));
      const src = noiseSrc(at, 0.02, 0.4 * rnd(21, i));
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = 800 + 2400 * rnd(22, i);
      bp.Q.value = 4;
      const g = ctx.createGain();
      g.gain.setValueAtTime(L * 0.3 * (1 - i / 10), at);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.02);
      src.connect(bp);
      bp.connect(g);
      g.connect(out);
    }
  }

  /** Snappy snare: a high-passed noise crack over a short pitch-dropping tone body. */
  private triggerSnare(time: number): void {
    if (!this.ctx || !this.space || !this.noiseBuf) return;
    const ctx = this.ctx;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(SNARE_LEVEL, time + 0.001);
    env.gain.exponentialRampToValueAtTime(0.0001, time + SNARE_DECAY);
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuf;
    const crack = ctx.createBiquadFilter();
    crack.type = "highpass";
    crack.frequency.value = SNARE_CRACK_HZ;
    noise.connect(crack);
    crack.connect(env);
    noise.start(time, 0.2);
    noise.stop(time + SNARE_DECAY + 0.02);

    const body = ctx.createOscillator();
    body.type = "triangle";
    body.frequency.setValueAtTime(SNARE_BODY_HZ[0], time);
    body.frequency.exponentialRampToValueAtTime(SNARE_BODY_HZ[1], time + 0.04);
    const bodyEnv = ctx.createGain();
    bodyEnv.gain.setValueAtTime(SNARE_LEVEL * SNARE_BODY, time);
    bodyEnv.gain.exponentialRampToValueAtTime(0.0001, time + 0.06);
    body.connect(bodyEnv);
    body.start(time);
    body.stop(time + 0.08);

    this.route(env, "snare");
    this.route(bodyEnv, "snare");
  }

  private triggerKick(time: number, accent = false): void {
    if (!this.ctx || !this.masterFilter) return;
    const ctx = this.ctx;
    const peak = accent ? 1.12 : 0.96;

    // Tight, driving 909-style sub kick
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
    this.route(gain, "kick");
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
    this.route(clickGain, "kick");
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
    this.route(env, "hat");

    noise.start(time);
    noise.stop(time + decay + 0.02);
  }

  dispose(): void {
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    this.running = false;
    this.space?.scoreSwarmFilter.disconnect();
    this.space?.scoreSwarmGain.disconnect();
    this.space = null;
    this.driveNode?.disconnect();
    this.masterFilter?.disconnect();
    this.masterGain?.disconnect();
    this.irCache.clear();
    this.noiseLoops.clear();
    this.sweep = this.hum = this.buzz = this.eye = this.core = this.voidVoice = this.breath = null;
    this.ctx?.close().catch(() => {});
    this.ctx = null;
  }
}
