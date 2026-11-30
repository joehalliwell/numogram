import { afterEach, describe, expect, it } from "vitest";
import { SCORE } from "../src/score";
import { TechnoEngine } from "../src/audio/technoEngine";
import { Itinerary } from "../src/core/itinerary";
import { LOOP_SECONDS, SCORE_SWARM_CUTOFF_HZ } from "../src/config";
import { FakeContext, installFakeWindow } from "./support/fakeAudio";

let tick: () => void = () => {};
let uninstall: () => void = () => {};
afterEach(() => uninstall());

describe("audio engine against a strict Web Audio stand-in", () => {
  it("builds its graph and schedules a whole loop in every zone without an illegal call", async () => {
    const fake = new FakeContext();
    ({ tick, uninstall } = installFakeWindow(fake));
    const engine = new TechnoEngine(SCORE);
    for (let zone = 0; zone < 10; zone++) {
      const it0 = new Itinerary();
      engine.setItinerary(it0);
      engine.setMuted(false);
      expect(await engine.start(0)).toBe(true);
            // Steer every world into `zone`, then run a whole loop of scheduler ticks and frame syncs
      for (let w = 0; w < 6; w++) it0.pick(w, zone, 10);
      for (let t = 0; t < LOOP_SECONDS; t += 0.02) {
        fake.currentTime = t;
        tick();
        engine.updateSync(t % LOOP_SECONDS, false, 1, 0.3, zone, 0);
        engine.updateServos({ angle: Math.sin(t), target: 0, servo: 0.8 }, { x: 0.01, y: -0.02, tracking: true });
        if (Math.abs(t % 3) < 0.02) engine.announce((zone + Math.floor(t)) % 10);
      }
      engine.dispose();
    }
  });

  it("builds, plays and dismisses every zone voice as the itinerary hops through all ten zones", async () => {
    const fake = new FakeContext();
    ({ tick, uninstall } = installFakeWindow(fake));
    const engine = new TechnoEngine(SCORE);
    const itin = new Itinerary();
    for (let w = 0; w < 12; w++) itin.pick(w, (w * 3 + 1) % 10, 10);
    engine.setItinerary(itin);
    engine.setMuted(false);
    expect(await engine.start(0)).toBe(true);
    for (let t = 0; t < 4 * LOOP_SECONDS; t += 0.02) {
      fake.currentTime = t;
      tick();
      engine.updateSync(t % LOOP_SECONDS, false, 1, 0.3, null, Math.floor(t / LOOP_SECONDS));
    }
    engine.dispose();
  });

  it("pulls up the music (score) bus gain & LPF with swarm gain without ducking masterFilter", async () => {
    const fake = new FakeContext();
    ({ tick, uninstall } = installFakeWindow(fake));
    const engine = new TechnoEngine(SCORE);
    engine.setMuted(false);
    expect(await engine.start(0, 0)).toBe(true);

    // Master filter is the first filter created; score swarm filter -> score swarm gain -> masterFilter
    const masterFilter = fake.filters[0];
    const scoreSwarmGain = fake.gains.find(
      (gn) => gn.outs.includes(masterFilter) && gn.gain.value === 0,
    );
    const scoreSwarmFilter = fake.filters.find((fl) => fl.outs.includes(scoreSwarmGain));
    expect(scoreSwarmGain).toBeDefined();
    expect(scoreSwarmFilter).toBeDefined();
    expect(scoreSwarmFilter!.frequency.value).toBeCloseTo(SCORE_SWARM_CUTOFF_HZ[0], 6);

    // At signalGain = 0 (boot start / shock quench): score bus is closed, masterFilter stays open
    fake.currentTime = 0.05;
    engine.updateSync(0.05, false, 0, 0, null, 0, true);
    expect(scoreSwarmGain!.gain.lastTarget).toBeCloseTo(0, 6);
    expect(scoreSwarmFilter!.frequency.lastTarget).toBeCloseTo(SCORE_SWARM_CUTOFF_HZ[0], 6);
    expect(masterFilter.frequency.lastTarget!).toBeGreaterThan(10000);

    // Boot rail flash (signalGain = 3.0 while inBoot): score bus stays shut
    fake.currentTime = 0.08;
    engine.updateSync(0.08, false, 3.0, 0, null, 0, true);
    expect(scoreSwarmGain!.gain.lastTarget).toBeCloseTo(0, 6);
    expect(scoreSwarmFilter!.frequency.lastTarget).toBeCloseTo(SCORE_SWARM_CUTOFF_HZ[0], 6);

    // Halfway through Bar 1: both gain and cutoff rise
    fake.currentTime = 0.8;
    engine.updateSync(0.8, false, 0.5, 0, null, 0, true);
    expect(scoreSwarmGain!.gain.lastTarget!).toBeGreaterThan(0.1);
    expect(scoreSwarmGain!.gain.lastTarget!).toBeLessThan(0.9);
    expect(scoreSwarmFilter!.frequency.lastTarget!).toBeGreaterThan(SCORE_SWARM_CUTOFF_HZ[0] * 3);
    expect(scoreSwarmFilter!.frequency.lastTarget!).toBeLessThan(SCORE_SWARM_CUTOFF_HZ[1] / 3);

    // Full lock: music bus reaches full gain and top cutoff
    fake.currentTime = 1.7;
    engine.updateSync(1.7, false, 1.0, 0, null, 0, false);
    expect(scoreSwarmGain!.gain.lastTarget).toBeCloseTo(1, 6);
    expect(scoreSwarmFilter!.frequency.lastTarget).toBeCloseTo(SCORE_SWARM_CUTOFF_HZ[1], 6);

    engine.dispose();
  });
});
