import { describe, expect, it } from "vitest";
import { SCORE } from "../src/score";
import { BloomScene } from "../src/core/bloom";
import { TelemetryLink, telemetryDropouts, telemetryLost } from "../src/core/dropout";
import type { Vec2 } from "../src/core/types";
import {
  DIVE_BEATS,
  LOOP_BEATS,
  SEG_BEATS,
  SEG_BOUNDS,
  TELEMETRY_DROPOUTS,
  TELEMETRY_DROPOUT_BEATS,
} from "../src/config";

const segOf = (t: number) => SEG_BOUNDS.findIndex((b, i) => t >= b && t < SEG_BOUNDS[i + 1]);

describe("telemetry dropout schedule", () => {
  for (const seed of [0, 1, 7, 42]) {
    it(`seed ${seed}: the configured number of stalls, one per segment, clear of landing and dive`, () => {
      const ds = telemetryDropouts(seed);
      expect(ds).toHaveLength(TELEMETRY_DROPOUTS);
      expect(new Set(ds.map((d) => segOf(d.start))).size).toBe(ds.length);
      for (const d of ds) {
        expect(d.end - d.start).toBeCloseTo(TELEMETRY_DROPOUT_BEATS / LOOP_BEATS, 12);
        const s = segOf(d.start);
        const beat = (d.start - SEG_BOUNDS[s]) * LOOP_BEATS;
        const endBeat = (d.end - SEG_BOUNDS[s]) * LOOP_BEATS;
        // After Bar 1's landing settle, finished before Bar 8's collapse and the dive: never straddles
        // a tracker re-seed or the loop seam
        expect(beat).toBeGreaterThanOrEqual(4);
        expect(endBeat).toBeLessThanOrEqual(SEG_BEATS[s] - 4 - DIVE_BEATS + 1e-9);
      }
    });
  }

  it("is deterministic and periodic", () => {
    expect(telemetryDropouts(3)).toEqual(telemetryDropouts(3));
    const [d] = telemetryDropouts(3);
    const mid = 0.5 * (d.start + d.end);
    expect(telemetryLost(mid, 3)).toBe(true);
    expect(telemetryLost(mid + 1, 3)).toBe(true);
    expect(telemetryLost(mid - 2, 3)).toBe(true);
    expect(telemetryLost(0, 3)).toBe(false);
    expect(telemetryLost(d.start - 1e-6, 3)).toBe(false);
  });
});

describe("TelemetryLink", () => {
  const pkt = (seq: number) => ({ seq });

  it("passes fresh packets through while the link is up", () => {
    const link = new TelemetryLink<{ seq: number }>();
    expect(link.receive(pkt(1), false)).toEqual({ packet: pkt(1), fresh: true });
    expect(link.receive(pkt(1), false)).toEqual({ packet: pkt(1), fresh: false });
    expect(link.receive(pkt(2), false)).toEqual({ packet: pkt(2), fresh: true });
  });

  it("holds the last good packet through a stall and reports nothing fresh", () => {
    const link = new TelemetryLink<{ seq: number }>();
    link.receive(pkt(1), false);
    expect(link.receive(pkt(2), true)).toEqual({ packet: pkt(1), fresh: false });
    expect(link.receive(pkt(3), true)).toEqual({ packet: pkt(1), fresh: false });
    // Link back: the first packet after the stall is fresh and lands at once
    expect(link.receive(pkt(4), false)).toEqual({ packet: pkt(4), fresh: true });
  });

  it("a packet that arrived during the stall is fresh once the link returns", () => {
    const link = new TelemetryLink<{ seq: number }>();
    link.receive(pkt(1), false);
    link.receive(pkt(2), true);
    expect(link.receive(pkt(2), false)).toEqual({ packet: pkt(2), fresh: true });
  });
});

describe("offline camera track through a stall", () => {
  it("coasts on prediction alone: a straight, decelerating line, no measurement steering", () => {
    const seed = 0;
    const scene = new BloomScene(SCORE, seed);
    const track = scene["kalmanTrack"] as Vec2[];
    const N = track.length;
    const lost = (i: number) => telemetryLost(i / N, seed);
    let checked = 0;
    for (let i = 1; i + 1 < N; i++) {
      if (!lost(i) || !lost(i + 1)) continue;
      const a: Vec2 = [track[i][0] - track[i - 1][0], track[i][1] - track[i - 1][1]];
      const b: Vec2 = [track[i + 1][0] - track[i][0], track[i + 1][1] - track[i][1]];
      const la = Math.hypot(a[0], a[1]);
      const lb = Math.hypot(b[0], b[1]);
      if (la < 1e-9) continue;
      expect(Math.abs(a[0] * b[1] - a[1] * b[0]) / (la * la)).toBeLessThan(1e-9); // collinear
      expect(lb).toBeLessThan(la); // damped
      expect(a[0] * b[0] + a[1] * b[1]).toBeGreaterThan(0); // same direction
      checked++;
    }
    expect(checked).toBeGreaterThan(0);
  });
});
