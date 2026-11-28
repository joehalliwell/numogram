/** Lays out overlay labels in Hershey Simplex (OpenCV's FONT_HERSHEY_SIMPLEX vector face). */

import type { TextAnchor } from "../core/types";
import { HERSHEY_CAP, SIMPLEX } from "./hershey";

/** Cap height as a fraction of the nominal font size, matching the old monospace labels' cap height. */
export const HERSHEY_CAP_EM = 0.72;

export interface HersheyLayout {
  /** Pixel polylines [x0, y0, x1, y1, ...] relative to the anchor point, y down. */
  readonly strokes: readonly (readonly number[])[];
  readonly width: number;
}

export function layoutHershey(text: string, px: number, anchor: TextAnchor = "left"): HersheyLayout {
  const k = (HERSHEY_CAP_EM * px) / HERSHEY_CAP;
  const space = SIMPLEX[0];
  let width = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0)! - 32;
    width += (SIMPLEX[code] ?? space)[0] * k;
  }
  const ox = anchor === "middle" || anchor === "centre" ? -width / 2 : anchor === "right" ? -width : 0;
  const oy = anchor === "centre" ? (HERSHEY_CAP * k) / 2 : 0;

  const strokes: number[][] = [];
  let pen = ox;
  for (const ch of text) {
    const code = ch.codePointAt(0)! - 32;
    const [adv, glyph] = SIMPLEX[code] ?? space;
    for (const s of glyph) {
      const out = new Array<number>(s.length);
      for (let i = 0; i < s.length; i += 2) {
        out[i] = pen + s[i] * k;
        out[i + 1] = oy - s[i + 1] * k;
      }
      strokes.push(out);
    }
    pen += adv * k;
  }
  return { strokes, width };
}
