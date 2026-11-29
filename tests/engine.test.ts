import { afterEach, describe, expect, it } from "vitest";
import { TechnoEngine } from "../src/audio/technoEngine";
import { Itinerary } from "../src/core/itinerary";
import { LOOP_SECONDS } from "../src/config";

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
  linearRampToValueAtTime(v: number, t: number) {
    this.check(v, "linearRamp");
    this.check(t, "linearRamp time");
    return this;
  }
  exponentialRampToValueAtTime(v: number, t: number) {
    this.check(v, "exponentialRamp");
    this.check(t, "exponentialRamp time");
    if (v <= 0) throw new RangeError(`exponentialRamp to ${v}`);
    return this;
  }
  setTargetAtTime(v: number, t: number, tc: number) {
    this.check(v, "setTarget");
    this.check(t, "setTarget time");
    if (!(tc > 0)) throw new RangeError(`setTarget time constant ${tc}`);
    return this;
  }
  cancelScheduledValues(t: number) {
    this.check(t, "cancel time");
    return this;
  }
}

class Node {
  connect(dest: unknown) {
    if (!(dest instanceof Node) && !(dest instanceof Param)) throw new TypeError("connect: not a node or param");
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
  async resume() {}
  async close() {}
  createGain = () => new Gain();
  createOscillator = () => new Osc();
  createBiquadFilter = () => new Filter();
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
});
