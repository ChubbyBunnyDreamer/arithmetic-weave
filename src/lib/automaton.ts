import { randomSource } from './math';
import type { ScalarField, Work } from './pipeline';
import type { AutomatonSettings } from './relations';

type WideCells = { low: Uint32Array; high: Uint32Array };
type Cells = Float64Array | WideCells;
type CellSum = (grid: ArrayLike<number>, left: number, x: number, right: number, above: number, row: number, below: number) => number;
type Pass = (grid: Cells, next: Cells, offset: number) => Promise<void>;

const wordBase = 2 ** 32;
const maxSingleNumberPrime = BigInt(Math.floor(Number.MAX_SAFE_INTEGER / 16) + 1);
const snapshotInterval = 8;
const snapshotBudget = 8 * 1024 * 1024;
const snapshots = new Map<string, Cells>();
let snapshotBytes = 0;

const byteLength = (cells: Cells) => cells instanceof Float64Array ? cells.byteLength : 2 * cells.low.byteLength;
function remember(key: string, cells: Cells) {
  if (snapshots.has(key)) return;
  snapshots.set(key, cells);
  snapshotBytes += byteLength(cells);
  while (snapshotBytes > snapshotBudget) {
    const oldest = snapshots.keys().next().value!;
    snapshotBytes -= byteLength(snapshots.get(oldest)!);
    snapshots.delete(oldest);
  }
}

const cellSums: Record<AutomatonSettings['rule'], CellSum> = {
  pascal: (cells, left, x, right, above, row, below) =>
    cells[above + left] + 2 * cells[above + x] + cells[above + right] +
    2 * cells[row + left] + 4 * cells[row + x] + 2 * cells[row + right] +
    cells[below + left] + 2 * cells[below + x] + cells[below + right],
  'neighbor-sum': (cells, left, x, right, above, row, below) =>
    cells[above + x] + cells[row + left] + cells[row + x] + cells[row + right] + cells[below + x],
};

function makePass(side: number, prime: bigint, rule: AutomatonSettings['rule'], checkpoint: Work['checkpoint']): Pass {
  const sum = cellSums[rule];
  const modulus = Number(prime);
  const modulusLow = Number(prime & 0xffffffffn), modulusHigh = Number(prime >> 32n);
  const modulusInWords = modulusHigh + modulusLow / wordBase;
  const horizontal = prime <= maxSingleNumberPrime && rule === 'pascal' ? new Float64Array(side * side) : null;

  return async (grid, next, offset) => {
    const left = new Uint16Array(side), right = new Uint16Array(side);
    for (let x = 0; x < side; x++) {
      left[x] = x < offset ? x + side - offset : x - offset;
      right[x] = x + offset >= side ? x + offset - side : x + offset;
    }
    if (grid instanceof Float64Array && next instanceof Float64Array) {
      if (horizontal) {
        // The Pascal stencil factors into one horizontal and one vertical pass.
        for (let y = 0; y < side; y++) {
          if (y % 16 === 0) await checkpoint();
          const row = y * side;
          for (let x = 0; x < side; x++) horizontal[row + x] = grid[row + left[x]] + 2 * grid[row + x] + grid[row + right[x]];
        }
        for (let y = 0; y < side; y++) {
          if (y % 16 === 0) await checkpoint();
          const above = left[y] * side, row = y * side, below = right[y] * side;
          for (let x = 0; x < side; x++) next[row + x] = (horizontal[above + x] + 2 * horizontal[row + x] + horizontal[below + x]) % modulus;
        }
      } else {
        for (let y = 0; y < side; y++) {
          if (y % 16 === 0) await checkpoint();
          const above = left[y] * side, row = y * side, below = right[y] * side;
          for (let x = 0; x < side; x++) {
            next[row + x] = (grid[above + x] + grid[row + left[x]] + grid[row + x] + grid[row + right[x]] + grid[below + x]) % modulus;
          }
        }
      }
    } else if (!(grid instanceof Float64Array) && !(next instanceof Float64Array)) {
      const { high, low } = grid;
      const { high: nextHigh, low: nextLow } = next;
      // Each word sum is at most 16 × (2³² − 1). The rounded division only estimates
      // the quotient. Word arithmetic corrects it exactly at either boundary.
      for (let y = 0; y < side; y++) {
        if (y % 8 === 0) await checkpoint();
        const above = left[y] * side, row = y * side, below = right[y] * side;
        for (let x = 0; x < side; x++) {
          const leftX = left[x], rightX = right[x];
          const highSum = sum(high, leftX, x, rightX, above, row, below);
          const lowSum = sum(low, leftX, x, rightX, above, row, below);
          const quotient = Math.floor((highSum + lowSum / wordBase) / modulusInWords);
          let lowWord = lowSum - quotient * modulusLow;
          let highWord = highSum - quotient * modulusHigh + Math.floor(lowWord / wordBase);
          lowWord >>>= 0;
          if (highWord < 0) {
            lowWord += modulusLow;
            highWord += modulusHigh + Math.floor(lowWord / wordBase);
          } else if (highWord > modulusHigh || (highWord === modulusHigh && lowWord >= modulusLow)) {
            lowWord -= modulusLow;
            highWord -= modulusHigh - Math.floor(lowWord / wordBase);
          }
          nextLow[row + x] = lowWord;
          nextHigh[row + x] = highWord;
        }
      }
    }
    await checkpoint();
  };
}

