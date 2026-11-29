/** Crisp single-orange analysis overlay rendered on Canvas2D over the swarm. */

import { hnoise } from "../core/anim";
import { wrapPi } from "../core/bloom";
import { ZONE_LORE } from "../core/model";
import { segment } from "../core/text";
import type {
  GraphEdgeOverlay,
  SceneFrame,
  SwarmTelemetry,
  TextAnchor,
  TextOp,
  Vec2,
  ZoneAnchor,
  ZoneMeasurement,
} from "../core/types";
import {
  type ResolvedReticle,
  computeGlitch,
  overlayLocked,
  resolveReticles,
} from "./glitch";
import { layoutHershey } from "./hersheyText";
import type { TrackerGeometry } from "./tracker";
import {
  ACTIVE_GAP_PX,
  ACCENT,
  TEXT_MEDIUM,
  TEXT_STROKE_PX,
  RITE_DOT_PX,
  TRACKER_TRAIL_STRIDE,
  TEXT_SIZE,
  HUD_BASELINE_Y,
  TELETYPE_LINE_SPACING,
  TELETYPE_SIZE,
} from "../config";

const T_LABEL = TEXT_MEDIUM;
const T_READ = TEXT_MEDIUM;

function snap(v: number, h: number): number {
  return Math.floor(v * h) + 0.5;
}

/**
 * The overlay's one typographic case: lower case, word hyphens (after a letter) as "_", fields
 * separated by single spaces. A minus sign before a number is kept. Multi-word fields are joined
 * where the label is built (`segment`), since only the builder knows where a field ends.
 */
export function overlayCase(text: string): string {
  return text
    .toLowerCase()
    .replace(/(?<=\p{L})-/gu, "_")
    .replace(/ {2,}/g, " ");
}

function drawText(
  ctx: CanvasRenderingContext2D,
  h: number,
  text: string,
  xNorm: number,
  yNorm: number,
  sizeNorm: number,
  alpha: number,
  anchor: TextAnchor = "left",
  halo = false,
): void {
  if (alpha < 0.5) return;
  const px = Math.max(8, sizeNorm * h);
  const { strokes } = layoutHershey(overlayCase(text), px, anchor);
  const x = Math.round(xNorm * h);
  const y = Math.round(yNorm * h);
  const lw = TEXT_STROKE_PX;
  // Odd widths sit on pixel centres, even widths on pixel edges, so strokes stay crisp.
  const half = lw % 2 === 1 ? 0.5 : 0;
  const path = new Path2D();
  for (const s of strokes) {
    path.moveTo(Math.round(x + s[0]) + half, Math.round(y + s[1]) + half);
    if (s.length === 2)
      path.lineTo(
        Math.round(x + s[0]) + half + 0.01,
        Math.round(y + s[1]) + half,
      );
    for (let i = 2; i < s.length; i += 2) {
      path.lineTo(Math.round(x + s[i]) + half, Math.round(y + s[i + 1]) + half);
    }
  }
  ctx.lineJoin = "miter";
  ctx.lineCap = "square";
  if (halo) {
    ctx.lineWidth = lw + 4;
    ctx.strokeStyle = "#000000";
    ctx.stroke(path);
  }
  ctx.lineWidth = lw;
  ctx.strokeStyle = ACCENT;
  ctx.stroke(path);
  ctx.lineCap = "butt";
}

function drawBox(
  ctx: CanvasRenderingContext2D,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): void {
  const sx0 = snap(x0, h);
  const sy0 = snap(y0, h);
  const sx1 = snap(x1, h);
  const sy1 = snap(y1, h);
  ctx.lineWidth = 1;
  ctx.strokeStyle = ACCENT;
  ctx.strokeRect(sx0, sy0, sx1 - sx0, sy1 - sy0);
}

