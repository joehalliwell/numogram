import { afterEach, describe, expect, it } from "vitest";
import { SCORE } from "../src/score";
import { TechnoEngine } from "../src/audio/technoEngine";
import { Itinerary } from "../src/core/itinerary";
import { BPM, KERCHUNK_DRAG_EIGHTHS, LOOP_SECONDS, TECHNO_SWARM_CUTOFF_HZ, SEG_BEATS, SMASH_DIP_EIGHTHS, SMASH_SWELL_EIGHTHS } from "../src/config";
import type { Score } from "../src/core/score";
import { everythingScore, fixtureScore } from "./support/fixtureScore";
import { FakeContext, installFakeWindow } from "./support/fakeAudio";

let tick: () => void = () => {};
let uninstall: () => void = () => {};
afterEach(() => uninstall());

describe("audio engine against a strict Web Audio stand-in", () => {
  it("builds its graph and schedules a whole loop in every zone without an illegal call", async () => {
    const fake = new FakeContext();
    ({ tick, uninstall } = installFakeWindow(fake));
    const engine = new TechnoEngine(everythingScore());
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
    const engine = new TechnoEngine(everythingScore());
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

  it("pulls up the techno bus gain & LPF with swarm gain without ducking masterFilter", async () => {
    const fake = new FakeContext();
    ({ tick, uninstall } = installFakeWindow(fake));
    const engine = new TechnoEngine(SCORE);
    engine.setMuted(false);
    expect(await engine.start(0, 0)).toBe(true);

    // Master filter is the first filter created; techno swarm filter -> techno swarm gain -> masterFilter
    const masterFilter = fake.filters[0];
    const technoSwarmGain = fake.gains.find(
      (gn) => gn.outs.includes(masterFilter) && gn.gain.value === 0,
    );
    const technoSwarmFilter = fake.filters.find((fl) => fl.outs.includes(technoSwarmGain));
    expect(technoSwarmGain).toBeDefined();
    expect(technoSwarmFilter).toBeDefined();
    expect(technoSwarmFilter!.frequency.value).toBeCloseTo(TECHNO_SWARM_CUTOFF_HZ[0], 6);

    // At signalGain = 0 (boot start / shock quench): techno bus is closed, masterFilter stays open
    fake.currentTime = 0.05;
    engine.updateSync(0.05, false, 0, 0, null, 0, true);
    expect(technoSwarmGain!.gain.lastTarget).toBeCloseTo(0, 6);
    expect(technoSwarmFilter!.frequency.lastTarget).toBeCloseTo(TECHNO_SWARM_CUTOFF_HZ[0], 6);
    expect(masterFilter.frequency.lastTarget!).toBeGreaterThan(10000);

    // Boot rail flash (signalGain = 3.0 while inBoot): techno bus stays shut
    fake.currentTime = 0.08;
    engine.updateSync(0.08, false, 3.0, 0, null, 0, true);
    expect(technoSwarmGain!.gain.lastTarget).toBeCloseTo(0, 6);
    expect(technoSwarmFilter!.frequency.lastTarget).toBeCloseTo(TECHNO_SWARM_CUTOFF_HZ[0], 6);

    // Halfway through Bar 1: both gain and cutoff rise
    fake.currentTime = 0.8;
    engine.updateSync(0.8, false, 0.5, 0, null, 0, true);
    expect(technoSwarmGain!.gain.lastTarget!).toBeGreaterThan(0.1);
    expect(technoSwarmGain!.gain.lastTarget!).toBeLessThan(0.9);
    expect(technoSwarmFilter!.frequency.lastTarget!).toBeGreaterThan(TECHNO_SWARM_CUTOFF_HZ[0] * 3);
    expect(technoSwarmFilter!.frequency.lastTarget!).toBeLessThan(TECHNO_SWARM_CUTOFF_HZ[1] / 3);

    // Full lock: techno bus reaches full gain and top cutoff
    fake.currentTime = 1.7;
    engine.updateSync(1.7, false, 1.0, 0, null, 0, false);
    expect(technoSwarmGain!.gain.lastTarget).toBeCloseTo(1, 6);
    expect(technoSwarmFilter!.frequency.lastTarget).toBeCloseTo(TECHNO_SWARM_CUTOFF_HZ[1], 6);

    engine.dispose();
  });

  // ── Transitions, on a made-up score: world 1 steered into zone 4; it leaves unsteered at world 2's landing
  const landingBeat = (seg: number) => SEG_BEATS.slice(0, seg).reduce((a, b) => a + b, 0);
  const EIGHTH = 30 / BPM;

  /** Run one loop with world 1 steered into zone 4 of `score`, spying on one engine trigger. */
  async function runVia4<A extends unknown[]>(score: Score, trigger: string, spy: (stepIdx: number, ...args: A) => void) {
    const fake = new FakeContext();
    ({ tick, uninstall } = installFakeWindow(fake));
    const engine = new TechnoEngine(score);
    const itin = new Itinerary();
    itin.pick(0, 4, 10);
    engine.setItinerary(itin);
    engine.setMuted(false);
    const eng = engine as unknown as Record<string, (...a: A) => void> & { stepIdx: number };
    const orig = eng[trigger].bind(engine);
    eng[trigger] = (...a: A) => {
      spy(eng.stepIdx, ...a);
      orig(...a);
    };
    expect(await engine.start(0)).toBe(true);
    for (let t = 0; t < LOOP_SECONDS; t += 0.02) {
      fake.currentTime = t;
      tick();
      engine.updateSync(t % LOOP_SECONDS, false, 1, 0.3, null, 0);
    }
    engine.dispose();
  }

  it("a straight exit is silent machinery: no landing ker-chunk drags through its death", async () => {
    const landings: number[] = [];
    await runVia4(fixtureScore({ 4: { straight: true } }), "triggerKerchunk", (step) => landings.push((step + KERCHUNK_DRAG_EIGHTHS) / 2));
    expect(landings).toContain(landingBeat(1)); // an ordinary landing still drags its machinery
    expect(landings).not.toContain(landingBeat(2)); // the cut out of the straight world does not
  });

  it("smashes on a landing out of a snow world (its swell SMASH_SWELL_EIGHTHS early), and on no other", async () => {
    const score = fixtureScore({ 4: { regime: { snow: 1 } } });
    const smashes: number[] = [];
    await runVia4<[number, number, number]>(score, "triggerSmash", (step, t, land) => {
      expect(land - t).toBeCloseTo(SMASH_SWELL_EIGHTHS * EIGHTH, 9);
      smashes.push((step + SMASH_SWELL_EIGHTHS) / 2);
    });
    expect(smashes).toEqual([landingBeat(2)]);
    const dips: [number, number][] = [];
    await runVia4<[number, number]>(score, "triggerDip", (_, start, land) => dips.push([start, land]));
    expect(dips).toHaveLength(1); // one dip per smash, SMASH_DIP_EIGHTHS long, ending on the landing
    expect(dips[0][1] - dips[0][0]).toBeCloseTo(SMASH_DIP_EIGHTHS * EIGHTH, 9);
  });
});
