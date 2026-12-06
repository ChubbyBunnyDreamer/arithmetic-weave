/** Legendre's formula: exponent of p in n!, without ever constructing n!. */
export function factorialValuation(n: number, p: number): number {
  let result = 0;
  while (n > 0) { n = Math.floor(n / p); result += n; }
  return result;
}

export function binomialValuation(n: number, k: number, p: number): number {
  return factorialValuation(n, p) - factorialValuation(k, p) - factorialValuation(n - k, p);
}

/** Exact arithmetic uses BigInt; only normalized drawing values become floating point. */
export function bigFactorialValuation(n: bigint, p: bigint): bigint {
  let result = 0n;
  while (n > 0n) { n /= p; result += n; }
  return result;
}
export function bigBinomialValuation(n: bigint, k: bigint, p: bigint): bigint {
  return bigFactorialValuation(n, p) - bigFactorialValuation(k, p) - bigFactorialValuation(n - k, p);
}
export function inverse(n: bigint, p: bigint): bigint {
  let a = ((n % p) + p) % p, b = p, x = 1n, y = 0n;
  while (b) { const q = a / b; [a, b] = [b, a % b]; [x, y] = [y, x - q * y]; }
  return ((x % p) + p) % p;
}
/** Lucas digits are computed on demand, never with an O(p²) table. */
export function bigBinomialResidue(n: bigint, k: bigint, p: bigint): bigint {
  let result = 1n;
  while (n || k) {
    const a = n % p, b = k % p;
    if (b > a) return 0n;
    const count = b < a - b ? b : a - b;
    let numerator = 1n, denominator = 1n;
    for (let i = 1n; i <= count; i++) { numerator = numerator * (a - i + 1n) % p; denominator = denominator * i % p; }
    result = result * numerator % p * inverse(denominator, p) % p;
    n /= p; k /= p;
  }
  return result;
}
export function binomialResidue(n: number, k: number, p: number): number {
  return Number(bigBinomialResidue(BigInt(n), BigInt(k), BigInt(p)));
}

export type Field = { values: Float32Array; size: number; max: number };
const fields = new Map<string, Field>();

/** A square coordinate (i,j) samples C(i+j,i), a rotated Pascal lattice. */
export function getField(size: number, prime: number, mode: 'valuation' | 'residue'): Field {
  const key = `${size}:${prime}:${mode}`;
  const cached = fields.get(key);
  if (cached) { fields.delete(key); fields.set(key, cached); return cached; }
  const values = new Float32Array(size * size);
  let max = 1;
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const v = mode === 'valuation' ? binomialValuation(i + j, i, prime) : binomialResidue(i + j, i, prime);
    values[j * size + i] = v; max = Math.max(max, v);
  }
  const field = { values, size, max: mode === 'residue' ? prime - 1 : max };
  fields.set(key, field);
  if (fields.size > 12) fields.delete(fields.keys().next().value!);
  return field;
}

/** A small seeded PRNG makes every random choice portable and repeatable. */
export function randomSource(seed: number) {
  let a = seed >>> 0;
  return () => {
    a += 0x6D2B79F5;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t ^= t + Math.imul(t ^ t >>> 7, 61 | t);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

export function pointNoise(x: number, y: number, seed: number) {
  let h = Math.imul(x + 1, 374761393) ^ Math.imul(y + 1, 668265263) ^ seed;
  h = Math.imul(h ^ h >>> 13, 1274126177);
  return ((h ^ h >>> 16) >>> 0) / 4294967296 - 0.5;
}