function drawTargetBrackets(
  ctx: CanvasRenderingContext2D,
  h: number,
  cx: number,
  cy: number,
  half: number,
): void {
  const x0 = snap(cx - half, h);
  const y0 = snap(cy - half, h);
  const x1 = snap(cx + half, h);
  const y1 = snap(cy + half, h);
  const leg = Math.max(8, Math.min(28, Math.round(half * h * 0.34)));

  ctx.lineWidth = 1;
  ctx.strokeStyle = ACCENT;
  ctx.beginPath();
  // Top-left
  ctx.moveTo(x0, y0 + leg);
  ctx.lineTo(x0, y0);
  ctx.lineTo(x0 + leg, y0);
  // Top-right
  ctx.moveTo(x1 - leg, y0);
  ctx.lineTo(x1, y0);
  ctx.lineTo(x1, y0 + leg);
  // Bottom-right
  ctx.moveTo(x1, y1 - leg);
  ctx.lineTo(x1, y1);
  ctx.lineTo(x1 - leg, y1);
  // Bottom-left
  ctx.moveTo(x0 + leg, y1);
  ctx.lineTo(x0, y1);
  ctx.lineTo(x0, y1 - leg);
  ctx.stroke();
}

function drawGraphEdge(
  ctx: CanvasRenderingContext2D,
  h: number,
  edge: GraphEdgeOverlay,
): void {
  if (edge.alpha < 0.5 || edge.pts.length < 2) return;
  ctx.lineWidth = 1;
  ctx.strokeStyle = ACCENT;
  ctx.setLineDash(edge.kind === "syzygy" ? [4, 4] : []);

  ctx.beginPath();
  ctx.moveTo(snap(edge.pts[0][0], h), snap(edge.pts[0][1], h));
  for (let i = 1; i < edge.pts.length; i++) {
    ctx.lineTo(snap(edge.pts[i][0], h), snap(edge.pts[i][1], h));
  }
  ctx.stroke();

  if (edge.kind === "current") {
    const n = edge.pts.length;
    const tipX = edge.pts[n - 1][0] * h;
    const tipY = edge.pts[n - 1][1] * h;
    const prevX = edge.pts[n - 2][0] * h;
    const prevY = edge.pts[n - 2][1] * h;
    const dx = tipX - prevX;
    const dy = tipY - prevY;
    const len = Math.hypot(dx, dy);
    if (len > 1e-4) {
      const ux = dx / len;
      const uy = dy / len;
      const px = -uy;
      const py = ux;
      const headLen = Math.max(6, h * 0.0085);
      const wing = headLen * 0.52;
      ctx.beginPath();
      ctx.moveTo(
        tipX - ux * headLen + px * wing,
        tipY - uy * headLen + py * wing,
      );
      ctx.lineTo(tipX, tipY);
      ctx.lineTo(
        tipX - ux * headLen - px * wing,
        tipY - uy * headLen - py * wing,
      );
      ctx.stroke();
    }
  }

  ctx.setLineDash([]);
}

/** Pixel dots every RITE_DOT_PX along a screen-space polyline, up to `progress` of its length. */
export function riteDots(pts: readonly Vec2[], progress: number, h: number): Vec2[] {
  const px = pts.map(([x, y]) => [x * h, y * h] as Vec2);
  let total = 0;
  for (let i = 1; i < px.length; i++) total += Math.hypot(px[i][0] - px[i - 1][0], px[i][1] - px[i - 1][1]);
  const upto = Math.max(0, Math.min(1, progress)) * total;
  const out: Vec2[] = [];
  let next = 0;
  let acc = 0;
  for (let i = 1; i < px.length && next <= upto; i++) {
    const [ax, ay] = px[i - 1];
    const [bx, by] = px[i];
    const seg = Math.hypot(bx - ax, by - ay);
    while (next <= acc + seg && next <= upto) {
      const f = seg > 0 ? (next - acc) / seg : 0;
      out.push([ax + (bx - ax) * f, ay + (by - ay) * f]);
      next += RITE_DOT_PX;
    }
    acc += seg;
  }
  return out;
}

/** The point `progress` of the way along a polyline (same space as `pts`): the rite's head. */
export function riteHead(pts: readonly Vec2[], progress: number): Vec2 {
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  let left = Math.max(0, Math.min(1, progress)) * total;
  for (let i = 1; i < pts.length; i++) {
    const seg = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (left <= seg && seg > 0) {
      const f = left / seg;
      return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * f, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * f];
    }
    left -= seg;
  }
  return pts[pts.length - 1];
}

