import { primeValue, uint64 } from './primes';
import { AUTOMATON_RULES, COMBINATIONS, createSource, LATTICE_SIZES, parameterRange, SOURCES, TRANSFORMS, type Relation, type SourceRelation } from './relations';
export { createSource, createTransform } from './relations';
export type { Relation, SourceRelation, TransformRelation, Animation } from './relations';

// A convenient first page, never a whitelist.
export const PRIMES = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31] as const;
export const PALETTES = [
  { id: 'lichen', name: 'Lichen & gold', colors: ['#244e48', '#66a58c', '#bdc999', '#f0d6a0'] },
  { id: 'copper', name: 'Burnished copper', colors: ['#472f41', '#ab6557', '#e8a57a', '#f7d3a0'] },
  { id: 'lagoon', name: 'Deep lagoon', colors: ['#16384a', '#277e91', '#7ecfc5', '#deefd3'] },
  { id: 'orchid', name: 'Electric orchid', colors: ['#38385c', '#8666ba', '#d99fca', '#f2d5bb'] },
  { id: 'ember', name: 'Solar ember', colors: ['#7e293a', '#da6741', '#efa745', '#ffebb0'] },
  { id: 'chalk', name: 'Chalk & graphite', colors: ['#4b565a', '#8a9696', '#c2c8ba', '#f2eee0'] },
  { id: 'ultramarine', name: 'Ultramarine', colors: ['#182d69', '#4169cf', '#a7baf0', '#f0e7d2'] },
  { id: 'rose', name: 'Rose garden', colors: ['#533647', '#a35e81', '#dc9a9b', '#f4d4b0'] },
];

export type Layer = {
  id: string; name: string; visible: boolean; relations: Relation[]; displacement: number;
  style: 'threads' | 'mosaic' | 'contours';
  projection: 'rosette' | 'plane' | 'spiral'; colors: string[]; palette: string;
  opacity: number; blend: 'source-over' | 'multiply' | 'screen' | 'difference';
  detail: number; lineWidth: number; contrast: number; threshold: number;
  rotation: number; scale: number; twist: number; warp: number; symmetry: number;
  mirror: boolean; jitter: number; turns: number; contours: number;
};
export type ProjectV2 = {
  version: 2; name: string; seed: number; background: string;
  aspect: 'square' | 'portrait' | 'landscape'; layers: Layer[];
  motion: { rotate: boolean; twist: boolean; speed: number; amplitude: number; time: number };
};
export type Project = ProjectV2;
export type Locks = { structure: boolean; geometry: boolean; colors: boolean };
export const CREATION_ANIMATION_SECONDS = 1.5;
export type CreationAnimation = { seed: number; token: number };

export function createLayer(id: string = crypto.randomUUID()): Layer {
  return {
    id, name: 'Prime weave', visible: true, relations: [createSource('binomial', `${id}-source`)], displacement: 0,
    style: 'threads', projection: 'rosette', colors: [...PALETTES[0].colors], palette: 'lichen',
    opacity: 0.9, blend: 'screen', detail: 128, lineWidth: 0.65, contrast: 1.15,
    threshold: 0.03, rotation: 0, scale: 1, twist: 0.45, warp: 0.5,
    symmetry: 8, mirror: true, jitter: 0.05, turns: 2.4, contours: 7,
  };
}

const plain = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const color = (v: unknown) => typeof v === 'string' && /^#[\da-f]{6}$/i.test(v);
function requireThat(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message); }
function numberIn(v: unknown, min: number, max: number) { return typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max; }

