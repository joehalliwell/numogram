/** Oscilloscope graticule on the glass: dotted division lines and minor ticks on the centre axes. */

import { GRID_DIVS_Y, GRID_DOT_PX, GRID_SUBDIV, GRID_TICK_PX } from "../config";

/** Pixel geometry: division line positions, 1px dots along them, and tick rects [x, y, w, h]. */
export interface Graticule {
  readonly xs: readonly number[];
  readonly ys: readonly number[];
  readonly dots: readonly (readonly [number, number])[];
  readonly ticks: readonly (readonly [number, number, number, number])[];
}

export function graticule(w: number, h: number): Graticule {
  const div = h / GRID_DIVS_Y;
  const cx = Math.floor(w / 2);
  const cy = Math.floor(h / 2);
  const nx = Math.floor(w / 2 / div);
  const ny = Math.floor(GRID_DIVS_Y / 2);
  const xs: number[] = [];
  const ys: number[] = [];
  for (let k = -nx; k <= nx; k++) xs.push(Math.min(w - 1, Math.max(0, Math.floor(cx + k * div))));
  for (let k = -ny; k <= ny; k++) ys.push(Math.min(h - 1, Math.max(0, Math.floor(cy + k * div))));

  const dots: [number, number][] = [];
  for (const x of xs) for (let y = cy % GRID_DOT_PX; y < h; y += GRID_DOT_PX) dots.push([x, y]);
  // Horizontal lines skip the vertical lines' columns so every line keeps one dot pitch
  const onX = new Set(xs);
  for (const y of ys) {
    for (let x = cx % GRID_DOT_PX; x < w; x += GRID_DOT_PX) if (!onX.has(x)) dots.push([x, y]);
  }

  const ticks: [number, number, number, number][] = [];
  const step = div / GRID_SUBDIV;
  const t = GRID_TICK_PX;
  for (let k = -Math.floor(cx / step); cx + k * step < w; k++) {
    ticks.push([Math.round(cx + k * step), cy - t, 1, 2 * t + 1]);
  }
  for (let k = -Math.floor(cy / step); cy + k * step < h; k++) {
    ticks.push([cx - t, Math.round(cy + k * step), 2 * t + 1, 1]);
  }
  return { xs, ys, dots, ticks };
}
