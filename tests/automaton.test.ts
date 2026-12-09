import { describe, expect, it } from 'vitest';
import { latticeField, nextLatticeGeneration } from '../src/lib/automaton';
import { randomSource } from '../src/lib/math';
import { parseProject, serializeProject } from '../src/lib/model';
import { evaluatePipeline, immediate } from '../src/lib/pipeline';
import { PRESETS } from '../src/lib/presets';
import { automatonGeneration, createSource, createTransform } from '../src/lib/relations';

describe('prime lattice automata', () => {
  it('updates both stencils from the previous grid and wraps both edges', async () => {
    const seed = Float64Array.from([1, 0, 0, 0, 0, 0, 0, 0, 0]);
    const step = (rule: 'pascal' | 'neighbor-sum') => nextLatticeGeneration(seed, 3, 3n, rule, immediate.checkpoint);
    expect(Array.from(await step('neighbor-sum') as Float64Array)).toEqual([1, 1, 1, 1, 0, 0, 1, 0, 0]);
    expect(Array.from(await step('pascal') as Float64Array)).toEqual([1, 2, 2, 2, 1, 1, 2, 1, 1]);
    expect(Array.from(seed)).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it('reduces exact sums even when the sum exceeds unsigned 64-bit storage', async () => {
    const largest = 18446744073709551557n;
    const seed = new BigUint64Array(9).fill(largest - 1n);
    const cross = await nextLatticeGeneration(seed, 3, largest, 'neighbor-sum', immediate.checkpoint);
    const pascal = await nextLatticeGeneration(seed, 3, largest, 'pascal', immediate.checkpoint);
    expect(Array.from(cross as BigUint64Array)).toEqual(Array(9).fill(largest - 5n));
    expect(Array.from(pascal as BigUint64Array)).toEqual(Array(9).fill(largest - 16n));
  });

  it('agrees with BigInt arithmetic on mixed unsigned 64-bit residues', async () => {
    const weights = [1n, 2n, 1n, 2n, 4n, 2n, 1n, 2n, 1n];
    for (const prime of [9007199254740881n, 18446744073709551557n]) {
      const inputs = BigUint64Array.from([0n, 1n, prime - 1n, prime / 2n, 2n ** 32n - 1n, 2n ** 32n, prime - 15n, 71n, prime / 3n]);
      const output = await nextLatticeGeneration(inputs, 3, prime, 'pascal', immediate.checkpoint) as BigUint64Array;
      const expected = Array.from(inputs, (_, i) => weights.reduce((sum, weight, cell) => {
        const x = (i % 3 + cell % 3 + 2) % 3;
        const y = (Math.floor(i / 3) + Math.floor(cell / 3) + 2) % 3;
        return sum + weight * inputs[y * 3 + x];
      }, 0n) % prime);
      expect(Array.from(output)).toEqual(expected);
    }
  });

  it('matches sequential evolution on cold and out-of-order seeks', async () => {
    const generations = [63, 26, 27, 24, 53, 1];
    for (const size of [32, 96] as const) {
      for (const rule of ['pascal', 'neighbor-sum'] as const) {
        const prime = rule === 'pascal' ? 3n : 7n;
        const settings = { size, rule, density: 13 };
        const random = randomSource(423);
        let grid: Float64Array = Float64Array.from({ length: size * size }, () => Number(random() < 0.13));
        const expected = new Map<number, Float32Array>();
        for (let generation = 1; generation <= 63; generation++) {
          grid = await nextLatticeGeneration(grid, size, prime, rule, immediate.checkpoint) as Float64Array;
          if (generations.includes(generation)) {
            const max = Math.max(1, ...grid);
            expected.set(generation, Float32Array.from(grid, cell => cell / max));
          }
        }
        for (const generation of generations) {
          const field = await latticeField(settings, prime, 423, generation, size, immediate);
          expect(field.values).toEqual(expected.get(generation));
        }
      }
    }
  });

  it('compares primes from the same random grid and caches pipelines by generation', async () => {
    const source = createSource('automaton', 'lattice');
    const otherPrime = { ...source, prime: '18446744073709551557' };
    const transform = createTransform('invert', 'invert');
    const start = await evaluatePipeline([source, transform], 64, 42, 0);
    const sameStart = await evaluatePipeline([otherPrime, transform], 64, 42, 0);
    const later = await evaluatePipeline([source, transform], 64, 42, 2);
    const otherLater = await evaluatePipeline([otherPrime, transform], 64, 42, 2);
    expect(start.field.values).toEqual(sameStart.field.values);
    expect(later.field.values).not.toEqual(start.field.values);
    expect(later.field.values).not.toEqual(otherLater.field.values);
    expect((await evaluatePipeline([source, transform], 64, 42, 2.1)).field).toBe(later.field);
    expect((await evaluatePipeline([source, transform], 64, 42, 0)).field).toBe(start.field);
    expect((await evaluatePipeline([source, transform], 64, 43, 0)).field.values).not.toEqual(start.field.values);
  });

  it('keeps the lattice fixed across output sizes and reports a uniform generation', async () => {
    const source = { ...createSource('automaton', 'lattice'), prime: '2', automaton: { rule: 'pascal', size: 32, density: 12 } } as const;
    const small = (await evaluatePipeline([source], 32, 123, 0.75)).field;
    const large = (await evaluatePipeline([source], 64, 123, 0.75)).field;
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
      expect(large.values[y * 64 + x]).toBe(small.values[Math.floor(y / 2) * 32 + Math.floor(x / 2)]);
    }
    const uniform = await evaluatePipeline([source], 32, 123, 4);
    expect(uniform.field.values.every(value => value === 0)).toBe(true);
    expect(uniform.notices.lattice).toContain('uniform');
    expect([0, 0.24, 0.25, 15.74, 15.75, 120].map(automatonGeneration)).toEqual([0, 0, 1, 62, 63, 63]);
  });

  it('cancels a long seek and exports presets with validated configuration and playhead', async () => {
    const source = { ...createSource('automaton', 'cancel'), automaton: { rule: 'pascal', size: 128, density: 12 } } as const;
    let checkpoints = 0;
    await expect(evaluatePipeline([source], 128, 99, 15.75, {
      checkpoint: async () => { if (++checkpoints > 6) throw new DOMException('Cancelled', 'AbortError'); },
    })).rejects.toMatchObject({ name: 'AbortError' });
    const final = await evaluatePipeline([source], 128, 99, 15.75);
    expect(final.field.values.some(value => value > 0)).toBe(true);
    expect((await evaluatePipeline([source], 128, 99, 120)).field).toBe(final.field);

    for (const id of ['pascal-mosaic', 'crosswind-contours']) {
      const preset = PRESETS.find(p => p.id === id)!.project;
      const saved = serializeProject(preset);
      expect(parseProject(JSON.parse(saved))).toEqual(preset);
      expect(() => parseProject(JSON.parse(saved.replace(/"density": \d+/, '"density": 1.5')))).toThrow('Invalid cellular automaton settings');
    }
  });
});
