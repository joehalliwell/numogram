/**
 * Teletype: the instrument's log. Events are read off consecutive scene frames (what changed), filled
 * into their TELETYPE_TEXT templates, and typed out a character at a time, each line waiting for the
 * last; the last TELETYPE_LINES stay on screen. Instrument HUD: it never drops out with the analysis.
 */

import { telemetryLost } from "../core/dropout";
import type { SceneFrame } from "../core/types";
import {
  LOOP_BEATS,
  SEG_BOUNDS,
  TELETYPE_CHARS_PER_FRAME,
  TELETYPE_INTERCEPTS,
  TELETYPE_INTERCEPT_BEATS,
  TELETYPE_LINES,
  TELETYPE_PREFIX,
  TELETYPE_SUBSYSTEM,
  TELETYPE_TEXT,
} from "../config";
import { frac, hnoise } from "../core/anim";
import { aq } from "../core/aq";
import { overlayLocked } from "./glitch";
import { activeZoneLore } from "./overlayRenderer";

export type TeletypeKind = keyof typeof TELETYPE_TEXT;
export interface TeletypeEvent {
  readonly kind: TeletypeKind;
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
export function frameEvents(prev: SceneFrame | null, f: SceneFrame, seed: number): TeletypeEvent[] {
  if (!prev) return [];
  const out: TeletypeEvent[] = [];
  const salt = Math.floor(frac(f.t) * LOOP_BEATS);
  const ev = (kind: TeletypeKind, fields: Record<string, string> = {}) => out.push({ kind, fields, salt });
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
  const lines = TELETYPE_INTERCEPTS[f.world] ?? [];
  if (lines.length > 0) {
    const since = (t: number) => beatsSinceLanding(t);
    const a = since(prev.t);
    const b = since(f.t);
    for (const beat of TELETYPE_INTERCEPT_BEATS) {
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

/** One of the line's variants (TELETYPE_TEXT may list several), picked by the event's salt. */
function variant(kind: TeletypeKind, salt = 0): string {
  const t: string | readonly string[] = TELETYPE_TEXT[kind];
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

/** The event's line: its subsystem's prefix, then its TELETYPE_TEXT template (a variant) with the fields filled in. */
export function teletypeLine(e: TeletypeEvent): string {
  const text = Object.entries(e.fields).reduce<string>((s, [k, v]) => s.replaceAll(`{${k}}`, v), variant(e.kind, e.salt));
  const prefix: string = TELETYPE_PREFIX[TELETYPE_SUBSYSTEM[e.kind]];
  return prefix ? `${prefix} ${text}` : text;
}

/** The typing head: queued lines type out in order, one character step per tick. */
export class Teletype {
  private readonly done: string[] = [];
  private readonly queue: string[] = [];
  private typed = 0;

  print(lines: readonly string[]): void {
    this.queue.push(...lines);
  }

  /** Read the events between two frames and queue their lines. */
  step(prev: SceneFrame | null, f: SceneFrame, seed: number): void {
    this.print(frameEvents(prev, f, seed).map(teletypeLine));
  }

  /** Advance the typing head by one frame. */
  tick(): void {
    let budget = TELETYPE_CHARS_PER_FRAME;
    while (budget > 0 && this.queue.length > 0) {
      const line = this.queue[0];
      const take = Math.min(budget, line.length - this.typed);
      this.typed += take;
      budget -= take;
      if (this.typed >= line.length) {
        this.done.push(line);
        this.queue.shift();
        this.typed = 0;
        if (this.done.length > TELETYPE_LINES) this.done.shift();
        break; // a new line starts on the next frame
      }
    }
  }

  /** What is on the paper: the finished lines and the one being typed (last TELETYPE_LINES). */
  lines(): string[] {
    const all = this.typed > 0 ? [...this.done, this.queue[0].slice(0, this.typed)] : [...this.done];
    return all.slice(-TELETYPE_LINES);
  }

  clear(): void {
    this.done.length = 0;
    this.queue.length = 0;
    this.typed = 0;
  }
}
