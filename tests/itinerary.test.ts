import { describe, expect, it } from "vitest";
import { SCORE } from "../src/score";
import { Itinerary, journeyNext, linkedZones, loreNext, pickWindow } from "../src/core/itinerary";
import { ROUTE } from "../src/core/droste";
import { SYZYGIES, current } from "../src/core/model";
import { hopKind } from "../src/core/rites";
import { DIVE_BEATS, LOOP_BEATS, LOOP_FRAMES, SEG_BEATS, SEG_BOUNDS } from "../src/config";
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
    const plain = new BloomScene(SCORE, 0);
    const steered = new BloomScene(SCORE, 0);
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

  it("opens the pick window once the landing has unfurled and keeps it open up to the dive launch", () => {
    for (let s = 0; s < SEG_BEATS.length; s++) {
      const w = pickWindow(s);
      expect(w.from).toBeGreaterThan(0);
      expect(w.until).toBeGreaterThan(w.from);
      expect(w.until).toBe(SEG_BEATS[s] - DIVE_BEATS);
    }
  });

  it("records each pick's beat and the target it replaced", () => {
    const it = new Itinerary();
    const before = it.to(4);
    it.pick(4, 3, 20);
    expect(it.handover(4)).toEqual({ from: before, at: 20 });
    it.pick(4, 8, 25); // changing your mind hands over from the last pick
    expect(it.handover(4)).toEqual({ from: 3, at: 25 });
    expect(it.handover(5)).toBeUndefined();
  });

  it("hands a late pick over smoothly: the crisis crossfades from the old target, the suction never jumps", () => {
    const starts = SEG_BEATS.reduce<number[]>((a, b) => [...a, a[a.length - 1] + b], [0]);
    const loop = 1;
    const seg = 1;
    const w = loop * SEG_BEATS.length + seg;
    const pickAt = 22; // beats into the world: after the regular handover, before the dive
    const scene = new BloomScene(SCORE, 0);
    const it = new Itinerary();
    const oldTarget = it.to(w);
    const frameAt = (x: number) => {
      const t = (starts[seg] + x) / LOOP_BEATS;
      return scene.buildFrame(t, Math.round(t * LOOP_FRAMES), 16 / 9, loop, false);
    };
    scene.setItinerary(it);
    const before = frameAt(pickAt - 0.02);
    it.pick(w, 3, pickAt);
    const after = frameAt(pickAt + 0.02);
    expect(before.zoneAnchors.find((a) => a.active)?.zone).toBe(oldTarget);
    expect(after.zoneAnchors.find((a) => a.active)?.zone).toBe(oldTarget); // the new crisis isn't visible yet
    const p0 = before.targetPull!;
    const p1 = after.targetPull!;
    expect(Math.hypot(p1.x - p0.x, p1.y - p0.y)).toBeLessThan(0.01);
    expect(frameAt(pickAt + 4).zoneAnchors.find((a) => a.active)?.zone).toBe(3);
  });

  it("walks linked numogram nodes (syzygy, current, gate) in non-lore mode while still honouring user picks", () => {
    // Adjacency: distinct zones connected by a syzygy, current or gate, symmetric and connected
    for (let x = 0; x < 10; x++) {
      const nbrs = linkedZones(x);
      expect(nbrs.length).toBeGreaterThan(0);
      expect(nbrs).not.toContain(x);
      for (const y of nbrs) {
        expect(hopKind(x, y) !== null || hopKind(y, x) !== null).toBe(true);
        expect(linkedZones(y)).toContain(x);
      }
    }

    const it = new Itinerary(undefined, journeyNext(42));
    const visited = new Set<number>();
    for (let w = 0; w < 200; w++) {
      const from = it.from(w);
      const target = it.to(w);
      expect(linkedZones(from)).toContain(target);
      expect(target).not.toBe(from);
      if (w > 0) expect(from).toBe(it.to(w - 1));
      visited.add(target);
    }
    // Graph walk reaches all ten zones (escapes Torque into Warp & Plex and returns)
    expect(visited.size).toBe(10);

    // Deterministic for the same seed, distinct across seeds
    const same = new Itinerary(undefined, journeyNext(42));
    const other = new Itinerary(undefined, journeyNext(99));
    const seq = (x: Itinerary) => Array.from({ length: 16 }, (_, w) => x.to(w));
    expect(seq(same)).toEqual(seq(it));
    expect(seq(other)).not.toEqual(seq(it));

    // User pick still overrides (even to a non-linked zone) and leaves earlier worlds intact
    const steered = new Itinerary(undefined, journeyNext(42));
    const before = [0, 1, 2].map((w) => steered.to(w));
    steered.pick(3, 0);
    expect([0, 1, 2].map((w) => steered.to(w))).toEqual(before);
    expect(steered.to(3)).toBe(0);
    expect(steered.from(4)).toBe(0);
    expect(steered.to(4)).toBe(9); // Zone 0 is linked only to Zone 9

    // Switching strategy rewrites only future worlds from `fromWorld` onward
    const switching = new Itinerary(undefined, journeyNext(42));
    const first4 = [0, 1, 2, 3].map((w) => switching.to(w));
    switching.setStrategy(loreNext, 4);
    expect([0, 1, 2, 3].map((w) => switching.to(w))).toEqual(first4);
    for (let w = 4; w < 10; w++) {
      expect(switching.to(w)).toBe(loreNext(switching.from(w)));
    }
  });

  it("puts the planner's destination and the next hop for the current world on the frame", () => {
    const scene = new BloomScene(SCORE, 0);
    const itin = new Itinerary(undefined, journeyNext(3));
    scene.setItinerary(itin);
    for (const k of [0.2, 0.5, 0.85].map((x) => Math.round(x * LOOP_FRAMES))) {
      const f = scene.buildFrame(k / LOOP_FRAMES, k, 16 / 9, 2, false);
      const seg = SEG_BOUNDS.findIndex((b, i) => k / LOOP_FRAMES >= b && k / LOOP_FRAMES < SEG_BOUNDS[i + 1]);
      expect(f.seek).toBe(itin.destination(2 * SEG_BEATS.length + seg)); // loopCount 2
      expect(f.next).toBe(itin.to(2 * SEG_BEATS.length + seg));
    }
  });
});
