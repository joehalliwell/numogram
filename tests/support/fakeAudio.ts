/**
 * A strict stand-in for Web Audio: every call the engine makes is checked the way a browser checks it
 * (non-finite values and exponential ramps to <= 0 throw, delays must fit their line), so a bug that
 * would silence the browser fails here instead.
 *
 * With `record()` on, every scheduling call, direct assignment, node creation, connection and buffer
 * is also logged as a line of text (numbers to 6 significant figures), with the time it lands at, for
 * the equivalence harness.
 */

let log: { at: number; line: string }[] | null = null;
let now = 0;

const num = (v: number) => (Number.isFinite(v) ? Number(v.toPrecision(6)).toString() : String(v));
function emit(at: number, line: string): void {
  log?.push({ at, line });
}

/** FNV-1a over a float array's 6-significant-figure text: a compact fingerprint of a buffer or curve. */
function fingerprint(a: ArrayLike<number>): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < a.length; i++) {
    const s = num(a[i]);
    for (let j = 0; j < s.length; j++) {
      h ^= s.charCodeAt(j);
      h = Math.imul(h, 0x01000193);
    }
    h ^= 0x2c;
    h = Math.imul(h, 0x01000193);
  }
  return `${a.length}:${(h >>> 0).toString(16)}`;
}

export class Param {
  private v: number;
  constructor(
    v = 0,
    private readonly max = Infinity,
    readonly label = "param",
  ) {
    this.v = v;
  }
  get value(): number {
    return this.v;
  }
  set value(v: number) {
    this.v = v;
    emit(now, `${this.label}=${num(v)}`);
  }
  private check(v: number, what: string): void {
    if (!Number.isFinite(v)) throw new TypeError(`${what}: non-finite value ${v}`);
  }
  setValueAtTime(v: number, t: number) {
    this.check(v, "setValueAtTime");
    this.check(t, "setValueAtTime time");
    if (v > this.max) throw new RangeError(`setValueAtTime: ${v} > max ${this.max}`);
    emit(t, `${this.label} set ${num(v)}`);
    return this;
  }
  readonly linearRamps: [number, number][] = [];
  linearRampToValueAtTime(v: number, t: number) {
    this.check(v, "linearRamp");
    this.check(t, "linearRamp time");
    this.linearRamps.push([v, t]);
    emit(t, `${this.label} lin ${num(v)}`);
    return this;
  }
  readonly expRamps: [number, number][] = [];
  exponentialRampToValueAtTime(v: number, t: number) {
    this.check(v, "exponentialRamp");
    this.check(t, "exponentialRamp time");
    if (v <= 0) throw new RangeError(`exponentialRamp to ${v}`);
    this.expRamps.push([v, t]);
    emit(t, `${this.label} exp ${num(v)}`);
    return this;
  }
  setTargetAtTime(v: number, t: number, tc: number) {
    this.check(v, "setTarget");
    this.check(t, "setTarget time");
    if (!(tc > 0)) throw new RangeError(`setTarget time constant ${tc}`);
    this.lastTarget = v;
    emit(t, `${this.label} target ${num(v)} ${num(tc)}`);
    return this;
  }
  lastTarget: number | null = null;
  cancelScheduledValues(t: number) {
    this.check(t, "cancel time");
    emit(t, `${this.label} cancel`);
    return this;
  }
}