/** A rite being performed: 1px dots along its path so far, and a small box at its head. */
function drawRite(ctx: CanvasRenderingContext2D, h: number, rite: NonNullable<SceneFrame["rite"]>): void {
  ctx.fillStyle = ACCENT;
  for (const [x, y] of riteDots(rite.pts, rite.progress, h)) ctx.fillRect(Math.floor(x), Math.floor(y), 1, 1);
  const [hx, hy] = riteHead(rite.pts, rite.progress);
  const q = 2 / h;
  drawBox(ctx, h, hx - q, hy - q, hx + q, hy + q);
}

function dot(ctx: CanvasRenderingContext2D, h: number, x: number, y: number): void {
  ctx.fillRect(Math.floor(x * h), Math.floor(y * h), 1, 1);
}

/** Kalman internals: 1px trail dots, +-k residual crosshair with end ticks, dotted lead to a small box. */
function drawTracker(ctx: CanvasRenderingContext2D, h: number, g: TrackerGeometry): void {
  ctx.fillStyle = ACCENT;
  for (let i = 0; i < g.trail.length; i += TRACKER_TRAIL_STRIDE) dot(ctx, h, g.trail[i][0], g.trail[i][1]);

  const cx = Math.floor(g.centre[0] * h);
  const cy = Math.floor(g.centre[1] * h);
  const a = Math.max(4, Math.round(g.arm * h));
  const gap = 3;
  const tick = 3;
  ctx.fillRect(cx - a, cy, a - gap, 1);
  ctx.fillRect(cx + gap + 1, cy, a - gap, 1);
  ctx.fillRect(cx, cy - a, 1, a - gap);
  ctx.fillRect(cx, cy + gap + 1, 1, a - gap);
  ctx.fillRect(cx - a, cy - tick, 1, 2 * tick + 1);
  ctx.fillRect(cx + a, cy - tick, 1, 2 * tick + 1);
  ctx.fillRect(cx - tick, cy - a, 2 * tick + 1, 1);
  ctx.fillRect(cx - tick, cy + a, 2 * tick + 1, 1);

  const lx = g.lead[0] * h;
  const ly = g.lead[1] * h;
  const len = Math.hypot(lx - cx, ly - cy);
  if (len > a) {
    for (let d = gap + 3; d < len - 3; d += 3) {
      dot(ctx, h, (cx + ((lx - cx) * d) / len) / h, (cy + ((ly - cy) * d) / len) / h);
    }
    const q = 2.5 / h;
    drawBox(ctx, h, g.lead[0] - q, g.lead[1] - q, g.lead[0] + q, g.lead[1] + q);
  }
  drawText(
    ctx,
    h,
    `kf ${g.residual.toFixed(3)}`,
    g.centre[0] + g.arm + 0.006,
    g.centre[1] - 0.006,
    T_LABEL,
    1,
    "left",
    true,
  );

  // Roll servo: dotted horizon at the camera roll (outside the crosshair), boxes at the square-up goal
  const [h0, h1] = g.horizon;
  const hx = (h1[0] - h0[0]) / 2;
  const hy = (h1[1] - h0[1]) / 2;
  const hLen = Math.hypot(hx, hy) * h;
  for (let d = a + 2; d <= hLen; d += 4) {
    const f = d / hLen;
    dot(ctx, h, g.centre[0] + hx * f, g.centre[1] + hy * f);
    dot(ctx, h, g.centre[0] - hx * f, g.centre[1] - hy * f);
  }
  if (g.targetMarks) {
    const q = 1.5 / h;
    for (const [mx, my] of g.targetMarks) drawBox(ctx, h, mx - q, my - q, mx + q, my + q);
  }
  const deg = (r: number) => ((wrapPi(r) * 180) / Math.PI).toFixed(1); // the roll may have wound whole turns
  drawText(
    ctx,
    h,
    g.targetMarks ? `rl ${deg(g.roll.angle)} > ${deg(g.roll.target)}` : `rl ${deg(g.roll.angle)}`,
    g.centre[0] + g.arm + 0.006,
    g.centre[1] + T_LABEL + 0.004,
    T_LABEL,
    1,
    "left",
    true,
  );
}

