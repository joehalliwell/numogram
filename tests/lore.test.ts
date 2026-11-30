import { describe, expect, it } from "vitest";
import { SCORE } from "../src/score";
import { BloomScene } from "../src/core/bloom";
import { DEMONS, GATES, ZONE_LORE, ZONES, region } from "../src/core/model";
import { activeZoneLore } from "../src/overlay/overlayRenderer";
import { segment } from "../src/core/text";
import { parse, tx } from "../src/core/tx";
import type { SceneFrame } from "../src/core/types";
import { LOOP_BEATS, LOOP_FRAMES } from "../src/config";

const FRAMES = LOOP_FRAMES;
const sweep = (scene: BloomScene, step = 3): SceneFrame[] => {
  const out: SceneFrame[] = [];
  for (let k = 0; k < FRAMES; k += step) out.push(scene.buildFrame(k / FRAMES, k, 16 / 9, 2, false));
  return out;
};

describe("Pandemonium: all 45 demons are named", () => {
  it("names every demon, uniquely, matching the sources at their mesh numbers", () => {
    expect(DEMONS.every((d) => d.name !== null && d.name.length > 0)).toBe(true);
    expect(new Set(DEMONS.map((d) => d.name)).size).toBe(45);
    const at = (m: number) => DEMONS[m];
    // pair + name, cross-checked across two sources (syzygies and the four epithets agree)
    for (const [m, a, b, name] of [
      [0, 1, 0, "LURGO"],
      [5, 3, 2, "IXIDOD"], // King Sid, the Zombie-Maker
      [7, 4, 1, "SUKUGOOL"], // Old Skug, the Sucking-Ghoul
      [9, 4, 3, "SKARKIX"], // Scar-head, the Buzz-Cutter
      [13, 5, 3, "TIKKITIX"], // the Tickler
      [14, 5, 4, "KATAK"],
      [18, 6, 3, "DJYNXX"],
      [23, 7, 2, "ODDUBB"],
      [29, 8, 1, "MURRUMUR"],
      [36, 9, 0, "UTTUNUL"],
      [44, 9, 8, "UMMNU"],
    ] as const) {
      expect(at(m).pair).toEqual([a, b]);
      expect(at(m).name).toBe(name);
    }
  });

  it("gives every demon its epithet from the Pandemonium Matrix", () => {
    expect(DEMONS.every((d) => d.epithet.length > 0)).toBe(true);
    for (const [m, epithet] of [
      [0, "(Terminal) Initiator"],
      [4, "Over-Ghoul"], // wraps onto the next line in the source
      [5, "The Zombie-Maker"],
      [14, "Desolator"],
      [30, "Mirroracle"],
      [36, "Seething Void"],
      [44, "Ultimate Inconsequence"],
    ] as const) {
      expect(DEMONS[m].epithet).toBe(epithet);
    }
  });

  it("classes follow the regions: 15 chronodemons, 24 amphidemons, 6 xenodemons", () => {
    const count = (k: string) => DEMONS.filter((d) => d.kind === k).length;
    expect([count("chrono"), count("amphi"), count("xeno")]).toEqual([15, 24, 6]);
    for (const d of DEMONS) {
      const tc = d.pair.map((z) => region(z) === "TORQUE");
      expect(d.kind).toBe(tc[0] && tc[1] ? "chrono" : !tc[0] && !tc[1] ? "xeno" : "amphi");
    }
    const syz = Object.fromEntries(DEMONS.filter((d) => d.syzygetic).map((d) => [d.name, d.kind]));
    expect(syz).toEqual({ KATAK: "chrono", ODDUBB: "chrono", MURRUMUR: "chrono", DJYNXX: "xeno", UTTUNUL: "xeno" });
  });
});

