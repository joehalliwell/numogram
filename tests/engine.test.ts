import { afterEach, describe, expect, it } from "vitest";
import { TechnoEngine } from "../src/audio/technoEngine";
import { Itinerary } from "../src/core/itinerary";
import { zoneWhere } from "./zoneFlags";

const STRAIGHT = zoneWhere((e) => e.straight === true);
const SNOW = zoneWhere((e) => e.regime.snow > 0);
import { BPM, DEEP_SONAR_VIBRATO, KERCHUNK_DRAG_EIGHTHS, LOOP_SECONDS, REESE_DROP_SEMIS, SCORE_SWARM_CUTOFF_HZ, SEG_BEATS, SMASH_DIP_EIGHTHS, SMASH_SWELL_EIGHTHS, VOID_LEVEL, WHALE_BIG_VERB, WHALE_LEVEL, WHALE_OCTAVES, WHALE_SECONDS, WHALE_VIBRATO } from "../src/config";

const EIGHTH = 30 / BPM;

/**
 * A strict stand-in for Web Audio: every call the engine makes is checked the way a browser checks it
 * (non-finite values and exponential ramps to <= 0 throw, delays must fit their line), so a bug that
 * would silence the browser fails here instead.
 */
class Param {
  value: number;
  constructor(v = 0, private readonly max = Infinity) {
    this.value = v;
  }
  private check(v: number, what: string): void {
    if (!Number.isFinite(v)) throw new TypeError(`${what}: non-finite value ${v}`);
  }
  setValueAtTime(v: number, t: number) {
    this.check(v, "setValueAtTime");
    this.check(t, "setValueAtTime time");
    if (v > this.max) throw new RangeError(`setValueAtTime: ${v} > max ${this.max}`);
    return this;
  }
  readonly linearRamps: [number, number][] = [];
  linearRampToValueAtTime(v: number, t: number) {
    this.check(v, "linearRamp");
    this.check(t, "linearRamp time");
    this.linearRamps.push([v, t]);
    return this;
  }
  readonly expRamps: [number, number][] = [];
  exponentialRampToValueAtTime(v: number, t: number) {
    this.check(v, "exponentialRamp");
    this.check(t, "exponentialRamp time");
    if (v <= 0) throw new RangeError(`exponentialRamp to ${v}`);
    this.expRamps.push([v, t]);
    return this;
  }
  setTargetAtTime(v: number, t: number, tc: number) {
    this.check(v, "setTarget");
    this.check(t, "setTarget time");
    if (!(tc > 0)) throw new RangeError(`setTarget time constant ${tc}`);
    this.lastTarget = v;
    return this;
  }
  lastTarget: number | null = null;
  cancelScheduledValues(t: number) {
    this.check(t, "cancel time");
    return this;
  }
}

