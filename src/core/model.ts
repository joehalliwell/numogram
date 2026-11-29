/** The numogram as arithmetic: everything here is derived, not drawn. */

export const ZONES: readonly number[] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

export function reduce(n: number): number {
  let v = Math.trunc(n);
  while (v > 9) {
    let sum = 0;
    while (v > 0) {
      sum += v % 10;
      v = Math.trunc(v / 10);
    }
    v = sum;
  }
  return v;
}

export type Syzygy = readonly [number, number];

export const SYZYGIES: readonly Syzygy[] = [
  [9, 0],
  [8, 1],
  [7, 2],
  [6, 3],
  [5, 4],
];

export function syzygyKey(s: Syzygy): string {
  return `${s[0]}:${s[1]}`;
}

export function syzygy(zone: number): Syzygy {
  for (const s of SYZYGIES) {
    if (s[0] === zone || s[1] === zone) return s;
  }
  throw new Error(`invalid zone ${zone}`);
}

export function current(s: Syzygy): number {
  return s[0] - s[1];
}

export function currentCycle(start: number): number[] {
  const seen: number[] = [];
  let z = start;
  while (!seen.includes(z)) {
    seen.push(z);
    z = current(syzygy(z));
  }
  return seen;
}

export type Region = "PLEX" | "WARP" | "TORQUE"; // "Torque-region": the six zones of the Time-Circuit

export function region(zone: number): Region {
  const [a, b] = syzygy(zone);
  if (a === 9 && b === 0) return "PLEX";
  if (a === 6 && b === 3) return "WARP";
  return "TORQUE";
}

export const GATES: readonly number[] = ZONES.map((n) =>
  reduce((n * (n + 1)) / 2),
);

/**
 * The Pandemonium Matrix, by mesh number (`mesh = a(a-1)/2 + b` for pair a::b, a > b).
 * Verified against the primary text, Ccru: Writings 1997-2003: its "[M#nn] a::b Name" roster matches
 * all 45 names and pairs. Its "Pandemonium Matrix" extracts spell three variants (Mesh-29 "Mur Mur",
 * Mesh-37 "Tutagool", Mesh-40 "Ununak"); the roster spellings are used here.
 */
const PANDEMONIUM: readonly string[] = [
  "LURGO", "DUODDOD", "DOOGU", "IXIX", "IXIGOOL", "IXIDOD", "KRAKO", "SUKUGOOL", "SKOODU", "SKARKIX",
  "TOKHATTO", "TUKKAMU", "KUTTADID", "TIKKITIX", "KATAK", "TCHU", "DJUNGO", "DJUDDHA", "DJYNXX",
  "TCHAKKI", "TCHATTUK", "PUPPO", "BUBBAMU", "ODDUBB", "PABBAKIS", "ABABBATOK", "PAPATAKOO",
  "BOBOBJA", "MINOMMO", "MURRUMUR", "NAMMAMAD", "MUMMUMIX", "NUMKO", "MUNTUK", "MOMMOLJO", "MOMBBO",
  "UTTUNUL", "TUTTAGOOL", "UNNUNDDO", "UNUNUTTIX", "UNNUNAKA", "TUKUTU", "UNNUTCHI", "NUTTUBAB",
  "UMMNU",
];

/** Each demon's epithet, by mesh number, verbatim from the same Pandemonium Matrix extracts. */
const EPITHETS: readonly string[] = [
  "(Terminal) Initiator", "Duplicitous Redoubler", "Original-Schism", "Abductor", "Over-Ghoul",
  "The Zombie-Maker", "The Croaking Curse", "The Sucking-Ghoul", "The Fashioner", "Buzz-Cutter",
  "Decimal Camouflage", "Occulturation", "Ticking Machines", "Clicking Menaces", "Desolator",
  "Source of Subnothingness", "Infiltrator", "Decentred Threat", "Child Stealer", "Bag of Tricks",
  "Pseudo-Basis", "Break-Outs", "After Babylon", "Broken Mirror", "Dabbler", "Regenerator",
  "Upholder", "Heavy Atmosphere", "Webmaker", "Dream-Serpent", "Mirroracle", "The Mist-Crawler",
  "Keeper of Old Terrors", "Desert Swimmer", "Alien Mother", "Tentacle Face (Fishy-princess)",
  "Seething Void", "The Tattered Ghoul", "Double-Undoing", "Particle Clocks", "Blind Catastrophe",
  "Cosmotraumatics", "Tachyonic immobility (slow vortex)", "Mimetic Anorganism",
  "Ultimate Inconsequence",
];

/** chrono: both zones on the Time-Circuit; xeno: neither (Warp/Plex); amphi: one of each. */
export type DemonKind = "chrono" | "amphi" | "xeno";

export interface Demon {
  readonly pair: readonly [number, number];
  readonly mesh: number;
  readonly name: string;
  readonly epithet: string;
  readonly kind: DemonKind;
  readonly syzygetic: boolean;
  readonly label: string;
}

function meshNumber(a: number, b: number): number {
  return (a * (a - 1)) / 2 + b;
}

export const DEMONS: readonly Demon[] = (() => {
  const list: Demon[] = [];
  for (const a of ZONES) {
    for (let b = 0; b < a; b++) {
      const mesh = meshNumber(a, b);
      const name = PANDEMONIUM[mesh];
      const tcA = region(a) === "TORQUE";
      const tcB = region(b) === "TORQUE";
      const padded = String(mesh).padStart(2, "0");
      list.push({
        pair: [a, b],
        mesh,
        name,
        epithet: EPITHETS[mesh],
        kind: tcA && tcB ? "chrono" : !tcA && !tcB ? "xeno" : "amphi",
        syzygetic: a + b === 9,
        label: `MESH-${padded} ${a}::${b} ${name}`,
      });
    }
  }
  list.sort((x, y) => x.mesh - y.mesh);
  return list;
})();
