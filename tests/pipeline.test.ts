import { describe, expect, it } from 'vitest';
import { isPrime, MAX_UINT64, nextPrime, primePage, primeValue } from '../src/lib/primes';
import { bigBinomialResidue, bigBinomialValuation, bigFactorialValuation } from '../src/lib/math';
import { createSource, createTransform, type Relation } from '../src/lib/relations';
import { combineValue, evaluatePipeline, sample } from '../src/lib/pipeline';
import { buildScene } from '../src/lib/render';
import { svgDocument } from '../src/lib/svg';
import { freshPreset } from '../src/lib/presets';

describe('open 64-bit prime selection', () => {
  it('accepts primes above the old list and at the 64-bit boundary', () => {
    for (const p of [37n, 257n, 1000000007n, 2305843009213693951n, 18446744073709551557n]) expect(isPrime(p)).toBe(true);
  });
  it('rejects composites, Carmichael numbers and strong pseudoprimes', () => {
    for (const n of [0n, 1n, 9n, 561n, 3215031751n, 341550071728321n, 3825123056546413051n, MAX_UINT64, MAX_UINT64 + 2n]) expect(isPrime(n)).toBe(false);
    expect(() => primeValue('1e9')).toThrow(); expect(() => primeValue('18446744073709551616')).toThrow();
  });
  it('navigates and expands the prime sequence without a whitelist', async () => {
    expect(nextPrime(31n)).toBe(37n); expect(nextPrime(37n, -1)).toBe(31n); expect(nextPrime(2n, -1)).toBeNull();
    const page = await primePage(97n, 30); expect(page).toHaveLength(30); expect(page[0]).toBe('101'); expect(page.every(p => isPrime(BigInt(p)))).toBe(true);
  });
});

describe('exact arithmetic at large domains', () => {
  it('handles large primes without a prime-sized table or unsafe Number conversion', () => {
    const p = 18446744073709551557n;
    expect(bigFactorialValuation(p + 7n, p)).toBe(1n);
    expect(bigBinomialValuation(p, 3n, p)).toBe(1n);
    expect(bigBinomialResidue(p + 3n, 2n, p)).toBe(3n);
  });
  it('row recurrence agrees with direct exact binomials across carries', async () => {
    const p = 37n, source = { ...createSource('binomial', 'a'), prime: String(p), mode: 'residue' as const, offset: '29' };
    const { field } = await evaluatePipeline([source], 32, 1);
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) expect(field.values[y * 32 + x]).toBeCloseTo(Number(bigBinomialResidue(29n + BigInt(y + x), BigInt(x), p)) / 36, 6);
  });
});