class Node {
  readonly outs: unknown[] = [];
  connect(dest: unknown) {
    if (!(dest instanceof Node) && !(dest instanceof Param)) throw new TypeError("connect: not a node or param");
    this.outs.push(dest);
    return dest;
  }
  disconnect() {}
}
class Gain extends Node {
  gain = new Param(1);
}
class Osc extends Node {
  type = "sine";
  frequency = new Param(440);
  detune = new Param(0);
  start(t = 0) {
    if (!Number.isFinite(t)) throw new TypeError("start: non-finite");
  }
  stop(t = 0) {
    if (!Number.isFinite(t)) throw new TypeError("stop: non-finite");
  }
}
class Filter extends Node {
  type = "lowpass";
  frequency = new Param(350);
  Q = new Param(1);
  gain = new Param(0);
}
class Delay extends Node {
  delayTime: Param;
  constructor(max: number) {
    super();
    if (!(max > 0 && max < 180)) throw new RangeError(`createDelay(${max})`);
    this.delayTime = new Param(0, max);
  }
}
class Panner extends Node {
  pan = new Param(0);
}
class Shaper extends Node {
  curve: Float32Array | null = null;
  oversample = "none";
}
class Convolver extends Node {
  buffer: unknown = null;
}
class Source extends Node {
  buffer: Buffer | null = null;
  loop = false;
  start(t = 0, offset = 0) {
    if (!Number.isFinite(t) || !Number.isFinite(offset)) throw new TypeError("source start: non-finite");
    if (this.buffer && offset > this.buffer.duration) throw new RangeError("source start: offset past the buffer");
  }
  stop() {}
}
class Buffer {
  private readonly data: Float32Array[];
  constructor(channels: number, readonly length: number, readonly sampleRate: number) {
    if (!(length > 0)) throw new RangeError(`createBuffer length ${length}`);
    this.data = Array.from({ length: channels }, () => new Float32Array(length));
  }
  get duration() {
    return this.length / this.sampleRate;
  }
  getChannelData(c: number) {
    return this.data[c];
  }
  copyToChannel(src: Float32Array, c: number) {
    this.data[c].set(src);
  }
}
class FakeContext {
  sampleRate = 8000; // small, so building the rooms stays quick
  currentTime = 0;
  state = "running";
  destination = new Node();
  readonly filters: Filter[] = [];
  readonly gains: Gain[] = [];
  readonly oscs: Osc[] = [];
  async resume() {}
  async close() {}
  createGain = () => {
    const g = new Gain();
    this.gains.push(g);
    return g;
  };
  createOscillator = () => {
    const o = new Osc();
    this.oscs.push(o);
    return o;
  };
  createBiquadFilter = () => {
    const f = new Filter();
    this.filters.push(f);
    return f;
  };
  createDelay = (max = 1) => new Delay(max);
  createStereoPanner = () => new Panner();
  createWaveShaper = () => new Shaper();
  createConvolver = () => new Convolver();
  createBufferSource = () => new Source();
  createBuffer = (ch: number, len: number, sr: number) => new Buffer(ch, len, sr);
}

let tick: (() => void) | null = null;
const g = globalThis as unknown as { window?: unknown };
afterEach(() => {
  delete g.window;
  tick = null;
});

