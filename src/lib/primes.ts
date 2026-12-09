export const MAX_UINT64 = (1n << 64n) - 1n;
const witnesses = [2n, 325n, 9375n, 28178n, 450775n, 9780504n, 1795265022n];
const checked = new Map<string, boolean>();

export function uint64(value: unknown, label = 'Value'): bigint {
  if (typeof value !== 'string' || !/^(0|[1-9]\d*)$/.test(value)) throw new Error(`${label} must be a nonnegative decimal integer.`);
  if (value.length > 20) throw new Error(`${label} must not exceed ${MAX_UINT64}.`);
  const result = BigInt(value);
  if (result > MAX_UINT64) throw new Error(`${label} must not exceed ${MAX_UINT64}.`);
  return result;
}
export function modPow(base: bigint, power: bigint, modulus: bigint): bigint {
  let result = 1n; base %= modulus;
  while (power) { if (power & 1n) result = result * base % modulus; base = base * base % modulus; power >>= 1n; }
  return result;
}
/** These seven witnesses are deterministic throughout the unsigned 64-bit range. */
export function isPrime(n: bigint): boolean {
  if (n < 2n || n > MAX_UINT64) return false;
  const key = n.toString(); if (checked.has(key)) return checked.get(key)!;
  let answer = true;
  for (const p of [2n, 3n, 5n, 7n, 11n, 13n, 17n, 19n, 23n, 29n, 31n, 37n]) {
    if (n === p) return true;
    if (n % p === 0n) return false;
  }
  let d = n - 1n, s = 0;
  while (!(d & 1n)) { d >>= 1n; s++; }
  for (const base of witnesses) {
    if (base % n === 0n) continue;
    let x = modPow(base, d, n);
    if (x === 1n || x === n - 1n) continue;
    let passed = false;
    for (let r = 1; r < s; r++) { x = x * x % n; if (x === n - 1n) { passed = true; break; } }
    if (!passed) { answer = false; break; }
  }
  checked.set(key, answer); if (checked.size > 512) checked.delete(checked.keys().next().value!);
  return answer;
}
export function primeValue(value: unknown) {
  const n = uint64(value, 'Prime');
  if (!isPrime(n)) throw new Error('This number is not prime. Try Next prime.');
  return n;
}
export function nextPrime(n: bigint, direction = 1): bigint | null {
  let candidate = n + BigInt(direction);
  if (direction > 0 && candidate <= 2n) return 2n;
  if (direction < 0 && candidate === 2n) return 2n;
  if (candidate % 2n === 0n) candidate += BigInt(direction);
  while (candidate >= 2n && candidate <= MAX_UINT64) {
    if (isPrime(candidate)) return candidate;
    candidate += 2n * BigInt(direction);
  }
  return null;
}
export async function primePage(after: bigint, count = 24, signal?: AbortSignal): Promise<string[]> {
  const result: string[] = [];
  let n = after, batchStart = performance.now();
  for (let i = 0; i < count; i++) {
    signal?.throwIfAborted();
    const next = nextPrime(n);
    if (next === null) break;
    n = next;
    result.push(n.toString());
    if (performance.now() - batchStart >= 8) {
      await new Promise(resolve => setTimeout(resolve, 0));
      batchStart = performance.now();
    }
  }
  signal?.throwIfAborted();
  return result;
}