/** Instrument HUD text (beat counter, zone path): drawn every frame, whatever the analysis' lock. */
export function isHud(op: TextOp): boolean {
  return op.role === "counter" || op.role === "timeloop";
}

/** Current-frame anchors joined with the (async, possibly older) live telemetry counts. */
function currentZones(
  frame: SceneFrame,
  telemetry: SwarmTelemetry | null,
): ZoneMeasurement[] {
  const key = (a: { zone: number; diveTarget?: boolean }) =>
    `${a.zone}:${a.diveTarget ? 1 : 0}`;
  const counts = new Map<string, ZoneMeasurement>();
  for (const zm of telemetry?.zones ?? []) counts.set(key(zm.anchor), zm);
  return frame.zoneAnchors.map((anchor) => {
    const zm = counts.get(key(anchor));
    return {
      anchor,
      resolved: zm?.resolved ?? 0,
      coverage: zm?.coverage ?? 0,
      flying: zm?.flying ?? 0,
    };
  });
}

/** Active-zone lore line: Sarkonian mesh-tag, Munumese particle, and System Notes phrase. */
export function activeZoneLore(zone: number): string {
  const entry = ZONE_LORE[zone];
  return `${entry.tag} ${entry.particle} ${segment(entry.epithet)}`;
}

/** Lore line shown on a reticle: active (double-bordered) zone only, in the lore insight stage. */
export function reticleLore(zone: number, isDouble: boolean, insight: number): string | null {
  return isDouble && insight >= 2 ? activeZoneLore(zone) : null;
}

function drawReticle(
  ctx: CanvasRenderingContext2D,
  h: number,
  item: ResolvedReticle,
  readouts: boolean,
  insight: number,
): void {
  const { measurement: zm, anchor: a, glitch: g, reticle: ret } = item;
  const { cx, cy, halfBox: b } = ret;
  drawBox(ctx, h, cx - b, cy - b, cx + b, cy + b);
  const gap = ret.double ? ACTIVE_GAP_PX / h : 0;
  if (ret.double) {
    // Active zone: second box a few pixels outside the first
    drawBox(ctx, h, cx - b - gap, cy - b - gap, cx + b + gap, cy + b + gap);
  }
  if (ret.targetBracketHalf !== null) {
    drawTargetBrackets(ctx, h, cx, cy, ret.targetBracketHalf);
  }
  if (ret.zoneLabel !== null) {
    drawText(
      ctx,
      h,
      ret.zoneLabel,
      cx,
      cy,
      ret.zoneLabelSize,
      ret.zoneLabelAlpha,
      "centre",
      true,
    );
  }
  if (!readouts) return;
  const lore = reticleLore(a.zone, ret.double, insight);
  const lx = a.diveTarget ? Math.max(0.015, cx - b - gap) : cx - b - gap;
  const topY = a.diveTarget ? Math.max(0.024, cy - b - gap - 0.006) : cy - b - gap - 0.006;
  const lineStep = T_READ + 0.006;
  const maxBot = lore ? 0.985 - lineStep : 0.985;
  const botY = a.diveTarget ? Math.min(maxBot, cy + b + gap + 0.02) : cy + b + gap + 0.02;
  drawText(
    ctx,
    h,
    `z_${g.label} ${g.conf.toFixed(2)}`,
    lx,
    topY,
    T_LABEL,
    1,
    "left",
    true,
  );
  drawText(
    ctx,
    h,
    `${zm.resolved}  ${zm.coverage.toFixed(2)}  ${zm.flying}`,
    lx,
    botY,
    T_READ,
    1,
    "left",
    true,
  );
  if (lore) {
    drawText(
      ctx,
      h,
      lore,
      lx,
      botY + lineStep,
      T_LABEL,
      1,
      "left",
      true,
    );
  }
}

