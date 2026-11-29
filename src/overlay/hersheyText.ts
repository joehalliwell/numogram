/** Lays out overlay labels in Hershey Simplex (OpenCV's FONT_HERSHEY_SIMPLEX vector face). */

import type { TextAnchor } from "../core/types";
import { HERSHEY_CAP, SIMPLEX } from "./hershey";
import { DEFAULTS, HERSHEY_MONO_ADVANCE } from "../config";

/** Cap height as a fraction of the nominal font size, matching the old monospace labels' cap height. */
export const HERSHEY_CAP_EM = 0.72;

export interface HersheyLayout {
  /** Pixel polylines [x0, y0, x1, y1, ...] relative to the anchor point, y down. */
  readonly strokes: readonly (readonly number[])[];
  readonly width: number;
}

// Each glyph's ink extent in font units (min x, max x), for centring it in its monospace cell
const INK: readonly (readonly [number, number])[] = SIMPLEX.map(([, strokes]) => {
  let lo = Infinity;
  let hi = -Infinity;
  for (const st of strokes) for (let i = 0; i < st.length; i += 2) (lo = Math.min(lo, st[i])), (hi = Math.max(hi, st[i]));
  return lo <= hi ? [lo, hi] : [0, 0];
});

let mono: boolean = DEFAULTS.mono;
/** The app's monospace toggle (Tab pane, ?mono=1). */
export function setHersheyMono(on: boolean): void {
  mono = on;
}

/**
 * Proportional by default (each glyph its own advance). Monospaced (`mono`): every character takes
 * one HERSHEY_MONO_ADVANCE cell; its ink is centred in the cell, squeezed horizontally if wider than
 * the cell less a unit of side bearing each side.
 */
export function layoutHershey(text: string, px: number, anchor: TextAnchor = "left", monospace = mono): HersheyLayout {
  const k = (HERSHEY_CAP_EM * px) / HERSHEY_CAP;
  const cell = HERSHEY_MONO_ADVANCE;
  const chars = [...text];
  const adv = (ch: string) => (SIMPLEX[ch.codePointAt(0)! - 32] ?? SIMPLEX[0])[0];
  const width = chars.reduce((w, ch) => w + (monospace ? cell : adv(ch)), 0) * k;
  const ox = anchor === "middle" || anchor === "centre" ? -width / 2 : anchor === "right" ? -width : 0;
  const oy = anchor === "centre" ? (HERSHEY_CAP * k) / 2 : 0;

  const strokes: number[][] = [];
  let pen = ox;
  for (const ch of chars) {
    const code = ch.codePointAt(0)! - 32;
    const known = SIMPLEX[code] !== undefined;
    const glyph = known ? SIMPLEX[code][1] : SIMPLEX[0][1];
    const [lo, hi] = known ? INK[code] : [0, 0];
    const ink = hi - lo;
    // Proportional: the glyph as drawn; monospace: its ink centred (and squeezed if need be) in the cell
    const sx = monospace && ink > cell - 2 ? (cell - 2) / ink : 1;
    const shift = monospace ? (cell - ink * sx) / 2 - lo * sx : 0;
    for (const st of glyph) {
      const out = new Array<number>(st.length);
      for (let i = 0; i < st.length; i += 2) {
        out[i] = pen + (shift + st[i] * sx) * k;
        out[i + 1] = oy - st[i + 1] * k;
      }
      strokes.push(out);
    }
    pen += (monospace ? cell : adv(ch)) * k;
  }
  return { strokes, width };
}