function parseRelation(raw: unknown): Relation {
  requireThat(plain(raw), 'Invalid relation.');
  requireThat(typeof raw.id === 'string' && raw.id.length > 0 && raw.id.length <= 160, 'Invalid relation ID.');
  requireThat(typeof raw.name === 'string' && raw.name.trim().length > 0 && raw.name.length <= 80, 'Invalid relation name.');
  requireThat(typeof raw.enabled === 'boolean' && typeof raw.locked === 'boolean' && plain(raw.animations), 'Invalid relation switches.');
  let r: Relation;
  const base = { id: raw.id, name: raw.name, enabled: raw.enabled, locked: raw.locked, animations: {} };
  if (raw.kind === 'source') {
    const source = SOURCES.find(s => s.value === raw.source)?.value;
    requireThat(source && COMBINATIONS.includes(raw.combine as never), 'Invalid source or combination.');
    primeValue(raw.prime); uint64(raw.offset, 'Offset'); requireThat(uint64(raw.step, 'Step') > 0n, 'Step must be positive.');
    requireThat(['valuation', 'residue'].includes(raw.mode as string) && ['x', 'y', 'sum'].includes(raw.axis as string) && ['sine', 'cosine'].includes(raw.wave as string), 'Invalid source mode.');
    requireThat(numberIn(raw.amount, 0, 1) && numberIn(raw.frequency, 0.1, 30) && numberIn(raw.phase, -2, 2), 'Invalid source parameters.');
    const fields: Omit<SourceRelation, 'source' | 'automaton'> = {
      ...base, kind: 'source', combine: raw.combine as never, prime: raw.prime as string, offset: raw.offset as string,
      step: raw.step as string, mode: raw.mode as never, axis: raw.axis as never, wave: raw.wave as never,
      amount: raw.amount as number, frequency: raw.frequency as number, phase: raw.phase as number,
    };
    if (source === 'automaton') {
      const settings = raw.automaton;
      requireThat(plain(settings), 'Missing cellular automaton settings.');
      const rule = AUTOMATON_RULES.find(option => option.value === settings.rule)?.value;
      const size = LATTICE_SIZES.find(option => option === settings.size);
      requireThat(rule && size && numberIn(settings.density, 1, 50) && Number.isInteger(settings.density), 'Invalid cellular automaton settings.');
      r = { ...fields, source, mode: 'residue', automaton: { rule, size, density: settings.density as number } };
    } else r = { ...fields, source };
  } else {
    requireThat(raw.kind === 'transform' && TRANSFORMS.includes(raw.transform as never), 'Invalid transform.');
    r = { ...base, kind: 'transform', transform: raw.transform as never, value: raw.value as number, secondary: raw.secondary as number };
    const [min, max] = parameterRange(r, 'value');
    requireThat(numberIn(raw.value, min, max) && numberIn(raw.secondary, -1, 1), 'Invalid transform parameters.');
    if (['quantize', 'repeat', 'mirror'].includes(r.transform)) requireThat(Number.isInteger(r.value), 'This transform requires an integer.');
  }
  for (const [key, a] of Object.entries(raw.animations)) {
    const allowed = r.kind === 'source' ? ['amount', 'frequency', 'phase'] : ['quantize', 'repeat', 'mirror'].includes(r.transform) ? [] : ['value', ...(r.transform === 'translate' ? ['secondary'] : [])];
    requireThat(allowed.includes(key) && plain(a) && typeof a.enabled === 'boolean' && numberIn(a.amplitude, 0, 360) && numberIn(a.period, 0.5, 120) && numberIn(a.phase, 0, 1), 'Invalid relation animation.');
    r.animations[key] = { enabled: a.enabled as boolean, amplitude: a.amplitude as number, period: a.period as number, phase: a.phase as number };
  }
  return r;
}

