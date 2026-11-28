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

export type Region = "PLEX" | "WARP" | "TIME-CIRCUIT";

export function region(zone: number): Region {
  const [a, b] = syzygy(zone);
  if (a === 9 && b === 0) return "PLEX";
  if (a === 6 && b === 3) return "WARP";
  return "TIME-CIRCUIT";
}

export const GATES: readonly number[] = ZONES.map((n) =>
  reduce((n * (n + 1)) / 2),
);

const SYZYGETIC_NAMES: Record<string, string> = {
  "9:0": "UTTUNUL",
  "8:1": "MURRUMUR",
  "7:2": "ODDUBB",
  "6:3": "DJYNXX",
  "5:4": "KATAK",
};

export interface Demon {
  readonly pair: readonly [number, number];
  readonly mesh: number;
  readonly name: string | null;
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
      const name = SYZYGETIC_NAMES[`${a}:${b}`] ?? null;
      const padded = String(mesh).padStart(2, "0");
      list.push({
        pair: [a, b],
        mesh,
        name,
        syzygetic: name !== null,
        label: `MESH-${padded} ${a}::${b}${name ? ` ${name}` : ""}`,
      });
    }
  }
  list.sort((x, y) => x.mesh - y.mesh);
  return list;
})();
