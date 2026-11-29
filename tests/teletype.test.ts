import { describe, expect, it } from "vitest";
import { BloomScene } from "../src/core/bloom";
import type { SceneFrame, WormholeFlow } from "../src/core/types";
import { Teletype, frameEvents, teletypeLine } from "../src/overlay/teletype";
import { activeZoneLore } from "../src/overlay/overlayRenderer";
import { aq } from "../src/core/aq";
import { telemetryDropouts } from "../src/core/dropout";
import { LOOP_BEATS, OVERLAY_MIN_GAIN, SEG_BOUNDS, TELETYPE_INTERCEPTS, TELETYPE_INTERCEPT_BEATS, TELETYPE_CHARS_PER_FRAME, TELETYPE_LINES, TELETYPE_PREFIX, TELETYPE_SUBSYSTEM, TELETYPE_TEXT } from "../src/config";

const scene = new BloomScene(0);
const k = 900;
const base: SceneFrame = { ...scene.buildFrame(k / 1440, k, 16 / 9, 2, false), seek: null, next: 0, world: 5, signalGain: 1, wormhole: null, defocus: 0, kalmanReset: null, texts: [] };
const dive: WormholeFlow = { kind: "dive", x: 0, y: 0, prevX: 0, prevY: 0, zoomRatio: 0.9, rotDelta: 0 };
const kinds = (a: SceneFrame, b: SceneFrame) => frameEvents(a, b, 0).map((e) => e.kind);

describe("teletype events: what changed between two frames", () => {
  it("dive, once, as the wormhole starts, with the zone it dives into", () => {
    expect(kinds(base, { ...base, wormhole: dive })).toContain("dive");
    const anchors = base.zoneAnchors.map((a, i) => ({ ...a, diveTarget: i === 3 }));
    const ev = frameEvents(base, { ...base, wormhole: dive, zoneAnchors: anchors }, 0).find((e) => e.kind === "dive");
    expect(ev!.fields.zone).toBe(String(anchors[3].zone));
    expect(ev!.fields.name).toBe(activeZoneLore(anchors[3].zone));
    expect(kinds({ ...base, wormhole: dive }, { ...base, wormhole: dive })).not.toContain("dive");
  });
  it("land, with the zone, on a landing", () => {
    const landed = { ...base, kalmanReset: [0.5, 0.5] as [number, number] };
    const ev = frameEvents(base, landed, 0).find((e) => e.kind === "land");
    expect(ev).toBeDefined();
    const z = landed.zoneAnchors.find((a) => a.active)!.zone;
    expect(ev!.fields.zone).toBe(String(z));
    expect(ev!.fields.name).toBe(activeZoneLore(z));
  });
  it("tracking lost and back as the overlay loses and regains lock", () => {
    const lost = { ...base, signalGain: OVERLAY_MIN_GAIN / 2 };
    expect(kinds(base, lost)).toContain("trackingLost");
    expect(kinds(lost, base)).toContain("tracking");
    expect(kinds(base, base)).toEqual([]);
  });
  it("next, with the zone, when the next hop is selected (a landing or a pick)", () => {
    const ev = frameEvents({ ...base, next: 5 }, { ...base, next: 1 }, 0).find((e) => e.kind === "next");
    expect(ev!.fields.name).toBe(activeZoneLore(1));
    expect(kinds({ ...base, next: 1 }, { ...base, next: 1 })).not.toContain("next");
  });
  it("seek, with the zone, when the planner picks a new destination", () => {
    const ev = frameEvents({ ...base, seek: 2 }, { ...base, seek: 9 }, 0).find((e) => e.kind === "seek");
    expect(ev!.fields.name).toBe(activeZoneLore(9));
    expect(kinds({ ...base, seek: 9 }, { ...base, seek: 9 })).not.toContain("seek");
    expect(kinds({ ...base, seek: 9 }, { ...base, seek: null })).not.toContain("seek");
  });
  it("refocusing as a focus hunt starts", () => {
    expect(kinds(base, { ...base, defocus: 0.2 })).toContain("refocus");
    expect(kinds({ ...base, defocus: 0.1 }, { ...base, defocus: 0.2 })).not.toContain("refocus");
  });
  it("rx lost and back across a telemetry dropout", () => {
    const [d] = telemetryDropouts(0);
    const at = (t: number) => ({ ...base, t });
    expect(kinds(at(d.start - 1e-4), at(d.start + 1e-4))).toContain("rxLost");
    expect(kinds(at(d.end - 1e-4), at(d.end + 1e-4))).toContain("rx");
  });
  it("mesh lost, with its number and pair, as its label goes", () => {
    const mesh = { text: "MESH-30  8::2 nammamad", x: 0, y: 0, size: 0.01, alpha: 1, anchor: "middle", halo: true, role: "mesh" } as SceneFrame["texts"][number];
    const ev = frameEvents({ ...base, texts: [mesh] }, base, 0).find((e) => e.kind === "meshLost");
    expect(ev).toBeDefined();
    expect(ev!.fields.mesh).toBe("mesh_30 8::2");
  });
});

