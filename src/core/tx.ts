/** Barker's Tic Xenotation: 2 is ':', the k-th prime is '(' tx(k) ')', products concatenate. */

const primeIndexCache = new Map<number, number>();
const nthPrimeCache = new Map<number, number>();

function factorise(n: number): number[] {
  const fs: number[] = [];
  let v = n;
  let p = 2;
  while (p * p <= v) {
    while (v % p === 0) {
      fs.push(p);
      v = Math.trunc(v / p);
    }
    p++;
  }
  if (v > 1) fs.push(v);
  return fs;
}

function isPrime(n: number): boolean {
  if (n < 2) return false;
  return factorise(n).length === 1;
}

function primeIndex(p: number): number {
  const cached = primeIndexCache.get(p);
  if (cached !== undefined) return cached;
  let count = 0;
  for (let q = 2; q <= p; q++) {
    if (isPrime(q)) count++;
  }
  primeIndexCache.set(p, count);
  return count;
}

function nthPrime(k: number): number {
  const cached = nthPrimeCache.get(k);
  if (cached !== undefined) return cached;
  let count = 0;
  let q = 1;
  while (count < k) {
    q++;
    if (isPrime(q)) count++;
  }
  nthPrimeCache.set(k, q);
  return q;
}

export type TxNode = ":" | TxNode[];

export function tx(n: number): string {
  if (!Number.isInteger(n) || n < 1) {
    throw new Error("Tic Xenotation is defined for integers n >= 1");
  }
  return factorise(n)
    .map((p) => (p === 2 ? ":" : `(${tx(primeIndex(p))})`))
    .join("");
}

export function tree(s: string): TxNode[] {
  const stack: TxNode[][] = [[]];
  for (const ch of s) {
    if (ch === ":") {
      stack[stack.length - 1].push(":");
    } else if (ch === "(") {
      stack.push([]);
    } else if (ch === ")") {
      const inner = stack.pop();
      if (!inner || stack.length === 0) {
        throw new Error(`unbalanced Tic Xenotation string: ${s}`);
      }
      stack[stack.length - 1].push(inner);
    }
  }
  return stack[0];
}

function value(items: TxNode[]): number {
  let v = 1;
  for (const it of items) {
    v *= it === ":" ? 2 : nthPrime(value(it));
  }
  return v;
}

export function parse(s: string): number {
  return value(tree(s));
}
