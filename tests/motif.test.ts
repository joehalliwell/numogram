import { afterEach, describe, expect, it } from "vitest";
import { BEAT_SECONDS, TechnoEngine } from "../src/audio/technoEngine";
import { STAB_SEMITONES } from "../src/config";
import { fixtureScore } from "./support/fixtureScore";
import { FakeContext, installFakeWindow, record } from "./support/fakeAudio";

let uninstall: () => void = () => {};
afterEach(() => uninstall());

const MOTIF = [
  { semis: 7, at: 0, vel: 1 },
  { semis: -2, at: 0.5, vel: 0.6 },
  { semis: 12, at: 1.25, vel: 0.9 },
];

describe("motif: announcing a zone plays its part's motif in the lab", () => {
  it("plays each note of the zone's motif at its pitch and onset, and nothing for a repeat", async () => {
    const fake = new FakeContext();
    const win = installFakeWindow(fake);
    uninstall = win.uninstall;
    const engine = new TechnoEngine(fixtureScore({ 3: { motif: MOTIF } }));
    engine.setMuted(false);
    expect(await engine.start(0)).toBe(true);
    const before = fake.oscs.length;
    const rec = record();
    engine.announce(3);
    const starts = rec.stop().filter((e) => e.line === "osc start").map((e) => e.at);
    const notes = fake.oscs.slice(before);
    expect(notes.map((o) => o.frequency.value)).toEqual(
      MOTIF.map((n) => expect.closeTo(440 * 2 ** ((STAB_SEMITONES + n.semis) / 12), 9)),
    );
    expect(starts.map((t) => (t - starts[0]) / BEAT_SECONDS)).toEqual(MOTIF.map((n) => expect.closeTo(n.at, 9)));
    engine.announce(3);
    expect(fake.oscs.length).toBe(before + MOTIF.length);
    engine.dispose();
  });
});