describe("teletype flavour: variants and intercepts", () => {
  const variants = (k: keyof typeof TELETYPE_TEXT): readonly string[] => {
    const t = TELETYPE_TEXT[k] as string | readonly string[];
    return typeof t === "string" ? [t] : t;
  };
  it("picks one of an event's variants, deterministically by its salt", () => {
    for (const kind of Object.keys(TELETYPE_TEXT) as (keyof typeof TELETYPE_TEXT)[]) {
      const prefix: string = TELETYPE_PREFIX[TELETYPE_SUBSYSTEM[kind]];
      const fill = (t: string) => t.replace("{zone}", "9").replace("{name}", "z_09 tn x").replace("{mesh}", "mesh_30 8::2").replace("{aq}", "60").replace("{text}", "tn");
      const allowed = variants(kind).map((v) => (prefix ? `${prefix} ${fill(v)}` : fill(v)));
      for (let salt = 0; salt < 20; salt++) {
        const e = { kind, fields: { zone: "9", name: "z_09 tn x", mesh: "mesh_30 8::2", aq: "60", text: "tn" }, salt };
        expect(allowed).toContain(teletypeLine(e));
        expect(teletypeLine(e)).toBe(teletypeLine({ ...e }));
      }
    }
  });
  it("prints a world's intercept on each TELETYPE_INTERCEPT_BEATS after its landing, from its own lines", () => {
    const at = (beat: number, world: number) => ({ ...base, t: (SEG_BOUNDS[1] * LOOP_BEATS + beat) / LOOP_BEATS, world });
    for (let world = 0; world < 10; world++) {
      const lines = TELETYPE_INTERCEPTS[world] ?? [];
      for (const b of TELETYPE_INTERCEPT_BEATS) {
        const ev = frameEvents(at(b - 0.01, world), at(b + 0.01, world), 0).filter((e) => e.kind === "intercept");
        if (lines.length === 0) expect(ev).toHaveLength(0);
        else {
          expect(ev).toHaveLength(1);
          expect(lines).toContain(ev[0].fields.text);
          expect(ev[0].fields.aq).toBe(String(aq(ev[0].fields.text)));
        }
      }
      expect(frameEvents(at(2.0, world), at(2.02, world), 0).filter((e) => e.kind === "intercept")).toHaveLength(
        TELETYPE_INTERCEPT_BEATS.some((b) => b > 2.0 && b <= 2.02) ? 1 : 0,
      );
    }
  });
});

describe("teletype lines and typing", () => {
  it("types each line out in order, the next waiting for the last, keeping the last TELETYPE_LINES", () => {
    const tt = new Teletype();
    tt.print(["abcdefgh", "ijkl"]);
    const shown = (n: number) => {
      for (let i = 0; i < n; i++) tt.tick();
      return tt.lines();
    };
    const first = shown(1);
    expect(first).toEqual(["abcdefgh".slice(0, TELETYPE_CHARS_PER_FRAME)]);
    const all = shown(100);
    expect(all).toEqual(["abcdefgh", "ijkl"]);
    tt.print(Array.from({ length: TELETYPE_LINES + 3 }, (_, i) => `l${i}`));
    expect(shown(1000)).toHaveLength(TELETYPE_LINES);
  });
});
