import { afterEach, describe, expect, it } from "vitest";
import { TechnoEngine } from "../src/audio/technoEngine";
import type { Hits, Live, Sustained } from "../src/audio/voice";
import { Itinerary } from "../src/core/itinerary";
import { LOOP_SECONDS, SEG_BEATS } from "../src/config";
import { DRONE_HZ } from "../src/audio/pattern";
import { clockOf } from "../src/core/clock";
import { worldOf } from "../src/core/score";
import { bassNote } from "../src/score/groove";
import { fixtureScore } from "./support/fixtureScore";
import { FakeContext, installFakeWindow } from "./support/fakeAudio";

let uninstall: () => void = () => {};
afterEach(() => uninstall());

type Ev =
  | { kind: "build" }
  | { kind: "drive"; zone: number; since: number; jump: boolean; on: boolean; root: number }
  | { kind: "stop" }
  | { kind: "hit"; zone: number; since: number }
  | { kind: "bass"; time: number; gate: number };

/** Worlds 1.. land in these zones (world 0 is the itinerary's origin); only zone 4 wants the probes. */
const ZONES_AFTER = [4, 4, 2, 4, 3];
const WANTS = 4;
/** The wanting zone's root (semitones from DRONE_HZ); every other zone's is 0. */
const ROOT = 5;

/** Run the engine for two loops on a fixture score, steered through ZONES_AFTER, with the probe voices. */
async function run(): Promise<{ log: Ev[]; origin: number }> {
  const log: Ev[] = [];
  const held: Sustained<Live> = {
    grid: "eighth",
    wants: (w) => w.part.voice === "reese",
    build: () => {
      log.push({ kind: "build" });
      return { sources: [{ stop: () => log.push({ kind: "stop" }) } as unknown as AudioScheduledSourceNode] };
    },
    drive: (_n, c) =>
      log.push({ kind: "drive", zone: c.world.zone, since: c.clock.since, jump: c.jump, on: c.on, root: c.root }),
    bass: (_n, time, gate) => log.push({ kind: "bass", time, gate }),
  };
  const hits: Hits<true> = {
    grid: "sixteenth",
    at: (_s, c, w) => (w.part.voice === "reese" && c.since === 2 ? true : null),
    play: (_k, _h, m) => log.push({ kind: "hit", zone: m.world.zone, since: m.clock.since }),
  };
  const fake = new FakeContext();
  const win = installFakeWindow(fake);
  uninstall = win.uninstall;
  const engine = new TechnoEngine(fixtureScore({ [WANTS]: { voice: "reese", root: ROOT } }), { sustained: [held], hits: [hits] });
  const itin = new Itinerary();
  ZONES_AFTER.forEach((z, w) => itin.pick(w, z));
  engine.setItinerary(itin);
  engine.setMuted(false);
  expect(await engine.start(0)).toBe(true);
  for (let t = 0; t < 2 * LOOP_SECONDS; t += 0.02) {
    fake.currentTime = t;
    win.tick();
    engine.updateSync(t % LOOP_SECONDS, false, 1, 0.3, null, Math.floor(t / LOOP_SECONDS));
  }
  engine.dispose();
  return { log, origin: itin.from(0) };
}

describe("voices: the engine summons, drives and dismisses them by the worlds that want them", () => {
  it("builds a held voice on entering a world that wants it, holds it across consecutive such worlds, and dismisses it on the landing that leaves", async () => {
    const { log, origin } = await run();
    expect(origin).not.toBe(WANTS);
    // One build per run of wanting worlds (4 4 | 4), each followed, at the next landing out, by one dismissal
    const lifecycle = log.filter((e) => e.kind === "build" || e.kind === "stop" || (e.kind === "drive" && !e.on));
    expect(lifecycle.map((e) => e.kind)).toEqual(["build", "drive", "stop", "build", "drive", "stop"]);
    for (const e of lifecycle) if (e.kind === "drive") expect([e.jump, e.since]).toEqual([true, 0]);
    // Every other drive is in a wanting world, and the first after each build jumps
    const drives = log.filter((e) => e.kind === "drive");
    for (const d of drives) if (d.on) expect(d.zone).toBe(WANTS);
    log.forEach((e, i) => {
      if (e.kind === "build") expect(log[i + 1]).toMatchObject({ kind: "drive", jump: true, on: true });
    });
    // Driven every eighth of the three wanting worlds
    expect(drives.filter((d) => d.on).length).toBe(3 * SEG_BEATS[0] * 2);
  });

  it("plays a one-shot voice only where its world calls for it, once per call", async () => {
    const { log } = await run();
    const hits = log.filter((e) => e.kind === "hit");
    expect(hits).toEqual(Array.from({ length: 3 }, () => ({ kind: "hit", zone: WANTS, since: 2 })));
  });

  it("lets a held voice hear every bass note of its worlds, and only while it is held", async () => {
    const { log } = await run();
    // Bass notes in one wanting world (the bass pattern is the same in every plain world)
    const seg = SEG_BEATS[0];
    const w = worldOf(fixtureScore(), WANTS);
    let perWorld = 0;
    for (let q = 0; q < seg * 4; q++) if (bassNote(q, clockOf(q / 4, seg - q / 4), w)) perWorld++;
    expect(perWorld).toBeGreaterThan(0);
    let held = false;
    let heard = 0;
    for (const e of log) {
      if (e.kind === "build") held = true;
      if (e.kind === "stop") held = false;
      if (e.kind === "bass") {
        expect(held).toBe(true);
        expect(e.gate).toBeGreaterThan(0);
        heard++;
      }
    }
    expect(heard).toBe(3 * perWorld);
  });

  it("hears its world's root: the part's root in the drone register", async () => {
    const { log } = await run();
    const drives = log.filter((e) => e.kind === "drive");
    expect(drives.some((d) => d.zone !== WANTS)).toBe(true); // the dismissals sit in other worlds
    for (const d of drives) expect(d.root).toBeCloseTo(DRONE_HZ * 2 ** ((d.zone === WANTS ? ROOT : 0) / 12), 9);
  });
});
