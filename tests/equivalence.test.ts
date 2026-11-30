/**
 * TEMPORARY refactor safety net (the score/mechanism split): pins "new == old", never what either
 * contains. It records the audio engine's every Web Audio call and every SceneFrame over whole loops
 * and compares their fingerprints with the files in `tests/equivalence/`, generated from the code
 * before the refactor (`just equiv-baseline`). Delete it, with its baseline, when the refactor lands.
 */
import { describe, expect, it } from "vitest";
import { TechnoEngine } from "../src/audio/technoEngine";
import { BloomScene } from "../src/core/bloom";
import { Itinerary } from "../src/core/itinerary";
import { BPM, LOOP_FRAMES, LOOP_SECONDS } from "../src/config";
import { FakeContext, installFakeWindow, record } from "./support/fakeAudio";
import { SCORE } from "../src/score";

type Digest = Record<string, string>;
const round = (_k: string, v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Number(v.toPrecision(6)) : v);

/** 64-bit FNV-1a (two 32-bit lanes) of a string, as hex. */
function sha(s: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995) ^ (a >>> 13);
  }
  return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0");
}

/** Compare a scenario's digest with its baseline file (written by `just equiv-baseline`); a diff names the keys. */
async function check(name: string, d: Digest): Promise<void> {
  const fields = Object.keys(d).filter((k) => k.startsWith("field:")).sort();
  const rest = Object.keys(d).filter((k) => !k.startsWith("field:"));
  const text = [...fields, ...rest].map((k) => `${k} ${d[k]}`).join("\n") + "\n";
  await expect(text).toMatchFileSnapshot(`./equivalence/${name}.txt`);
}

// ── Audio: every call, bucketed by the beat it lands on; order within a beat ignored ────────────
const BEAT = 60 / BPM;
function audioDigest(events: { at: number; line: string }[]): Digest {
  const buckets = new Map<string, string[]>();
  for (const e of events) {
    const k = e.at <= 0 ? "init" : `b${Math.floor(e.at / BEAT + 1e-6)}`;
    (buckets.get(k) ?? buckets.set(k, []).get(k)!).push(`${e.at.toPrecision(7)} ${e.line}`);
  }
  const d: Digest = {};
  for (const [k, lines] of buckets) d[k] = sha(lines.sort().join("\n"));
  return d;
}

async function runEngine(
  itin: Itinerary | null,
  loops: number,
  active: (t: number) => number | null,
): Promise<Digest> {
  const fake = new FakeContext();
  const win = installFakeWindow(fake);
  const rec = record();
  try {
    const engine = new TechnoEngine(SCORE);
    if (itin) engine.setItinerary(itin);
    engine.setMuted(false);
    expect(await engine.start(0)).toBe(true);
    for (let k = 0; k * 0.02 < loops * LOOP_SECONDS; k++) {
      const t = k * 0.02;
      fake.currentTime = t;
      win.tick();
      const loop = Math.floor(t / LOOP_SECONDS);
      const g = Math.min(1, t / 3);
      engine.updateSync(t % LOOP_SECONDS, false, g, 0.3 + 0.2 * Math.sin(t), active(t), loop, t < 3);
      engine.updateServos({ angle: 0.4 * Math.sin(t), target: 0, servo: 0.8 }, { x: 0.05 * Math.cos(t), y: -0.02, tracking: t > 2 });
      if (k % 400 === 200) engine.announce((k / 200) % 10);
    }
    engine.dispose();
  } finally {
    win.uninstall();
  }
  return audioDigest(rec.stop());
}

// ── Video: every SceneFrame field, per frame and per field across the loop ───────────────────────
function frameDigest(frames: object[]): Digest {
  const d: Digest = {};
  const fields = new Map<string, string[]>();
  frames.forEach((f, i) => {
    const parts: string[] = [];
    for (const [k, v] of Object.entries(f)) {
      const s = JSON.stringify(v, round) ?? "undefined";
      parts.push(`${k}:${s}`);
      (fields.get(k) ?? fields.set(k, []).get(k)!).push(s);
    }
    d[`f${i}`] = sha(parts.join("\n"));
  });
  for (const [k, vs] of fields) d[`field:${k}`] = sha(vs.join("\n"));
  return d;
}

function steered(): Itinerary {
  const it = new Itinerary();
  for (let w = 0; w < 12; w++) it.pick(w, (w * 3 + 1) % 10, 10);
  return it;
}

/** A steered route through the zones `steered` misses in two loops (2, 8, 9), in both orders. */
function steeredRest(): Itinerary {
  const it = new Itinerary();
  [2, 8, 9, 2, 9, 8, 2].forEach((z, w) => it.pick(w, z, 10));
  return it;
}

describe("refactor equivalence (temporary: new == old)", { timeout: 60_000 }, () => {
  it("audio: the lore's route, two loops", async () => {
    await check("audio-lore", await runEngine(null, 2, (t) => Math.floor(t / 5) % 10));
  });

  it("audio: a steered route (1, 4, 7, 0, 3, 6), two loops", async () => {
    await check("audio-steered", await runEngine(steered(), 2, () => null));
  });

  it("audio: a steered route through the rest (2, 8, 9), two loops", async () => {
    await check("audio-steered-rest", await runEngine(steeredRest(), 2, () => null));
  });

  it("video: the lore's route, settled loop", async () => {
    const scene = new BloomScene(SCORE, 0, true, true);
    const frames: object[] = [];
    for (let k = 0; k < LOOP_FRAMES; k++) {
      const relock = k === 400 ? 0.1 : undefined;
      frames.push(scene.buildFrame(k / LOOP_FRAMES, k, 16 / 9, 2, false, relock, relock ? 1 : 0));
    }
    await check("video-lore", frameDigest(frames));
  });

  it("video: cold boot, first loop", async () => {
    const scene = new BloomScene(SCORE, 3, false, false);
    const frames: object[] = [];
    for (let k = 0; k < LOOP_FRAMES; k += 2) frames.push(scene.buildFrame(k / LOOP_FRAMES, k, 16 / 9, 0, true));
    await check("video-boot", frameDigest(frames));
  });

  it("video: a steered route, two loops", async () => {
    const scene = new BloomScene(SCORE, 0, true, true);
    scene.setItinerary(steered());
    const frames: object[] = [];
    for (let k = 0; k < 2 * LOOP_FRAMES; k += 3) {
      frames.push(scene.buildFrame((k % LOOP_FRAMES) / LOOP_FRAMES, k, 16 / 9, Math.floor(k / LOOP_FRAMES), false));
    }
    await check("video-steered", frameDigest(frames));
  });
});

