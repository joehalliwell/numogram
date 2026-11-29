import { describe, expect, it } from "vitest";
import { BloomScene } from "../src/core/bloom";
import { graticule } from "../src/overlay/graticule";
import { renderOverlay } from "../src/overlay/overlayRenderer";
import { DEFAULTS, GRID_DIVS_Y, GRID_DOT_PX, GRID_SUBDIV, ORANGE_CSS } from "../src/config";

describe("oscilloscope graticule", () => {
  const W = 1600;
  const H = 900;
  const g = graticule(W, H);
  const div = H / GRID_DIVS_Y;

  it("is centred, with square divisions spanning the screen height", () => {
    expect(g.xs).toContain(Math.floor(W / 2));
    expect(g.ys).toContain(Math.floor(H / 2));
    expect(g.ys).toHaveLength(GRID_DIVS_Y + 1);
    for (const ls of [g.xs, g.ys]) {
      for (let i = 1; i < ls.length; i++) expect(Math.abs(ls[i] - ls[i - 1] - div)).toBeLessThanOrEqual(1);
    }
    expect(Math.min(...g.xs)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...g.xs)).toBeLessThan(W);
    expect(Math.max(...g.ys)).toBeLessThan(H);
  });

  it("draws its lines as sparse 1px dots (dim but opaque), aligned through the centre", () => {
    const onLine = g.dots.filter(([x]) => x === Math.floor(W / 2)).map(([, y]) => y).sort((a, b) => a - b);
    for (let i = 1; i < onLine.length; i++) expect(onLine[i] - onLine[i - 1]).toBe(GRID_DOT_PX);
    expect(onLine).toContain(Math.floor(H / 2));
    for (const [x, y] of g.dots) {
      expect(g.xs.includes(x) || g.ys.includes(y)).toBe(true);
      expect(x >= 0 && x < W && y >= 0 && y < H).toBe(true);
    }
  });

  it("puts minor ticks on the centre axes every 1/GRID_SUBDIV of a division", () => {
    const cy = Math.floor(H / 2);
    const xsTicks = g.ticks.filter((t) => t[3] > 1 && t[1] < cy && t[1] + t[3] > cy).map((t) => t[0]).sort((a, b) => a - b);
    expect(xsTicks.length).toBeGreaterThan(GRID_SUBDIV * 2);
    for (let i = 1; i < xsTicks.length; i++) {
      expect(Math.abs(xsTicks[i] - xsTicks[i - 1] - div / GRID_SUBDIV)).toBeLessThanOrEqual(1);
    }
  });
});

describe("graticule on screen", () => {
  const fills = (grid: boolean, inBoot: boolean): number => {
    let n = 0;
    const state: Record<string, unknown> = { fillStyle: "#000000" };
    const ctx = new Proxy(state, {
      get(t, k) {
        if (k === "fill") return () => void (t.fillStyle === ORANGE_CSS && n++);
        if (k in t) return t[k as string];
        return () => undefined;
      },
      set(t, k, v) {
        t[k as string] = v;
        return true;
      },
    }) as unknown as CanvasRenderingContext2D;
    (globalThis as Record<string, unknown>).Path2D ??= class {
      moveTo() {}
      lineTo() {}
      rect() {}
    };
    const frame = { ...new BloomScene(0).buildFrame(0.5, 720, 16 / 9, 2, false), inBoot };
    renderOverlay(ctx, 1600, 900, frame, null, 0, true, null, grid);
    return n;
  };

  it("is drawn on the glass even while the overlay has no lock, and only when enabled", () => {
    expect(fills(true, true)).toBe(1);
    expect(fills(false, true)).toBe(0);
  });

  it("is on by default, as are full insight and the white flash", () => {
    expect(DEFAULTS.grid).toBe(true);
    expect(DEFAULTS.insightFull).toBe(true);
    expect(DEFAULTS.flash).toBe(true);
  });
});