describe('ordered relations', () => {
  it('defines clamped blends, masks and zero-strength identity', () => {
    expect(combineValue(0.8, 0.9, 'add', 1)).toBe(1);
    expect(combineValue(0.8, 0.2, 'multiply', 1)).toBeCloseTo(0.16);
    expect(combineValue(0.8, 0.2, 'mask', 1)).toBe(0);
    expect(combineValue(0.8, 0.2, 'mix', 0)).toBe(0.8);
  });
  it('makes operation order observable and bypasses disabled steps', async () => {
    const source = createSource('wave', 'wave'), invert = createTransform('invert', 'invert'), threshold = { ...createTransform('threshold', 'threshold'), value: 0.3 };
    const a = await evaluatePipeline([source, invert, threshold], 32, 1);
    const b = await evaluatePipeline([source, threshold, invert], 32, 1);
    expect(a.field.values).not.toEqual(b.field.values);
    const base = await evaluatePipeline([source], 32, 1);
    const disabled = await evaluatePipeline([source, { ...invert, enabled: false }], 32, 1);
    expect(disabled.field.values).toEqual(base.field.values);
  });
  it('normalizes constant fields safely and reports them', async () => {
    const source = { ...createSource('factorial', 'constant'), prime: '18446744073709551557' };
    const result = await evaluatePipeline([source], 32, 1);
    expect(result.field.values.every(v => Number.isFinite(v) && v === 0)).toBe(true);
    expect(result.notices.constant).toContain('Constant');
    const meaningful = await evaluatePipeline([{ ...source, offset: '18446744073709551540' }], 32, 1);
    expect(meaningful.field.values.some(v => v > 0)).toBe(true);
  });
  it('animates a rule reproducibly without altering its base parameters', async () => {
    const source = { ...createSource('wave', 'moving'), animations: { phase: { enabled: true, amplitude: 0.5, period: 8, phase: 0 } } }, copy = structuredClone(source);
    const first = await evaluatePipeline([source], 32, 1, 0), later = await evaluatePipeline([source], 32, 1, 2), repeat = await evaluatePipeline([source], 32, 1, 2);
    expect(first.field.values).not.toEqual(later.field.values); expect(repeat.field.values).toEqual(later.field.values); expect(source).toEqual(copy);
  });
  it('reuses wave and twist coordinates while preserving each sampled value', async () => {
    const size = 32;
    const wave = { ...createSource('wave', 'diagonal'), axis: 'sum' as const, phase: 0.17, frequency: 2.4 };
    const twist = { ...createTransform('twist', 'warp'), value: -1.7 };
    for (const phase of [wave.phase, -0.31]) {
      const { field } = await evaluatePipeline([{ ...wave, phase }], size, 1);
      const { field: warped } = await evaluatePipeline([{ ...wave, phase }, twist], size, 1);
      for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
        const u = i / (size - 1), v = j / (size - 1), index = j * size + i;
        const value = (1 + Math.sin(2 * Math.PI * (wave.frequency * (u + v) + phase))) / 2;
        expect(field.values[index]).toBe(Math.fround(value));
        const x = u - 0.5, y = v - 0.5, angle = twist.value * Math.hypot(x, y) * 3;
        const mappedU = 0.5 + x * Math.cos(angle) - y * Math.sin(angle);
        const mappedV = 0.5 + x * Math.sin(angle) + y * Math.cos(angle);
        expect(warped.values[index]).toBe(Math.fround(sample(field, mappedU, mappedV)));
      }
    }
  });
  it('evaluates 100 steps and observes cooperative cancellation', async () => {
    const chain: Relation[] = [createSource('wave', 's'), ...Array.from({length: 99}, (_, i) => ({ ...createTransform('invert', `i-${i}`), value: 0.2 }))];
    const result = await evaluatePipeline(chain, 32, 5); expect(result.field.values.every(v => Number.isFinite(v) && v >= 0 && v <= 1)).toBe(true);
    let checkpoints = 0;
    await expect(evaluatePipeline(chain, 32, 6, 0, { checkpoint: async () => { if (++checkpoints > 4) throw new DOMException('Cancelled', 'AbortError'); } })).rejects.toMatchObject({ name: 'AbortError' });
  });
  it('all source and transform types produce finite normalized fields', async () => {
    const sources = ['binomial', 'factorial', 'integer', 'digits', 'wave', 'noise'] as const;
    const transforms = ['invert', 'contrast', 'quantize', 'threshold', 'translate', 'rotate', 'scale', 'mirror', 'repeat', 'twist'] as const;
    for (const s of sources) for (const t of transforms) {
      const result = await evaluatePipeline([createSource(s, s), createTransform(t, t)], 16, 42);
      expect(result.field.values.every(v => Number.isFinite(v) && v >= 0 && v <= 1)).toBe(true);
    }
  });
});

describe('shared vector geometry', () => {
  it('exports genuine SVG paths and round-trippable escaped metadata', async () => {
    const p = freshPreset(); p.name = 'Weave </metadata> & "study"'; p.layers = p.layers.slice(0, 1); p.layers[0].detail = 32;
    const scene = await buildScene(p), svg = svgDocument(scene, p, 1000, 1000, true);
    expect(svg).toContain('<path d="M'); expect(svg).not.toMatch(/<image|data:image|<canvas|foreignObject/);
    expect(svg).toContain('id="arithmetic-weave-project"'); expect(svg).toContain('&lt;/metadata&gt;');
    expect(svg).not.toContain('<rect'); expect(scene.layers[0].paths.length).toBeGreaterThan(0);
  });
});