export function renderOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  frame: SceneFrame,
  telemetry: SwarmTelemetry | null,
  seed: number,
  clear = true,
  tracker: TrackerGeometry | null = null,
  log = false,
  teletype: readonly string[] = [],
): ZoneAnchor[] {
  // The anchors whose reticles get drawn: what the detector is observing this frame
  const observed: ZoneAnchor[] = [];
  if (clear) {
    ctx.clearRect(0, 0, width, height);
  }
  const h = height;
  const aspect = width / height;
  const k = frame.frameIdx;
  // A blind world draws only the zones it sees: not even the next zone's (active) reticle
  const sees = frame.sees;
  const zonesNow = currentZones(frame, telemetry).filter((zm) => !sees || sees.includes(zm.anchor.zone));
  const insight = sees ? Math.min(1, frame.insight) : frame.insight; // no reticle lore when blind

  // The instrument's HUD never drops out with the analysis
  for (const op of frame.texts) {
    if (log && isHud(op)) drawText(ctx, h, op.text, op.x, op.y, op.size, op.alpha, op.anchor, op.halo);
  }
  // The teletype: the instrument's log, stacked up from just above the beat counter
  if (log) {
    const size = TEXT_MEDIUM * TELETYPE_SIZE;
    teletype.forEach((line, i) => {
      const y = HUD_BASELINE_Y - TEXT_SIZE.counter * 0.6 - (teletype.length - 1 - i) * size * TELETYPE_LINE_SPACING - size;
      drawText(ctx, h, line, 0.04, y, size, 1, "left", true);
    });
  }
  if (tracker) drawTracker(ctx, h, tracker);

  if (!overlayLocked(frame)) {
    // Overlay has lost lock (quench, gain ramp, punch-through): the active zone alone stays on screen
    if (!frame.inBoot) {
      for (const item of resolveReticles(
        zonesNow,
        aspect,
        seed,
        k,
        frame.signalGain,
        false,
      )) {
        drawReticle(ctx, h, item, false, insight);
        observed.push(item.anchor);
      }
    }
    return observed;
  }

  if (telemetry) {
    const lockedZones = new Set<number>();
    for (const zm of telemetry.zones) {
      const g = computeGlitch(seed, zm.anchor.zone, k, zm.resolved, zm.flying);
      if (!g.dropped && g.conf >= 0.45 && zm.anchor.alpha >= 0.35) {
        lockedZones.add(zm.anchor.zone);
      }
    }

    // Topology overlay: syzygy chords & directed currents gated by live zone lock
    for (const edge of frame.graphEdges) {
      if (edge.alpha < 0.5) continue;
      let locked = true;
      for (const z of edge.zones) {
        if (!lockedZones.has(z)) {
          locked = false;
          break;
        }
      }
      if (locked) {
        drawGraphEdge(ctx, h, edge);
      }
    }

    for (const item of resolveReticles(
      zonesNow,
      aspect,
      seed,
      k,
      frame.signalGain,
    )) {
      drawReticle(ctx, h, item, true, insight);
      observed.push(item.anchor);
    }

    // Spurious sprout detections
    const k3 = Math.floor(k / 3);
    for (let j = 0; !sees && j < frame.sproutAnchors.length; j++) {
      const sp = frame.sproutAnchors[j];
      if (hnoise(seed, 77, j, k3) < 0.06 && sp.r < 0.2 && sp.alpha >= 0.5) {
        const conf = 0.15 + 0.4 * hnoise(seed, 78, j, k3);
        drawBox(ctx, h, sp.x - sp.r, sp.y - sp.r, sp.x + sp.r, sp.y + sp.r);
        drawText(
          ctx,
          h,
          `copy.Z${sp.zone} ${conf.toFixed(2)}`,
          sp.x - sp.r,
          sp.y - sp.r - 0.006,
          T_LABEL,
          1,
          "left",
          true,
        );
      }
    }
  }

  if (frame.rite) drawRite(ctx, h, frame.rite);

  for (const op of frame.texts as readonly TextOp[]) {
    if (isHud(op)) continue;
    drawText(
      ctx,
      h,
      op.text,
      op.x,
      op.y,
      op.size,
      op.alpha,
      op.anchor,
      op.halo,
    );
  }
  return observed;
}