describe("lore on screen (lore stage)", () => {
  const scene = new BloomScene(SCORE, 0);
  scene.insightStages = [2, 2, 2];
  const frames = sweep(scene);

  it("mesh crossings carry their demon's name", () => {
    const mesh = frames.flatMap((f) => f.texts.filter((op) => op.role === "mesh"));
    expect(mesh.length).toBeGreaterThan(0);
    for (const op of mesh) {
      const m = Number(/^MESH-(\d\d)/.exec(op.text)![1]);
      expect(op.text.endsWith(` ${DEMONS[m].name!.toLowerCase()}`)).toBe(true);
    }
  });

  it("puts the demon's epithet, as one segment, just under every demon or mesh label", () => {
    let checked = 0;
    for (const f of frames) {
      const heads = f.texts.filter((op) => op.role === "mesh" || op.role === "demon");
      const eps = f.texts.filter((op) => op.role === "epithet");
      expect(eps).toHaveLength(heads.length);
      for (const head of heads) {
        const d =
          head.role === "mesh"
            ? DEMONS[Number(/^MESH-(\d\d)/.exec(head.text)![1])]
            : DEMONS.find((x) => x.name.toLowerCase() === head.text)!;
        // the same demon may show in two wholes (e.g. mid-dive): pair each label with its nearest epithet
        const ep = eps
          .filter((e) => e.text === segment(d.epithet))
          .sort((a, b) => Math.abs(a.x - head.x) - Math.abs(b.x - head.x))[0];
        expect(ep).toBeDefined();
        expect(ep!.y).toBeGreaterThan(head.y);
        expect(ep!.x).toBeCloseTo(head.x, 9);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it("gates read Gt-<cumulation>, each a triangular number of a zone", () => {
    const gates = frames.flatMap((f) => f.texts.filter((op) => op.role === "gate"));
    expect(gates.length).toBeGreaterThan(0);
    const cums = new Set(ZONES.map((n) => (n * (n + 1)) / 2));
    for (const op of gates) {
      const m = /^Gt-(\d+)$/.exec(op.text);
      expect(m).not.toBeNull();
      expect(cums.has(Number(m![1]))).toBe(true);
    }
    expect(GATES).toHaveLength(10);
  });

  it("names the three regions", () => {
    const names = new Set(frames.flatMap((f) => f.texts.filter((op) => op.role === "region").map((op) => op.text)));
    expect(names).toEqual(new Set(["WARP", "PLEX", "TORQUE"]));
  });

  it("keeps region names to the lore stage", () => {
    const staged = new BloomScene(SCORE, 0); // detect -> topology -> lore
    for (const f of sweep(staged, 7)) {
      if (f.insight < 2) expect(f.texts.some((op) => op.role === "region")).toBe(false);
    }
  });
});

describe("zone lore (CCRU zone texts, shown on the active double-bordered reticle)", () => {
  it("gives every zone 0-9 its arithmetic Sarkonian mesh-tag (2^z - 1), Munumese particle and epithet", () => {
    expect(ZONE_LORE).toHaveLength(10);
    expect(new Set(ZONE_LORE.map((z) => z.particle)).size).toBe(10);
    expect(new Set(ZONE_LORE.map((z) => z.epithet)).size).toBe(10);
    for (const z of ZONES) {
      const entry = ZONE_LORE[z];
      expect(entry.zone).toBe(z);
      expect(entry.tag).toBe(String((1 << z) - 1).padStart(4, "0"));
      expect(entry.particle.length).toBeGreaterThan(0);
      expect(entry.epithet.length).toBeGreaterThan(0);
      const line = activeZoneLore(z);
      expect(line).toBe(`${entry.tag} ${entry.particle} ${segment(entry.epithet)}`);
      expect(line.split(" ")).toHaveLength(3);
    }
  });
});

describe("beat counter in Tic Xenotation", () => {
  it("counts loop beats from 1 in TX, bottom-left, in every insight stage", () => {
    const scene = new BloomScene(SCORE, 0);
    let seen = 0;
    for (const f of sweep(scene, 5)) {
      const op = f.texts.find((o) => o.role === "counter");
      if (!op) continue;
      seen++;
      const beat = Math.floor(f.t * LOOP_BEATS) + 1;
      expect(op.text).toBe(tx(beat));
      if (op.text) expect(parse(op.text)).toBe(beat);
      expect(op.anchor).toBe("left");
      expect(op.x).toBeLessThan(0.1);
      expect(op.y).toBeGreaterThan(0.9);
    }
    expect(seen).toBeGreaterThan(200);
    // it ticks once per beat: one distinct value per beat across the loop
    const values = new Set(sweep(scene, 1).map((f) => f.texts.find((o) => o.role === "counter")?.text));
    expect(values.size).toBeLessThanOrEqual(LOOP_BEATS + 1);
  });
});