describe("audio engine against a strict Web Audio stand-in", () => {
  it("builds its graph and schedules a whole loop in every zone without an illegal call", async () => {
    const fake = new FakeContext();
    g.window = {
      AudioContext: function () {
        return fake;
      },
      setInterval: (fn: () => void) => {
        tick = fn;
        return 1;
      },
      clearInterval: () => {},
      setTimeout: (fn: () => void) => {
        fn();
        return 1;
      },
    };
    const engine = new TechnoEngine();
    for (let zone = 0; zone < 10; zone++) {
      const it0 = new Itinerary();
      engine.setItinerary(it0);
      engine.setMuted(false);
      expect(await engine.start(0)).toBe(true);
      expect(tick).not.toBeNull();
      // Steer every world into `zone`, then run a whole loop of scheduler ticks and frame syncs
      for (let w = 0; w < 6; w++) it0.pick(w, zone, 10);
      for (let t = 0; t < LOOP_SECONDS; t += 0.02) {
        fake.currentTime = t;
        tick!();
        engine.updateSync(t % LOOP_SECONDS, false, 1, 0.3, zone, 0);
        engine.updateServos({ angle: Math.sin(t), target: 0, servo: 0.8 }, { x: 0.01, y: -0.02, tracking: true });
        if (Math.abs(t % 3) < 0.02) engine.announce((zone + Math.floor(t)) % 10);
      }
      engine.dispose();
    }
  });

  it("builds, plays and dismisses every zone voice as the itinerary hops through all ten zones", async () => {
    const fake = new FakeContext();
    g.window = {
      AudioContext: function () {
        return fake;
      },
      setInterval: (fn: () => void) => {
        tick = fn;
        return 1;
      },
      clearInterval: () => {},
      setTimeout: (fn: () => void) => {
        fn();
        return 1;
      },
    };
    const engine = new TechnoEngine();
    const itin = new Itinerary();
    for (let w = 0; w < 12; w++) itin.pick(w, (w * 3 + 1) % 10, 10);
    engine.setItinerary(itin);
    engine.setMuted(false);
    expect(await engine.start(0)).toBe(true);
    for (let t = 0; t < 4 * LOOP_SECONDS; t += 0.02) {
      fake.currentTime = t;
      tick!();
      engine.updateSync(t % LOOP_SECONDS, false, 1, 0.3, null, Math.floor(t / LOOP_SECONDS));
    }
    engine.dispose();
  });

  it.skipIf(STRAIGHT === undefined)("a straight exit is silent machinery: no landing ker-chunk drags through its death", async () => {
    const fake = new FakeContext();
    g.window = {
      AudioContext: function () {
        return fake;
      },
      setInterval: (fn: () => void) => {
        tick = fn;
        return 1;
      },
      clearInterval: () => {},
      setTimeout: (fn: () => void) => {
        fn();
        return 1;
      },
    };
    const engine = new TechnoEngine();
    const itin = new Itinerary();
    itin.pick(0, STRAIGHT!, 10); // world 1 is a straight-exit world; it leaves (unsteered) at world 2's landing
    engine.setItinerary(itin);
    engine.setMuted(false);
    const landings: number[] = [];
    const eng = engine as unknown as { triggerKerchunk: (a: number, b: number) => void; stepIdx: number };
    const orig = eng.triggerKerchunk.bind(engine);
    eng.triggerKerchunk = (a: number, b: number) => {
      landings.push((eng.stepIdx + KERCHUNK_DRAG_EIGHTHS) / 2);
      orig(a, b);
    };
    expect(await engine.start(0)).toBe(true);
    for (let t = 0; t < LOOP_SECONDS; t += 0.02) {
      fake.currentTime = t;
      tick!();
      engine.updateSync(t % LOOP_SECONDS, false, 1, 0.3, null, 0);
    }
    engine.dispose();
    const landingBeat = (s: number) => SEG_BEATS.slice(0, s).reduce((a, b) => a + b, 0);
    expect(landings).toContain(landingBeat(1)); // an ordinary landing still drags its machinery
    expect(landings).not.toContain(landingBeat(2)); // the cut out of the straight world does not
  });

  it.skipIf(SNOW === undefined)("smashes on a landing out of a snow world (its swell SMASH_SWELL_EIGHTHS early), and on no other", async () => {
    const fake = new FakeContext();
    g.window = {
      AudioContext: function () {
        return fake;
      },
      setInterval: (fn: () => void) => {
        tick = fn;
        return 1;
      },
      clearInterval: () => {},
      setTimeout: (fn: () => void) => {
        fn();
        return 1;
      },
    };
    const engine = new TechnoEngine();
    const itin = new Itinerary();
    itin.pick(0, SNOW!, 10); // world 1 is a snow world; it leaves (unsteered) at world 2's landing
    engine.setItinerary(itin);
    engine.setMuted(false);
    const smashes: number[] = [];
    const eng = engine as unknown as { triggerSmash: (t: number, land: number, w: number) => void; stepIdx: number };
    const orig = eng.triggerSmash.bind(engine);
    eng.triggerSmash = (t: number, land: number, w: number) => {
      expect(land - t).toBeCloseTo(SMASH_SWELL_EIGHTHS * EIGHTH, 9); // swells for SMASH_SWELL_EIGHTHS, hits on the landing
      smashes.push((eng.stepIdx + SMASH_SWELL_EIGHTHS) / 2); // the beat it hits on
      orig(t, land, w);
    };
    const dips: [number, number][] = [];
    const lands: number[] = [];
    const engD = engine as unknown as { triggerDip: (start: number, land: number) => void };
    const origDip = engD.triggerDip.bind(engine);
    engD.triggerDip = (start: number, land: number) => {
      dips.push([start, land]);
      origDip(start, land);
    };
    const origSmash = eng.triggerSmash;
    eng.triggerSmash = (t: number, land: number, w: number) => {
      lands.push(land);
      origSmash(t, land, w);
    };
    expect(await engine.start(0)).toBe(true);
    for (let t = 0; t < LOOP_SECONDS; t += 0.02) {
      fake.currentTime = t;
      tick!();
      engine.updateSync(t % LOOP_SECONDS, false, 1, 0.3, null, 0);
    }
    engine.dispose();
    const landingBeat = (s: number) => SEG_BEATS.slice(0, s).reduce((a, b) => a + b, 0);
    expect(smashes).toEqual([landingBeat(2)]);
    // one dip per smash, SMASH_DIP_EIGHTHS long, ending on the landing
    expect(dips).toHaveLength(1);
    expect(dips[0][1]).toBeCloseTo(lands[0], 9);
    expect(dips[0][1] - dips[0][0]).toBeCloseTo(SMASH_DIP_EIGHTHS * EIGHTH, 9);
  });

  it.skipIf(STRAIGHT === undefined)("sweeps Zone 0's void filter right down over the whole section without ducking its volume", async () => {
    const fake = new FakeContext();
    g.window = {
      AudioContext: function () {
        return fake;
      },
      setInterval: (fn: () => void) => {
        tick = fn;
        return 1;
      },
      clearInterval: () => {},
      setTimeout: (fn: () => void) => {
        fn();
        return 1;
      },
    };
    const engine = new TechnoEngine();
    const itin = new Itinerary();
    itin.pick(0, STRAIGHT!, 10); // world 1 is Zone 0 (straight exit)
    engine.setItinerary(itin);
    engine.setMuted(false);
    expect(await engine.start(0)).toBe(true);

    const eng = engine as unknown as {
      stepZone: number | undefined;
      driveTextures: (t: number, beat: number, jump: boolean) => void;
      voidVoice: { filter?: Filter; level: Gain } | null;
      space: { worldDuck?: Gain };
    };
    // No volume ducking stage on the world bus
    expect(eng.space.worldDuck).toBeUndefined();

    eng.stepZone = STRAIGHT!;
    eng.driveTextures(1.0, 0, true);
    expect(eng.voidVoice).not.toBeNull();
    expect(eng.voidVoice!.filter).toBeDefined();
    const filt = eng.voidVoice!.filter!;
    const lvl = eng.voidVoice!.level;

    // Step across the whole 8-bar section
    for (let b = 0.5; b < SEG_BEATS[0]; b += 0.5) {
      eng.driveTextures(1.0 + b * 0.4, b, false);
    }
    // Filter is band-passed black-snow noise sweeping strictly downward across the section
    expect(filt.type).toBe("bandpass");
    expect(filt.frequency.expRamps.length).toBeGreaterThan(20);
    const firstHz = filt.frequency.expRamps[0][0];
    const lastHz = filt.frequency.expRamps[filt.frequency.expRamps.length - 1][0];
    expect(firstHz).toBeGreaterThan(lastHz * 5);
    for (let i = 1; i < filt.frequency.expRamps.length; i++) {
      expect(filt.frequency.expRamps[i][0]).toBeLessThan(filt.frequency.expRamps[i - 1][0]);
    }
    // Volume stays at full VOID_LEVEL once faded in (no end-of-section volume drop)
    expect(lvl.gain.linearRamps[lvl.gain.linearRamps.length - 1][0]).toBeCloseTo(VOID_LEVEL, 6);

    engine.dispose();
  });

  it("pulls up the music (score) bus gain & LPF with swarm gain without ducking masterFilter", async () => {
    const fake = new FakeContext();
    g.window = {
      AudioContext: function () {
        return fake;
      },
      setInterval: (fn: () => void) => {
        tick = fn;
        return 1;
      },
      clearInterval: () => {},
      setTimeout: (fn: () => void) => {
        fn();
        return 1;
      },
    };
    const engine = new TechnoEngine();
    engine.setMuted(false);
    expect(await engine.start(0, 0)).toBe(true);

    // Master filter is the first filter created; score swarm filter -> score swarm gain -> masterFilter
    const masterFilter = fake.filters[0];
    const scoreSwarmGain = fake.gains.find(
      (gn) => gn.outs.includes(masterFilter) && gn.gain.value === 0,
    );
    const scoreSwarmFilter = fake.filters.find((fl) => fl.outs.includes(scoreSwarmGain));
    expect(scoreSwarmGain).toBeDefined();
    expect(scoreSwarmFilter).toBeDefined();
    expect(scoreSwarmFilter!.frequency.value).toBeCloseTo(SCORE_SWARM_CUTOFF_HZ[0], 6);

    // At signalGain = 0 (boot start / shock quench): score bus is closed, masterFilter stays open
    fake.currentTime = 0.05;
    engine.updateSync(0.05, false, 0, 0, null, 0, true);
    expect(scoreSwarmGain!.gain.lastTarget).toBeCloseTo(0, 6);
    expect(scoreSwarmFilter!.frequency.lastTarget).toBeCloseTo(SCORE_SWARM_CUTOFF_HZ[0], 6);
    expect(masterFilter.frequency.lastTarget!).toBeGreaterThan(10000);

    // Boot rail flash (signalGain = 3.0 while inBoot): score bus stays shut
    fake.currentTime = 0.08;
    engine.updateSync(0.08, false, 3.0, 0, null, 0, true);
    expect(scoreSwarmGain!.gain.lastTarget).toBeCloseTo(0, 6);
    expect(scoreSwarmFilter!.frequency.lastTarget).toBeCloseTo(SCORE_SWARM_CUTOFF_HZ[0], 6);

    // Halfway through Bar 1: both gain and cutoff rise
    fake.currentTime = 0.8;
    engine.updateSync(0.8, false, 0.5, 0, null, 0, true);
    expect(scoreSwarmGain!.gain.lastTarget!).toBeGreaterThan(0.1);
    expect(scoreSwarmGain!.gain.lastTarget!).toBeLessThan(0.9);
    expect(scoreSwarmFilter!.frequency.lastTarget!).toBeGreaterThan(SCORE_SWARM_CUTOFF_HZ[0] * 3);
    expect(scoreSwarmFilter!.frequency.lastTarget!).toBeLessThan(SCORE_SWARM_CUTOFF_HZ[1] / 3);

    // Full lock: music bus reaches full gain and top cutoff
    fake.currentTime = 1.7;
    engine.updateSync(1.7, false, 1.0, 0, null, 0, false);
    expect(scoreSwarmGain!.gain.lastTarget).toBeCloseTo(1, 6);
    expect(scoreSwarmFilter!.frequency.lastTarget).toBeCloseTo(SCORE_SWARM_CUTOFF_HZ[1], 6);

    engine.dispose();
  });

  it("modulates Zone 8's piano-like sonar ping with a vibrato LFO at DEEP_SONAR_VIBRATO", async () => {
    const fake = new FakeContext();
    g.window = {
      AudioContext: function () {
        return fake;
      },
      setInterval: (fn: () => void) => {
        tick = fn;
        return 1;
      },
      clearInterval: () => {},
      setTimeout: (fn: () => void) => {
        fn();
        return 1;
      },
    };
    const engine = new TechnoEngine();
    engine.setMuted(false);
    expect(await engine.start(0)).toBe(true);

    const beforeOscs = fake.oscs.length;
    (engine as unknown as { triggerSonar: (t: number, r: number) => void }).triggerSonar(1.0, 1.0);
    const createdOscs = fake.oscs.slice(beforeOscs);

    const carrier = createdOscs.find((o) => o.frequency.value === 1180);
    const vib = createdOscs.find((o) => Math.abs(o.frequency.value - DEEP_SONAR_VIBRATO[0]) < 1e-6);
    expect(carrier).toBeDefined();
    expect(vib).toBeDefined();
    const vibDepth = vib!.outs.find((n): n is Gain => n instanceof Gain);
    expect(vibDepth).toBeDefined();
    expect(vibDepth!.outs).toContain(carrier!.detune);
    expect(DEEP_SONAR_VIBRATO[1]).toBeGreaterThanOrEqual(30);

    engine.dispose();
  });

  it("voices Zone 7's whale call deep, harmonically rich, linearly swelled, and fed into the big reverb", async () => {
    const fake = new FakeContext();
    g.window = {
      AudioContext: function () {
        return fake;
      },
      setInterval: (fn: () => void) => {
        tick = fn;
        return 1;
      },
      clearInterval: () => {},
      setTimeout: (fn: () => void) => {
        fn();
        return 1;
      },
    };
    const engine = new TechnoEngine();
    engine.setMuted(false);
    expect(await engine.start(0)).toBe(true);

    expect(WHALE_OCTAVES).toBe(0);
    expect(WHALE_LEVEL).toBeGreaterThanOrEqual(0.25);
    expect(WHALE_BIG_VERB).toBeGreaterThan(0);
    expect(WHALE_SECONDS).toBeGreaterThanOrEqual(7.5);
    expect(WHALE_VIBRATO[0]).toBeLessThanOrEqual(3);

    const beforeOscs = fake.oscs.length;
    const beforeGains = fake.gains.length;
    (engine as unknown as { triggerWhale: (t: number, beat: number) => void }).triggerWhale(1.0, 0);
    const createdOscs = fake.oscs.slice(beforeOscs);
    const createdGains = fake.gains.slice(beforeGains);
    const bigVerb = (engine as unknown as { space: { bigVerb: Gain } }).space.bigVerb;

    // At least one sawtooth oscillator feeds harmonics into the vocal formant bandpass
    expect(createdOscs.some((o) => o.type === "sawtooth")).toBe(true);
    // The amplitude envelope swells linearly to WHALE_LEVEL, drops lower in the mix early, then tails slowly
    const envGain = createdGains.find((gn) => gn.gain.linearRamps.some(([v]) => Math.abs(v - WHALE_LEVEL) < 1e-6));
    expect(envGain).toBeDefined();
    expect(envGain!.gain.expRamps.length).toBeGreaterThanOrEqual(2);
    const [dropVal, dropAt] = envGain!.gain.expRamps[0];
    expect(dropVal).toBeLessThanOrEqual(WHALE_LEVEL * 0.35);
    expect(dropAt - 1.0).toBeLessThan(WHALE_SECONDS * 0.45);
    // Feeds into the big reverb for a cavernous tail independent of Zone 7's tight box
    expect(createdGains.some((gn) => gn.outs.includes(bigVerb) && Math.abs(gn.gain.value - WHALE_BIG_VERB) < 1e-6)).toBe(true);

    engine.dispose();
  });

  it("drops the Zone 4 Reese pitch by REESE_DROP_SEMIS at the halfway mark of the phrase", async () => {
    const fake = new FakeContext();
    g.window = {
      AudioContext: function () {
        return fake;
      },
      setInterval: (fn: () => void) => {
        tick = fn;
        return 1;
      },
      clearInterval: () => {},
      setTimeout: (fn: () => void) => {
        fn();
        return 1;
      },
    };
    const engine = new TechnoEngine();
    engine.setMuted(false);
    expect(await engine.start(0)).toBe(true);

    const eng = engine as unknown as {
      stepZone: number | undefined;
      driveReese: (t: number, beat: number, jump: boolean) => void;
      reese: { oscs: Osc[] } | null;
    };
    eng.stepZone = 4;
    eng.driveReese(1.0, 0, true);
    expect(eng.reese).not.toBeNull();
    const osc = eng.reese!.oscs[0];
    // First half (beat 4): stays at root
    eng.driveReese(2.0, 4, false);
    const firstHalfHz = osc.frequency.lastTarget;
    // Halfway mark (beat 16): drops by REESE_DROP_SEMIS
    eng.driveReese(3.0, 16, false);
    const secondHalfHz = osc.frequency.lastTarget;
    expect(firstHalfHz).not.toBeNull();
    expect(secondHalfHz).not.toBeNull();
    expect(secondHalfHz! / firstHalfHz!).toBeCloseTo(2 ** (-REESE_DROP_SEMIS / 12), 6);

    engine.dispose();
  });
});
