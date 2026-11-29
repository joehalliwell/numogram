/**
 * The instrument's log. Events are read off consecutive scene frames (what changed), filled into their
 * LOG_TEXT templates and printed whole; the last LOG_LINES stay on screen. Instrument HUD: it never drops out with the analysis.
 */

import { telemetryLost } from "../core/dropout";
import type { SceneFrame } from "../core/types";
import {
  LOOP_BEATS,
  SEG_BOUNDS,
  LOG_INTERCEPTS,
  LOG_INTERCEPT_BEATS,
  LOG_LINES,
  LOG_PREFIX,
  LOG_SUBSYSTEM,
  LOG_TEXT,
} from "../config";
import { frac, hnoise } from "../core/anim";
import { aq } from "../core/aq";
import { overlayLocked } from "./glitch";
import { activeZoneLore } from "./overlayRenderer";

export type LogKind = keyof typeof LOG_TEXT;
export interface LogEvent {
  readonly kind: LogKind;
  readonly fields: Readonly<Record<string, string>>;
  /** Picks among the line's variants (deterministic: the loop beat it happened on). */
  readonly salt?: number;
}

/** "MESH-30  8::2 name" -> "mesh_30 8::2" (the crossing's number and pair). */
function meshKey(text: string): string {
  const [num, pair] = text.trim().split(/\s+/);
  return `${num.toLowerCase().replace("-", "_")} ${pair}`;
}

/** A zone's fields: its number ({zone}) and its lore name ({name}, as on the active reticle). */
const zoneFields = (zone: number | undefined): Record<string, string> =>
  zone === undefined ? { zone: "?", name: "?" } : { zone: String(zone), name: activeZoneLore(zone) };

const meshes = (f: SceneFrame) => new Set(f.texts.filter((op) => op.role === "mesh").map((op) => meshKey(op.text)));

/** The events between `prev` and `f` (none for the first frame). */
export function frameEvents(prev: SceneFrame | null, f: SceneFrame, seed: number): LogEvent[] {
  if (!prev) return [];
  const out: LogEvent[] = [];
  const salt = Math.floor(frac(f.t) * LOOP_BEATS);
  const ev = (kind: LogKind, fields: Record<string, string> = {}) => out.push({ kind, fields, salt });
  if (f.wormhole?.kind === "dive" && prev.wormhole?.kind !== "dive") {
    const target = f.zoneAnchors.find((a) => a.diveTarget) ?? f.zoneAnchors.find((a) => a.active);
    ev("dive", zoneFields(target?.zone));
  }
  if (f.kalmanReset) ev("land", zoneFields(f.zoneAnchors.find((a) => a.active)?.zone));
  const was = overlayLocked(prev);
  const is = overlayLocked(f);
  if (was && !is) ev("trackingLost");
  if (!was && is) ev("tracking");
  if (f.seek !== null && f.seek !== prev.seek) ev("seek", zoneFields(f.seek));
  if (f.next !== prev.next) ev("next", zoneFields(f.next));
  if (f.defocus > 0 && prev.defocus <= 0) ev("refocus");
  const lostBefore = telemetryLost(prev.t, seed);
  const lostNow = telemetryLost(f.t, seed);
  if (!lostBefore && lostNow) ev("rxLost");
  if (lostBefore && !lostNow) ev("rx");
  // Intercepts: what the instrument picks up in this world, on the listed beats after its landing
  const lines = LOG_INTERCEPTS[f.world] ?? [];
  if (lines.length > 0) {
    const since = (t: number) => beatsSinceLanding(t);
    const a = since(prev.t);
    const b = since(f.t);
    for (const beat of LOG_INTERCEPT_BEATS) {
      if (b >= beat && (a < beat || a > b)) {
        const text = lines[Math.floor(hnoise(seed, 0x1c7, f.world, salt, beat) * lines.length)];
        ev("intercept", { text, aq: String(aq(text)) });
      }
    }
  }
  const now = meshes(f);
  for (const m of meshes(prev)) if (!now.has(m)) ev("meshLost", { mesh: m });
  return out;
}

/** One of the line's variants (LOG_TEXT may list several), picked by the event's salt. */
function variant(kind: LogKind, salt = 0): string {
  const t: string | readonly string[] = LOG_TEXT[kind];
  if (typeof t === "string") return t;
  return t[Math.floor(hnoise(0x7e1e, salt, t.length) * t.length)];
}

/** Beats since the landing of the world playing at loop phase `t`. */
function beatsSinceLanding(t: number): number {
  const u = frac(t);
  let s = 0;
  while (s < SEG_BOUNDS.length - 2 && u >= SEG_BOUNDS[s + 1]) s++;
  return (u - SEG_BOUNDS[s]) * LOOP_BEATS;
}

/** The event's line: its subsystem's prefix, then its LOG_TEXT template (a variant) with the fields filled in. */
export function logLine(e: LogEvent): string {
  const text = Object.entries(e.fields).reduce<string>((s, [k, v]) => s.replaceAll(`{${k}}`, v), variant(e.kind, e.salt));
  const prefix: string = LOG_PREFIX[LOG_SUBSYSTEM[e.kind]];
  return prefix ? `${prefix} ${text}` : text;
}

/** The log's paper: lines appear whole as they are printed; the last LOG_LINES stay. */
export class InstrumentLog {
  private readonly done: string[] = [];

  print(lines: readonly string[]): void {
    this.done.push(...lines);
    if (this.done.length > LOG_LINES) this.done.splice(0, this.done.length - LOG_LINES);
  }

  /** Read the events between two frames and print their lines. */
  step(prev: SceneFrame | null, f: SceneFrame, seed: number): void {
    this.print(frameEvents(prev, f, seed).map(logLine));
  }

  /** What is on the paper (last LOG_LINES). */
  lines(): string[] {
    return [...this.done];
  }

  clear(): void {
    this.done.length = 0;
  }
}