function allocate(size: number, wide: boolean): Cells {
  return wide ? { low: new Uint32Array(size), high: new Uint32Array(size) } : new Float64Array(size);
}

export async function nextLatticeGeneration(grid: Float64Array | BigUint64Array, side: number, prime: bigint, rule: AutomatonSettings['rule'], checkpoint: Work['checkpoint']): Promise<Float64Array | BigUint64Array> {
  const wide = prime > maxSingleNumberPrime;
  const cells = allocate(grid.length, wide), next = allocate(grid.length, wide);
  for (let i = 0; i < grid.length; i++) {
    if (cells instanceof Float64Array) cells[i] = Number(grid[i]);
    else {
      const value = BigInt(grid[i]);
      cells.low[i] = Number(value & 0xffffffffn);
      cells.high[i] = Number(value >> 32n);
    }
  }
  await makePass(side, prime, rule, checkpoint)(cells, next, 1);
  if (next instanceof Float64Array && grid instanceof Float64Array) return next;
  return BigUint64Array.from({ length: grid.length }, (_, i) => next instanceof Float64Array
    ? BigInt(next[i]) : (BigInt(next.high[i]) << 32n) | BigInt(next.low[i]));
}

function passCount(delta: number, prime: number) {
  let count = 0;
  while (delta > 0) {
    count += delta % prime;
    delta = Math.floor(delta / prime);
  }
  return count;
}

export async function latticeField(settings: AutomatonSettings, prime: bigint, seed: number, generation: number, size: number, work: Work): Promise<ScalarField> {
  const { size: side, density, rule } = settings;
  const recipe = JSON.stringify([side, density, rule, prime.toString(), seed]);
  await work.checkpoint(`Evolving lattice to generation ${generation}`);
  const radix = Math.min(Number(prime), Math.max(2, generation + 1));
  const wide = prime > maxSingleNumberPrime;
  let grid: Cells | undefined;
  let step = 0, bestCost = passCount(generation, radix);
  for (let candidate = generation; candidate >= 0; candidate--) {
    const cost = passCount(generation - candidate, radix);
    if (grid ? cost >= bestCost : cost > bestCost) continue;
    const key = `${recipe}:${candidate}`;
    const cached = snapshots.get(key);
    if (!cached) continue;
    snapshots.delete(key);
    snapshots.set(key, cached);
    grid = cached;
    step = candidate;
    bestCost = cost;
    if (cost <= 1) break;
  }
  if (!grid) {
    const random = randomSource(seed);
    grid = allocate(side * side, wide);
    const initial = grid instanceof Float64Array ? grid : grid.low;
    for (let i = 0; i < initial.length; i++) initial[i] = Number(random() < density / 100);
    remember(`${recipe}:0`, grid);
  }

  if (step < generation) {
    const pass = makePass(side, prime, rule, work.checkpoint);
    let spare: Cells | undefined;
    let retained = true;
    // In characteristic p, applying the stencil p times is one stencil with
    // all offsets multiplied by p. Use the base-p digits of the remaining steps.
    for (let delta = generation - step, stride = 1; delta > 0; delta = Math.floor(delta / radix), stride *= radix) {
      for (let digit = delta % radix; digit > 0; digit--) {
        const next = spare ?? allocate(side * side, wide);
        await pass(grid, next, stride % side);
        step += stride;
        spare = retained ? undefined : grid;
        grid = next;
        retained = step === generation || step % snapshotInterval === 0;
        if (retained) remember(`${recipe}:${step}`, grid);
      }
    }
  }

  const cells = grid;
  const valueAt = cells instanceof Float64Array
    ? (index: number) => cells[index]
    : (index: number) => cells.high[index] * wordBase + cells.low[index];
  let max = 0;
  for (let i = 0; i < side * side; i++) max = Math.max(max, valueAt(i));
  const values = new Float32Array(size * size);
  const denominator = max || 1;
  const axes = Uint16Array.from({ length: size }, (_, i) => Math.floor((i + 0.5) * side / size));
  for (let y = 0; y < size; y++) {
    if (y % 16 === 0) await work.checkpoint();
    const row = axes[y] * side;
    for (let x = 0; x < size; x++) values[y * size + x] = valueAt(row + axes[x]) / denominator;
  }
  return { values, size, discrete: true };
}
