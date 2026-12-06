import { describe, expect, it } from 'vitest';
import { binomialResidue, binomialValuation, factorialValuation, getField, randomSource } from '../src/lib/math';
import { PRIMES } from '../src/lib/model';

function binomial(n: number, k: number) {
  let answer = 1n;
  for (let i = 1; i <= k; i++) answer = answer * BigInt(n - i + 1) / BigInt(i);
  return answer;
}
function exponent(value: bigint, p: number) {
  let result = 0; while (value % BigInt(p) === 0n) { value /= BigInt(p); result++; } return result;
}

describe('exact arithmetic', () => {
  it('matches direct integer calculations for every supported prime, including boundary entries', () => {
    for (const p of PRIMES) for (let n = 0; n <= 48; n++) for (let k = 0; k <= n; k++) {
      const exact = binomial(n, k);
      expect(binomialResidue(n, k, p)).toBe(Number(exact % BigInt(p)));
      expect(binomialValuation(n, k, p)).toBe(exponent(exact, p));
    }
  });
  it('uses Legendre correctly at prime powers', () => {
    expect(factorialValuation(0, 2)).toBe(0);
    expect(factorialValuation(10, 2)).toBe(8);
    expect(factorialValuation(25, 5)).toBe(6);
    expect(factorialValuation(256, 2)).toBe(255);
  });
  it('agrees with the number of carries in base p (Kummer)', () => {
    for (const p of [2, 3, 5, 7]) for (let i = 0; i < 35; i++) for (let j = 0; j < 35; j++) {
      let a = i, b = j, carry = 0, count = 0;
      while (a || b || carry) { carry = (a % p + b % p + carry) >= p ? 1 : 0; count += carry; a = Math.floor(a / p); b = Math.floor(b / p); }
      expect(binomialValuation(i + j, i, p)).toBe(count);
    }
  });
  it('samples the full square as C(i+j,i) and keeps fields independent', () => {
    const f = getField(32, 3, 'residue');
    expect(f.values[8 * 32 + 5]).toBe(Number(binomial(13, 5) % 3n));
    expect(f.values[31 * 32 + 31]).toBe(Number(binomial(62, 31) % 3n));
    expect(getField(32, 3, 'valuation').values).not.toEqual(f.values);
  });
  it('generates reproducible random sequences', () => {
    const a = randomSource(123), b = randomSource(123), c = randomSource(124);
    const values = Array.from({ length: 32 }, () => a());
    expect(values).toEqual(Array.from({ length: 32 }, () => b()));
    expect(values).not.toEqual(Array.from({ length: 32 }, () => c()));
  });
});
