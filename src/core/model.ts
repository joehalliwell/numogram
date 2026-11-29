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
 * Verbatim CCRU zone lore for each zone 0-9, from the CCRU zone texts (Zn0..Zn9, collected in
 * Ccru: Writings 1997-2003; reference copies in .plex/lore/zone-0.md .. zone-9.md):
 * - tag: Sarkonian Mesh-Tag (`2^z - 1`, four zero-padded digits: 0000 .. 0511)
 * - particle: Stillwell's Munumese quasiphonic particle
 * - epithet: phrase from each zone's System Notes
 */
export interface ZoneLore {
  readonly zone: number;
  readonly tag: string;
  readonly particle: string;
  readonly epithet: string;
}

const ZONE_TEXTS: readonly (readonly [string, string])[] = [
  ["eiaoung", "black snow"],
  ["gl", "door of doors"],
  ["dt", "main lo-way"],
  ["zx", "xenosignal"],
  ["skr", "time-delta"],
  ["ktt", "inner-eye"],
  ["tch", "gnostic death"],
  ["pb", "tracts of dobo"],
  ["mnm", "limbic drift"],
  ["tn", "vocal nullity"],
];

export const ZONE_LORE: readonly ZoneLore[] = ZONES.map((zone) => ({
  zone,
  tag: String((1 << zone) - 1).padStart(4, "0"),
  particle: ZONE_TEXTS[zone][0],
  epithet: ZONE_TEXTS[zone][1],
}));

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

/**
 * Each demon's rites, by mesh number: zone paths verbatim from the same Pandemonium Matrix extracts
 * ("Rt-n:[zones]"). Every rite runs between the demon's two zones, and every hop is one of the
 * numogram's edges (syzygy, current or gate); rites.test.ts checks both.
 */
const RITES: readonly (readonly string[])[] = [
  ["1890"], ["271890", "27541890"], ["1872", "271", "27541"], [], ["18723", "1872563"],
  ["23", "27563"], ["41890"], ["187254", "41"], ["2754", "41872", "451872"], ["418723", "4518723", "4563"],
  ["541890"], ["18725", "541"], ["275", "541872"], ["5418723", "563"], ["418725"],
  [], ["187236", "187256"], ["236", "256"], [], ["4187236", "45187236", "456"],
  ["54187236", "56"], ["71890", "72541890"], ["187", "71", "72541"], [], ["723", "72563"],
  ["4187", "45187", "7254"], ["54187", "725"], ["7236", "7256"], ["890"], [],
  ["2718", "275418", "8172"], ["81723", "8172563"], ["418", "4518", "817254"], ["5418", "81725"], ["817236", "817256"],
  ["718", "725418", "817"], [], ["189"], ["27189", "2754189"], [],
  ["4189", "45189"], ["54189"], [], ["7189", "7254189"], ["89"],
];

/** chrono: both zones on the Time-Circuit; xeno: neither (Warp/Plex); amphi: one of each. */
export type DemonKind = "chrono" | "amphi" | "xeno";

export interface Demon {
  readonly pair: readonly [number, number];
  readonly mesh: number;
  readonly name: string;
  readonly epithet: string;
  /** Rite paths (zone sequences), possibly none. */
  readonly rites: readonly (readonly number[])[];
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
        rites: RITES[mesh].map((r) => [...r].map(Number)),
        kind: tcA && tcB ? "chrono" : !tcA && !tcB ? "xeno" : "amphi",
        syzygetic: a + b === 9,
        label: `MESH-${padded} ${a}::${b} ${name}`,
      });
    }
  }
  list.sort((x, y) => x.mesh - y.mesh);
  return list;
})();
