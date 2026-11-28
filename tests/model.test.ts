import { describe, expect, it } from "vitest";
import {
  DEMONS,
  GATES,
  SYZYGIES,
  ZONES,
  current,
  currentCycle,
  reduce,
  region,
  syzygy,
} from "../src/core/model";

describe("model arithmetic", () => {
  it("reduces digits to a single zone", () => {
    expect(reduce(0)).toBe(0);
    expect(reduce(9)).toBe(9);
    expect(reduce(10)).toBe(1);
    expect(reduce(45)).toBe(9);
    expect(reduce(36)).toBe(9);
    expect(reduce(28)).toBe(1);
  });

  it("pairs all ten zones into five syzygies summing to 9", () => {
    expect(SYZYGIES).toHaveLength(5);
    const seen = new Set<number>();
    for (const [a, b] of SYZYGIES) {
      expect(a + b).toBe(9);
      expect(a).toBeGreaterThan(b);
      seen.add(a);
      seen.add(b);
    }
    expect(seen.size).toBe(10);
    for (const z of ZONES) {
      const [a, b] = syzygy(z);
      expect(a === z || b === z).toBe(true);
    }
  });

  it("derives currents as syzygy differences and cycles match regions", () => {
    expect(current([9, 0])).toBe(9);
    expect(current([8, 1])).toBe(7);
    expect(current([7, 2])).toBe(5);
    expect(current([6, 3])).toBe(3);
    expect(current([5, 4])).toBe(1);

    expect(currentCycle(7)).toEqual([7, 5, 1]);
    expect(currentCycle(3)).toEqual([3]);
    expect(currentCycle(9)).toEqual([9]);

    expect(region(9)).toBe("PLEX");
    expect(region(0)).toBe("PLEX");
    expect(region(6)).toBe("WARP");
    expect(region(3)).toBe("WARP");
    for (const z of [1, 2, 4, 5, 7, 8]) {
      expect(region(z)).toBe("TIME-CIRCUIT");
    }
  });

  it("computes triangular cumulation gates", () => {
    expect(GATES[0]).toBe(0);
    expect(GATES[1]).toBe(1);
    expect(GATES[2]).toBe(3);
    expect(GATES[3]).toBe(6);
    expect(GATES[4]).toBe(1);
    expect(GATES[5]).toBe(6);
    expect(GATES[6]).toBe(3);
    expect(GATES[7]).toBe(1);
    expect(GATES[8]).toBe(9);
    expect(GATES[9]).toBe(9);
  });

  it("lists 45 pandemonium demons ordered by mesh with 5 syzygetic names", () => {
    expect(DEMONS).toHaveLength(45);
    expect(DEMONS.map((d) => d.mesh)).toEqual(Array.from({ length: 45 }, (_, i) => i));
    const syz = DEMONS.filter((d) => d.syzygetic);
    expect(syz).toHaveLength(5);
    expect(DEMONS[0].pair).toEqual([1, 0]);
    expect(DEMONS[36].pair).toEqual([9, 0]);
    expect(DEMONS[36].name).toBe("UTTUNUL");
  });
});
