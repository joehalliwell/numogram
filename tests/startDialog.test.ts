import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../src/config";
import {
  PLAY_TRIANGLE,
  PLAY_VIEWBOX,
  StartDialogController,
  hersheySvg,
  resolveStartOptions,
} from "../src/ui/startDialog";

describe("start dialog: defaults & URL params", () => {
  it("defaults audio, flashing and gates all on (matching DEFAULTS)", () => {
    const opts = resolveStartOptions(new URLSearchParams());
    expect(DEFAULTS.audio).toBe(true);
    expect(DEFAULTS.flash).toBe(true);
    expect(DEFAULTS.gates).toBe(true);
    expect(opts).toEqual({ audio: true, flash: true, gates: true });
  });

  it("respects audio, flash and gates URL overrides", () => {
    expect(resolveStartOptions(new URLSearchParams("audio=0"))).toEqual({
      audio: false,
      flash: true,
      gates: true,
    });
    expect(resolveStartOptions(new URLSearchParams("flash=0"))).toEqual({
      audio: true,
      flash: false,
      gates: true,
    });
    expect(resolveStartOptions(new URLSearchParams("gates=0"))).toEqual({
      audio: true,
      flash: true,
      gates: false,
    });
    expect(resolveStartOptions(new URLSearchParams("audio=false&flash=off&gates=false"))).toEqual({
      audio: false,
      flash: false,
      gates: false,
    });
    expect(resolveStartOptions(new URLSearchParams("audio=on&flash=1&gates=true"))).toEqual({
      audio: true,
      flash: true,
      gates: true,
    });
  });
});

describe("start dialog: lifecycle & options", () => {
  it("stays gated until play() and delivers toggled options exactly once", () => {
    const received: { audio: boolean; flash: boolean; gates: boolean }[] = [];
    const ctrl = new StartDialogController({ audio: true, flash: true, gates: true }, (opts) => {
      received.push(opts);
    });

    expect(ctrl.isStarted).toBe(false);
    expect(received).toHaveLength(0);

    ctrl.setAudio(false);
    ctrl.setFlash(false);
    ctrl.setGates(false);
    expect(ctrl.options).toEqual({ audio: false, flash: false, gates: false });

    ctrl.setAudio(true);
    expect(ctrl.play()).toBe(true);
    expect(ctrl.isStarted).toBe(true);
    expect(received).toEqual([{ audio: true, flash: false, gates: false }]);

    // Idempotent: second play() is a no-op and post-start mutations are ignored
    ctrl.setAudio(false);
    ctrl.setFlash(true);
    ctrl.setGates(true);
    expect(ctrl.play()).toBe(false);
    expect(received).toHaveLength(1);
    expect(ctrl.options).toEqual({ audio: true, flash: false, gates: false });
  });
});

describe("start dialog: vector geometry", () => {
  it("centres the vector play triangle optically inside its viewBox", () => {
    expect(PLAY_TRIANGLE).toHaveLength(3);
    const cx = PLAY_TRIANGLE.reduce((s, [x]) => s + x, 0) / 3;
    const cy = PLAY_TRIANGLE.reduce((s, [, y]) => s + y, 0) / 3;
    expect(cx).toBeCloseTo(PLAY_VIEWBOX / 2, 6);
    expect(cy).toBeCloseTo(PLAY_VIEWBOX / 2, 6);
    for (const [x, y] of PLAY_TRIANGLE) {
      expect(x).toBeGreaterThan(0);
      expect(x).toBeLessThan(PLAY_VIEWBOX);
      expect(y).toBeGreaterThan(0);
      expect(y).toBeLessThan(PLAY_VIEWBOX);
    }
  });

  it("renders Hershey vector label paths inside uniform baseline-aligned bounds", () => {
    const audio = hersheySvg("audio", 16);
    const flashing = hersheySvg("flashing", 16);
    const gates = hersheySvg("gates", 16);
    const upper = hersheySvg("AUDIO", 16);

    expect(audio.d).toBe(upper.d); // overlayCase lower-cases labels
    expect(audio.height).toBeCloseTo(flashing.height, 6);
    expect(audio.height).toBeCloseTo(gates.height, 6);
    expect(audio.baseline).toBeCloseTo(flashing.baseline, 6);
    expect(audio.baseline).toBeCloseTo(gates.baseline, 6);
    expect(flashing.width).toBeGreaterThan(audio.width);

    for (const svg of [audio, flashing, gates]) {
      const coords = [...svg.d.matchAll(/[ML](-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/g)];
      expect(coords.length).toBeGreaterThan(0);
      for (const [, xs, ys] of coords) {
        const x = Number(xs);
        const y = Number(ys);
        expect(Number.isFinite(x)).toBe(true);
        expect(Number.isFinite(y)).toBe(true);
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThanOrEqual(svg.width);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThanOrEqual(svg.height);
      }
    }
  });
});
