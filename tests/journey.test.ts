import { describe, expect, it } from "vitest";
import { Itinerary, journeyNext, linkedZones, novelTarget, pathStep, zoneDistance } from "../src/core/itinerary";

const ZONES = [...Array(10).keys()];
const diameter = Math.max(...ZONES.flatMap((a) => ZONES.map((b) => zoneDistance(a, b))));

describe("journey: pick the least-visited zone, then path to it", () => {
  it("the target is a least-visited zone other than where we are", () => {
    for (const history of [[1], [1, 5, 1, 7, 1], [9, 0, 9, 8, 1, 4, 5, 6, 3, 2, 7]]) {
      const here = history[history.length - 1];
      const t = novelTarget(history, 42);
      expect(t).not.toBe(here);
      const count = (z: number) => history.filter((h) => h === z).length;
      for (const z of ZONES) if (z !== here) expect(count(t)).toBeLessThanOrEqual(count(z));
    }
  });

  it("each step is one numogram link that shortens the path to the target", () => {
    for (const from of ZONES) {
      for (const to of ZONES) {
        if (from === to) continue;
        const next = pathStep(from, to, 42);
        expect(linkedZones(from)).toContain(next);
        expect(zoneDistance(next, to)).toBe(zoneDistance(from, to) - 1);
      }
    }
  });

  it("is deterministic, moves only along links, and visits every zone within 10 journeys", () => {
    for (const origin of ZONES) {
      const a = new Itinerary(origin, journeyNext(7));
      const b = new Itinerary(origin, journeyNext(7));
      const seen = new Set([origin]);
      for (let w = 0; w < 10 * diameter; w++) {
        expect(a.to(w)).toBe(b.to(w));
        expect(linkedZones(a.from(w))).toContain(a.to(w));
        seen.add(a.to(w));
      }
      expect(seen.size).toBe(10);
    }
  });

  it("carries on from wherever a pick puts it", () => {
    const it0 = new Itinerary(1, journeyNext(7));
    it0.pick(2, 0);
    expect(it0.from(3)).toBe(0);
    for (let w = 3; w < 30; w++) expect(linkedZones(it0.from(w))).toContain(it0.to(w));
  });
});

describe("the planner's destination", () => {
  it("Itinerary.destination is the journey's target for that world's history; null without a planner", () => {
    const it0 = new Itinerary(1, journeyNext(7));
    for (let w = 0; w < 20; w++) {
      const history = [1, ...Array.from({ length: w }, (_, i) => it0.to(i))];
      expect(it0.destination(w)).toBe(novelTarget(history, 7));
    }
    expect(new Itinerary(1).destination(3)).toBeNull();
  });
});
