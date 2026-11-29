import { describe, expect, it } from "vitest";
import { Itinerary, loreNext, pickWindow } from "../src/core/itinerary";
import { ROUTE } from "../src/core/droste";
import { SYZYGIES, current } from "../src/core/model";
import { LOOP_BEATS, LOOP_FRAMES, SEG_BEATS } from "../src/config";
import { BloomScene } from "../src/core/bloom";

describe("itinerary: which zone each world lands in and dives to", () => {
  it("follows the current of the zone's syzygy by default", () => {
    for (let z = 0; z < 10; z++) {
      const syz = SYZYGIES.find((s) => s[0] === z || s[1] === z)!;
      expect(loreNext(z)).toBe(current(syz));
    }
  });

  it("reproduces the fixed route when nobody picks", () => {
    const it = new Itinerary();
    const n = ROUTE.length;
    for (let w = 0; w < 4 * n; w++) {
      expect(it.to(w)).toBe(ROUTE[w % n]);
      expect(it.from(w)).toBe(ROUTE[(w + n - 1) % n]);
    }
  });

  it("chains worlds: each lands where the previous one dived, and a pick only rewrites the future", () => {
    const it = new Itinerary();
    const before = [0, 1, 2].map((w) => [it.from(w), it.to(w)]);
    it.pick(3, 3);
    expect([0, 1, 2].map((w) => [it.from(w), it.to(w)])).toEqual(before);
    expect(it.to(3)).toBe(3);
    for (let w = 4; w < 12; w++) {
      expect(it.from(w)).toBe(it.to(w - 1));
      expect(it.to(w)).toBe(loreNext(it.from(w)));
    }
    expect(() => it.pick(2, 9)).toThrow(); // the past is fixed once a later world is picked
  });

  it("steers the live scene: the picked world dives into the pick and the next world remerges on it", () => {
    const starts = SEG_BEATS.reduce<number[]>((a, b) => [...a, a[a.length - 1] + b], [0]);
    const at = (beat: number) => beat / LOOP_BEATS;
    const active = (scene: BloomScene, beat: number, loop: number) =>
      scene
        .buildFrame(at(beat), Math.round(at(beat) * LOOP_FRAMES), 16 / 9, loop, false)
        .zoneAnchors.find((a) => a.active)?.zone;
    const plain = new BloomScene(0);
    const steered = new BloomScene(0);
    const it = new Itinerary();
    const loop = 1;
    const w = loop * SEG_BEATS.length + 1; // segment 1 of loop 1
    it.pick(w, 3);
    steered.setItinerary(it);
    const diving = starts[2] - 0.5;
    expect(active(plain, diving, loop)).toBe(ROUTE[1]);
    expect(active(steered, diving, loop)).toBe(3);
    const landed = starts[2] + 2; // before the next handover: the zone we came through
    expect(active(plain, landed, loop)).toBe(ROUTE[1]);
    expect(active(steered, landed, loop)).toBe(3);
    // Worlds before the pick are untouched
    const early = starts[1] + 2;
    expect(active(steered, early, loop)).toBe(active(plain, early, loop));
  });

  it("only opens the pick window between the landing transition and the crisis handover", () => {
    for (let s = 0; s < SEG_BEATS.length; s++) {
      const w = pickWindow(s);
      expect(w.from).toBeGreaterThan(0);
      expect(w.until).toBeGreaterThan(w.from);
      expect(w.until).toBeLessThan(SEG_BEATS[s]);
    }
  });
});
