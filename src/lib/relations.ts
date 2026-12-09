export const SOURCES = [
  { value: 'binomial', label: 'Binomial field', description: 'The hidden lattice of Pascal’s triangle.' },
  { value: 'factorial', label: 'Factorial field', description: 'Repeated prime factors in a factorial.' },
  { value: 'integer', label: 'Integer field', description: 'Divisibility and modular rhythms of integers.' },
  { value: 'digits', label: 'Digit sum', description: 'Number-system digits become a texture.' },
  { value: 'wave', label: 'Wave', description: 'Sine and cosine interference.' },
  { value: 'noise', label: 'Seeded noise', description: 'Smooth, repeatable organic variation.' },
  { value: 'automaton', label: 'Cellular automaton', description: 'Evolve a seeded lattice with neighboring cells and prime remainders.' },
] as const;
export const AUTOMATON_RULES = [
  { value: 'pascal', label: 'Pascal weights' },
  { value: 'neighbor-sum', label: 'Neighbor sum' },
] as const;
export const LATTICE_SIZES = [32, 64, 96, 128] as const;
export type AutomatonSettings = {
  rule: typeof AUTOMATON_RULES[number]['value'];
  size: typeof LATTICE_SIZES[number];
  density: number;
};
export const AUTOMATON_GENERATIONS_PER_SECOND = 4;
export const LAST_AUTOMATON_GENERATION = 63;
export const TRANSFORMS = ['invert', 'contrast', 'quantize', 'threshold', 'translate', 'rotate', 'scale', 'mirror', 'repeat', 'twist'] as const;
export const COMBINATIONS = ['add', 'multiply', 'mix', 'difference', 'minimum', 'maximum', 'mask'] as const;
export type Animation = { enabled: boolean; amplitude: number; period: number; phase: number };
type Base = { id: string; name: string; enabled: boolean; locked: boolean; animations: Record<string, Animation> };
type SourceType = typeof SOURCES[number]['value'];
type SourceFields = Base & {
  kind: 'source'; combine: typeof COMBINATIONS[number]; amount: number;
  prime: string; mode: 'valuation' | 'residue'; offset: string; step: string; axis: 'x' | 'y' | 'sum';
  frequency: number; phase: number; wave: 'sine' | 'cosine';
};
export type AutomatonSource = SourceFields & { source: 'automaton'; automaton: AutomatonSettings };
export type SourceRelation = AutomatonSource | (SourceFields & { source: Exclude<SourceType, 'automaton'>; automaton?: never });
export type TransformRelation = Base & { kind: 'transform'; transform: typeof TRANSFORMS[number]; value: number; secondary: number };
export type Relation = SourceRelation | TransformRelation;

export function createSource(source: 'automaton', id?: string): AutomatonSource;
export function createSource(source?: SourceType, id?: string): SourceRelation;
export function createSource(source: SourceType = 'binomial', id: string = crypto.randomUUID()): SourceRelation {
  const fields: SourceFields = {
    id, name: SOURCES.find(s => s.value === source)!.label, enabled: true, locked: false, animations: {},
    kind: 'source', combine: 'mix', amount: 0.5, prime: '3', mode: 'valuation', offset: '0',
    step: '1', axis: source === 'noise' ? 'sum' : 'y', frequency: 4, phase: 0, wave: 'sine',
  };
  return source === 'automaton'
    ? { ...fields, source, mode: 'residue', automaton: { rule: 'pascal', size: 64, density: 12 } }
    : { ...fields, source };
}
export function createTransform(transform: TransformRelation['transform'] = 'twist', id: string = crypto.randomUUID()): TransformRelation {
  const defaults = { invert: 1, contrast: 1.5, quantize: 6, threshold: 0.5, translate: 0.1, rotate: 30, scale: 1.3, mirror: 1, repeat: 3, twist: 1 };
  return { id, name: title(transform), enabled: true, locked: false, animations: {}, kind: 'transform', transform, value: defaults[transform], secondary: 0 };
}
export function title(value: string) { return value.charAt(0).toUpperCase() + value.slice(1); }
export function parameterRange(r: Relation, key: string): [number, number, number] {
  if (r.kind === 'source') return key === 'amount' ? [0, 1, 0.01] : key === 'frequency' ? [0.1, 30, 0.1] : [-2, 2, 0.01];
  const ranges: Record<TransformRelation['transform'], [number, number, number]> = { invert: [0, 1, 0.01], contrast: [0.1, 5, 0.05], quantize: [2, 32, 1], threshold: [0, 1, 0.01], translate: [-1, 1, 0.01], rotate: [-180, 180, 1], scale: [0.1, 5, 0.05], mirror: [0, 1, 1], repeat: [1, 16, 1], twist: [-6, 6, 0.05] };
  return key === 'secondary' ? [-1, 1, 0.01] : ranges[r.transform];
}
export function animatedParameter(r: Relation, key: string, time: number): number {
  const value = (r as unknown as Record<string, number>)[key], animation = r.animations[key];
  if (!animation?.enabled) return value;
  const [min, max] = parameterRange(r, key);
  return Math.max(min, Math.min(max, value + animation.amplitude * Math.sin(2 * Math.PI * (time / animation.period + animation.phase))));
}
export function isAnimated(animation: Animation | undefined) {
  return !!animation?.enabled && animation.amplitude > 0;
}

export function hasRelationAnimation(relations: Relation[]) {
  return relations.some(r => r.enabled && Object.values(r.animations).some(animation => animation.enabled));
}

export function hasAutomaton(relations: Relation[]) {
  return relations.some(r => r.enabled && r.kind === 'source' && r.source === 'automaton');
}

export function automatonGeneration(time: number) {
  return Math.min(LAST_AUTOMATON_GENERATION, Math.max(0, Math.floor(time * AUTOMATON_GENERATIONS_PER_SECOND)));
}
