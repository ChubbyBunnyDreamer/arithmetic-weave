import { bigBinomialResidue, bigBinomialValuation, bigFactorialValuation, inverse, pointNoise } from './math';
import { latticeField } from './automaton';
import { animatedParameter, automatonGeneration, isAnimated, type Relation, type SourceRelation } from './relations';

export type ScalarField = { values: Float32Array; size: number; discrete?: boolean };
export type Work = { checkpoint: (message?: string) => Promise<void> };
export const immediate: Work = { checkpoint: async () => {} };
const cache = new Map<string, ScalarField>();
const constantFields = new WeakMap<ScalarField, boolean>();
let bytes = 0;
const clamp = (v: number) => Math.max(0, Math.min(1, v));
function remember(key: string, field: ScalarField) {
  if (cache.has(key)) return;
  cache.set(key, field); bytes += field.values.byteLength + key.length * 2;
  while (bytes > 24 * 1024 * 1024 && cache.size > 1) {
    const first = cache.keys().next().value!, removed = cache.get(first)!;
    bytes -= removed.values.byteLength + first.length * 2; cache.delete(first);
  }
}
function cached(key: string) {
  const field = cache.get(key); if (field) { cache.delete(key); cache.set(key, field); } return field;
}
const fraction = (a: bigint, b: bigint) => b ? Number(a * 1000000000000n / b) / 1e12 : 0;
function smoothNoise(x: number, y: number, seed: number) {
  const a = Math.floor(x), b = Math.floor(y), u = x - a, v = y - b;
  const sx = u * u * (3 - 2 * u), sy = v * v * (3 - 2 * v);
  const top = pointNoise(a, b, seed) * (1 - sx) + pointNoise(a + 1, b, seed) * sx;
  const bottom = pointNoise(a, b + 1, seed) * (1 - sx) + pointNoise(a + 1, b + 1, seed) * sx;
  return clamp(0.5 + top * (1 - sy) + bottom * sy);
}

export function sample(field: ScalarField, u: number, v: number, wrap = false) {
  u = wrap ? ((u % 1) + 1) % 1 : clamp(u); v = wrap ? ((v % 1) + 1) % 1 : clamp(v);
  const x = u * (field.size - 1), y = v * (field.size - 1), i = Math.floor(x), j = Math.floor(y);
  const i1 = Math.min(field.size - 1, i + 1), j1 = Math.min(field.size - 1, j + 1), a = x - i, b = y - j;
  const top = field.values[j * field.size + i] * (1 - a) + field.values[j * field.size + i1] * a;
  const bottom = field.values[j1 * field.size + i] * (1 - a) + field.values[j1 * field.size + i1] * a;
  return top * (1 - b) + bottom * b;
}

async function sourceField(r: SourceRelation, size: number, seed: number, time: number, work: Work): Promise<ScalarField> {
  if (r.source === 'automaton') {
    const generation = automatonGeneration(time);
    const key = JSON.stringify(['automaton', size, seed, r.prime, r.automaton, generation]);
    const found = cached(key);
    if (found) return found;
    const field = await latticeField(r.automaton, BigInt(r.prime), seed, generation, size, work);
    remember(key, field);
    return field;
  }
  const frequency = animatedParameter(r, 'frequency', time), phase = animatedParameter(r, 'phase', time);
  const continuous = r.source === 'wave' || r.source === 'noise';
  const varying = continuous && [r.animations.frequency, r.animations.phase].some(isAnimated);
  const key = varying ? '' : JSON.stringify(['source', size, r.source, r.prime, r.mode, r.offset, r.step, r.axis, r.wave,
    continuous ? frequency : 0, continuous ? phase : 0, r.source === 'noise' ? seed : 0]);
  const found = key && cached(key); if (found) return found;
  const values = new Float32Array(size * size), p = BigInt(r.prime), offset = BigInt(r.offset), step = BigInt(r.step);
  const raw: bigint[] = []; let max = 1n;
  const domain = continuous ? [] : Array.from({ length: 2 * size - 1 }, (_, index) => offset + step * BigInt(index));
  const wave = r.wave === 'sine' ? Math.sin : Math.cos;
  // A row recurrence tracks units and p-exponents separately, including zero residues.
  // Its cost depends on grid detail, not the magnitude of p or the domain offset.
  const inverses = r.source === 'binomial' && r.axis === 'y' && r.mode === 'residue'
    ? Array.from({ length: size }, (_, i) => { let d = BigInt(i || 1); while (d % p === 0n) d /= p; return inverse(d, p); }) : [];
  for (let j = 0; j < size; j++) {
    if (j % 8 === 0) await work.checkpoint(`Computing ${r.name}`);
    const domainY = domain[j]; let unit = 1n, exponent = 0n;
    for (let i = 0; i < size; i++) {
      const at = j * size + i;
      if (r.source === 'wave') {
        const u = i / (size - 1), v = j / (size - 1);
        const coordinate = r.axis === 'x' ? u : r.axis === 'sum' ? u + v : v;
        values[at] = (1 + wave(2 * Math.PI * (frequency * coordinate + phase))) / 2; continue;
      }
      if (r.source === 'noise') { values[at] = smoothNoise((r.axis === 'y' ? 0 : i / (size - 1) * frequency) + phase, (r.axis === 'x' ? 0 : j / (size - 1) * frequency) + phase * 0.73, seed); continue; }
      const n = domain[r.axis === 'x' ? i : r.axis === 'sum' ? i + j : j];
      let value = 0n;
      if (r.source === 'binomial') {
        if (r.axis === 'y') {
          if (i > 0) {
            let numerator = domainY + BigInt(i), denominator = BigInt(i);
            while (numerator % p === 0n) { numerator /= p; exponent++; }
            while (denominator % p === 0n) { denominator /= p; exponent--; }
            if (r.mode === 'residue') unit = unit * (numerator % p) % p * inverses[i] % p;
          }
          value = r.mode === 'valuation' ? exponent : exponent > 0n ? 0n : unit;
        } else value = r.mode === 'valuation' ? bigBinomialValuation(n + BigInt(i), BigInt(i), p) : bigBinomialResidue(n + BigInt(i), BigInt(i), p);
      } else if (r.source === 'factorial') value = bigFactorialValuation(n, p);
      else if (r.source === 'integer') {
        let integer = n + 1n;
        if (r.mode === 'residue') value = integer % p;
        else while (integer % p === 0n) { value++; integer /= p; }
      } else { let digits = n; while (digits) { value += digits % p; digits /= p; } }
      raw[at] = value; if (value > max) max = value;
    }
  }
  if (r.source !== 'wave' && r.source !== 'noise') {
    const denominator = (r.source === 'binomial' || r.source === 'integer') && r.mode === 'residue' ? p - 1n : max;
    for (let i = 0; i < values.length; i++) values[i] = fraction(raw[i], denominator);
  }
  const result = { values, size }; if (key) remember(key, result); return result;
}