/** Import only the documented data shape; never merge arbitrary imported properties. */
export function parseProject(input: unknown): Project {
  requireThat(plain(input), 'This file does not contain an Arithmetic Weave project.');
  requireThat(input.version === 1 || input.version === 2, 'Unsupported project version. Please use a version 1 or 2 project.');
  requireThat(typeof input.name === 'string' && input.name.trim().length > 0 && input.name.length <= 80, 'The project name must contain 1–80 characters.');
  requireThat(numberIn(input.seed, 0, 4294967295) && Number.isInteger(input.seed), 'The project seed must be a 32-bit nonnegative integer.');
  requireThat(color(input.background), 'Invalid background color.');
  requireThat(['square', 'portrait', 'landscape'].includes(input.aspect as string), 'Invalid artboard format.');
  requireThat(Array.isArray(input.layers) && input.layers.length >= 1, 'A project must contain at least one layer.');
  const ids = new Set<string>();
  const layers = input.layers.map((raw): Layer => {
    requireThat(plain(raw), 'Invalid layer.');
    requireThat(typeof raw.id === 'string' && raw.id.length > 0 && raw.id.length <= 80 && !ids.has(raw.id), 'Layer IDs must be unique.'); ids.add(raw.id);
    requireThat(typeof raw.name === 'string' && raw.name.length > 0 && raw.name.length <= 60, 'Invalid layer name.');
    requireThat(typeof raw.visible === 'boolean' && typeof raw.mirror === 'boolean', 'Invalid layer switches.');

    requireThat(['threads', 'mosaic', 'contours'].includes(raw.style as string), 'Invalid drawing style.');
    requireThat(['plane', 'rosette', 'spiral'].includes(raw.projection as string), 'Invalid projection.');
    requireThat(['source-over', 'multiply', 'screen', 'difference'].includes(raw.blend as string), 'Invalid blend mode.');
    requireThat(Array.isArray(raw.colors) && raw.colors.length === 4 && raw.colors.every(color), 'A palette must have four hexadecimal colors.');
    requireThat(typeof raw.palette === 'string' && (raw.palette === 'custom' || PALETTES.some(p => p.id === raw.palette)), 'Invalid palette.');
    const ranges: Record<string, [number, number]> = { opacity: [0, 1], detail: [32, 256], lineWidth: [0.15, 3], contrast: [0.25, 3], threshold: [0, 0.95], rotation: [-180, 180], scale: [0.3, 1.5], twist: [-6, 6], warp: [0, 2], symmetry: [1, 24], jitter: [0, 1], turns: [0.5, 6], contours: [2, 16] };
    for (const [key, [min, max]] of Object.entries(ranges)) requireThat(numberIn(raw[key], min, max), `Invalid layer setting: ${key}.`);
    for (const key of ['detail', 'symmetry', 'contours']) requireThat(Number.isInteger(raw[key]), `${key} must be an integer.`);
    const result = createLayer(raw.id as string) as unknown as Record<string, unknown>;
    for (const key of Object.keys(result)) {
      if (key === 'relations' || key === 'displacement') continue;
      result[key] = key === 'colors' ? [...raw.colors] : raw[key];
    }
    if (input.version === 1) {
      requireThat(typeof raw.prime === 'number' && Number.isSafeInteger(raw.prime), 'Invalid legacy prime.');
      primeValue(String(raw.prime));
      requireThat(['valuation', 'residue'].includes(raw.mode as string), 'Invalid mathematical mode.');
      result.relations = [{ ...createSource('binomial', `${raw.id}-source`), prime: String(raw.prime), mode: raw.mode }];
      result.displacement = 0;
    } else {
      requireThat(Array.isArray(raw.relations), 'Invalid relation list.');
      result.relations = raw.relations.map(parseRelation);
      const relationIds = (result.relations as Relation[]).map(r => r.id);
      requireThat(new Set(relationIds).size === relationIds.length, 'Relation IDs must be unique within a layer.');
      requireThat(numberIn(raw.displacement, 0, 0.5), 'Invalid field displacement.');
      result.displacement = raw.displacement;
    }
    return result as unknown as Layer;
  });
  const motion = input.motion;
  requireThat(plain(motion) && typeof motion.rotate === 'boolean' && typeof motion.twist === 'boolean' && numberIn(motion.speed, 1, 30) && numberIn(motion.amplitude, 0, 2) && numberIn(motion.time, 0, 1e9), 'Invalid animation settings.');
  return { version: 2, name: input.name as string, seed: input.seed as number, background: input.background as string, aspect: input.aspect as Project['aspect'], layers, motion: { rotate: motion.rotate as boolean, twist: motion.twist as boolean, speed: motion.speed as number, amplitude: motion.amplitude as number, time: motion.time as number } };
}

export function serializeProject(project: Project) { return JSON.stringify(project, null, 2); }
export function dimensions(aspect: Project['aspect'], longest: number): [number, number] {
  return aspect === 'landscape' ? [longest, Math.round(longest * 3 / 4)] : aspect === 'portrait' ? [Math.round(longest * 3 / 4), longest] : [longest, longest];
}