export class Node {
  readonly kind: string = "node";
  readonly outs: unknown[] = [];
  connect(dest: unknown) {
    if (!(dest instanceof Node) && !(dest instanceof Param)) throw new TypeError("connect: not a node or param");
    this.outs.push(dest);
    emit(now, `${this.kind}->${dest instanceof Node ? dest.kind : dest.label}`);
    return dest;
  }
  disconnect() {}
}
export class Gain extends Node {
  readonly kind = "gain";
  gain = new Param(1, Infinity, "gain.gain");
}
/** Records assignments to a string-valued node property (oscillator or filter type). */
function typed(label: string, initial: string) {
  let v = initial;
  return {
    get: () => v,
    set: (x: string) => {
      v = x;
      emit(now, `${label}=${x}`);
    },
  };
}
export class Osc extends Node {
  readonly kind = "osc";
  private readonly t = typed("osc.type", "sine");
  get type() {
    return this.t.get();
  }
  set type(x: string) {
    this.t.set(x);
  }
  frequency = new Param(440, Infinity, "osc.frequency");
  detune = new Param(0, Infinity, "osc.detune");
  start(t = 0) {
    if (!Number.isFinite(t)) throw new TypeError("start: non-finite");
    emit(t, "osc start");
  }
  stop(t = 0) {
    if (!Number.isFinite(t)) throw new TypeError("stop: non-finite");
    emit(t, "osc stop");
  }
}
export class Filter extends Node {
  readonly kind = "filter";
  private readonly t = typed("filter.type", "lowpass");
  get type() {
    return this.t.get();
  }
  set type(x: string) {
    this.t.set(x);
  }
  frequency = new Param(350, Infinity, "filter.frequency");
  Q = new Param(1, Infinity, "filter.Q");
  gain = new Param(0, Infinity, "filter.gain");
}
export class Delay extends Node {
  readonly kind = "delay";
  delayTime: Param;
  constructor(max: number) {
    super();
    if (!(max > 0 && max < 180)) throw new RangeError(`createDelay(${max})`);
    this.delayTime = new Param(0, max, "delay.delayTime");
  }
}
export class Panner extends Node {
  readonly kind = "panner";
  pan = new Param(0, Infinity, "panner.pan");
}
export class Shaper extends Node {
  readonly kind = "shaper";
  private c: Float32Array | null = null;
  get curve() {
    return this.c;
  }
  set curve(x: Float32Array | null) {
    this.c = x;
    emit(now, `shaper.curve=${x ? fingerprint(x) : "null"}`);
  }
  oversample = "none";
}
export class Buffer {
  private readonly data: Float32Array[];
  constructor(
    channels: number,
    readonly length: number,
    readonly sampleRate: number,
  ) {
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
  fingerprint(): string {
    return this.data.map(fingerprint).join("|");
  }
}
export class Convolver extends Node {
  readonly kind = "convolver";
  private b: Buffer | null = null;
  get buffer() {
    return this.b;
  }
  set buffer(x: Buffer | null) {
    this.b = x;
    emit(now, `convolver.buffer=${x ? x.fingerprint() : "null"}`);
  }
}
export class Source extends Node {
  readonly kind = "source";
  private b: Buffer | null = null;
  get buffer() {
    return this.b;
  }
  set buffer(x: Buffer | null) {
    this.b = x;
    emit(now, `source.buffer=${x ? x.fingerprint() : "null"}`);
  }
  loop = false;
  start(t = 0, offset = 0) {
    if (!Number.isFinite(t) || !Number.isFinite(offset)) throw new TypeError("source start: non-finite");
    if (this.b && offset > this.b.duration) throw new RangeError("source start: offset past the buffer");
    emit(t, `source start ${num(offset)}`);
  }
  stop(t = 0) {
    emit(t, "source stop");
  }
}

export class FakeContext {
  sampleRate = 8000; // small, so building the rooms stays quick
  private t = 0;
  get currentTime() {
    return this.t;
  }
  set currentTime(x: number) {
    this.t = x;
    now = x;
  }
  state = "running";
  destination = new (class extends Node {
    readonly kind = "destination";
  })();
  readonly filters: Filter[] = [];
  readonly gains: Gain[] = [];
  readonly oscs: Osc[] = [];
  constructor() {
    now = 0;
  }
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

/** Start logging every call (see the module comment); `stop()` returns the log. */
export function record(): { stop: () => { at: number; line: string }[] } {
  log = [];
  return {
    stop: () => {
      const out = log ?? [];
      log = null;
      return out;
    },
  };
}

/** Install `fake` as the browser's AudioContext and timers; returns the scheduler tick the engine registers. */
export function installFakeWindow(fake: FakeContext): { tick: () => void; uninstall: () => void } {
  const g = globalThis as unknown as { window?: unknown };
  let tick: (() => void) | null = null;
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
  return {
    tick: () => {
      if (!tick) throw new Error("the engine registered no scheduler tick");
      tick();
    },
    uninstall: () => {
      delete g.window;
    },
  };
}