export function combineValue(a: number, b: number, operation: SourceRelation['combine'], amount: number) {
  if (operation === 'add') return clamp(a + b * amount);
  const target = operation === 'multiply' ? a * b : operation === 'difference' ? Math.abs(a - b) : operation === 'minimum' ? Math.min(a, b) : operation === 'maximum' ? Math.max(a, b) : operation === 'mask' ? a * (b >= 0.5 ? 1 : 0) : b;
  return clamp(a * (1 - amount) + target * amount);
}

export async function evaluatePipeline(relations: Relation[], size: number, seed: number, time = 0, work: Work = immediate): Promise<{ field: ScalarField; notices: Record<string, string> }> {
  let field: ScalarField | null = null, prefix = `${size}:${seed}`, notices: Record<string, string> = {};
  for (const r of relations) {
    if (!r.enabled) continue;
    await work.checkpoint(`Evaluating ${r.name}`);
    if (prefix) {
      if (Object.values(r.animations).some(isAnimated)) prefix = '';
      else {
        prefix += JSON.stringify(r);
        if (r.kind === 'source' && r.source === 'automaton') prefix += `:${automatonGeneration(time)}`;
      }
    }
    const found = prefix && cached(prefix);
    if (r.kind === 'source') {
      const source = await sourceField(r, size, seed, time, work);
      let constant = constantFields.get(source);
      if (constant === undefined) {
        constant = source.values.every(v => v === source.values[0]);
        constantFields.set(source, constant);
      }
      if (constant) notices[r.id] = r.source === 'automaton'
        ? 'This generation is uniform. Try another generation, prime, or starting density.'
        : 'Constant in this domain. Try a different Offset, Step, or axis.';
      if (found) { field = found; continue; }
      if (!field) field = source;
      else {
        const a: Float32Array = field.values, values = new Float32Array(size * size), amount = animatedParameter(r, 'amount', time);
        for (let j = 0; j < size; j++) {
          if (j % 16 === 0) await work.checkpoint();
          for (let i = 0; i < size; i++) { const k = j * size + i; values[k] = combineValue(a[k], source.values[k], r.combine, amount); }
        }
        field = { values, size };
      }
    } else {
      if (!field) { notices[r.id] = 'Add an enabled source above this transform.'; continue; }
      if (found) { field = found; continue; }
      const previous: ScalarField = field, values = new Float32Array(size * size), amount = animatedParameter(r, 'value', time), secondary = animatedParameter(r, 'secondary', time);
      for (let j = 0; j < size; j++) {
        if (j % 16 === 0) await work.checkpoint();
        for (let i = 0; i < size; i++) {
          const k = j * size + i, a = previous.values[k]; let u = i / (size - 1), v = j / (size - 1), wrap = false;
          switch (r.transform) {
            case 'invert': values[k] = a * (1 - amount) + (1 - a) * amount; continue;
            case 'contrast': values[k] = Math.pow(a, 1 / amount); continue;
            case 'quantize': values[k] = Math.round(a * (amount - 1)) / (amount - 1); continue;
            case 'threshold': values[k] = a >= amount ? 1 : 0; continue;
            case 'translate': u -= amount; v -= secondary; wrap = true; break;
            case 'rotate': { const angle = amount * Math.PI / 180, x = u - 0.5, y = v - 0.5; u = 0.5 + x * Math.cos(angle) - y * Math.sin(angle); v = 0.5 + x * Math.sin(angle) + y * Math.cos(angle); break; }
            case 'scale': u = (u - 0.5) / amount + 0.5; v = (v - 0.5) / amount + 0.5; break;
            case 'mirror': if (amount) { u = 1 - Math.abs(2 * u - 1); v = 1 - Math.abs(2 * v - 1); } break;
            case 'repeat': u *= amount; v *= amount; wrap = true; break;
            case 'twist': { const x = u - 0.5, y = v - 0.5, angle = amount * Math.hypot(x, y) * 3; u = 0.5 + x * Math.cos(angle) - y * Math.sin(angle); v = 0.5 + x * Math.sin(angle) + y * Math.cos(angle); break; }
          }
          values[k] = sample(previous, u, v, wrap);
        }
      }
      field = { values, size };
    }
    if (prefix) remember(prefix, field);
  }
  return { field: field ?? { values: new Float32Array(size * size), size }, notices };
}
