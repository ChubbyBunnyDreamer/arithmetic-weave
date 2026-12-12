import { createLayer, PALETTES, type Layer, type Project } from './model';
import { randomSource } from './math';
import { createSource, createTransform, parameterRange } from './relations';
import type { Locks } from './model';

function layer(id: string, overrides: Partial<Layer> & { prime?: number; mode?: 'valuation' | 'residue' } = {}): Layer {
  const { prime = 3, mode = 'valuation', ...visual } = overrides;
  return { ...createLayer(id), ...visual, relations: [{ ...createSource('binomial', `${id}-source`), prime: String(prime), mode }] };
}
function palette(id: string) { const p = PALETTES.find(p => p.id === id)!; return { palette: id, colors: [...p.colors] }; }
function project(name: string, seed: number, layers: Layer[], background = '#111b1b'): Project {
  return { version: 2, name, seed, background, aspect: 'square', layers, motion: { rotate: false, twist: true, speed: 5, amplitude: 0.35, time: 0 } };
}

export const PRESETS = [
  { id: 'verdant', category: 'ROSETTE', description: 'Botanical symmetry, woven from the rhythms of two primes.', project: project('Verdant resonance', 271828, [
    layer('verdant-a', { name: 'Lichen filaments', prime: 3, detail: 160, symmetry: 12, warp: 0.85, twist: 0.8, lineWidth: 0.65 }),
    layer('verdant-b', { name: 'Golden undertone', prime: 2, style: 'contours', ...palette('copper'), opacity: 0.38, scale: 0.91, symmetry: 12, rotation: 15, twist: -0.5, contours: 5, detail: 128, lineWidth: 0.5 }),
  ]) },
  { id: 'tidal', category: 'SPIRAL', description: 'A slow, oceanic spiral of turquoise and ivory threads.', project: project('Tidal memory', 314159, [
    layer('tidal-a', { name: 'Tidal threads', projection: 'spiral', prime: 5, mode: 'residue', ...palette('lagoon'), turns: 2.8, detail: 176, lineWidth: 0.75, symmetry: 5, warp: 0.45, twist: -0.2, threshold: 0.08 }),
  ], '#0c171e') },
  { id: 'jacquard', category: 'TEXTILE', description: 'A geometric jacquard with a warm, almost tactile grain.', project: project('Copper jacquard', 161803, [
    layer('jacquard-a', { name: 'Copper lattice', projection: 'plane', style: 'mosaic', prime: 3, mode: 'residue', ...palette('copper'), detail: 160, warp: 0.12, jitter: 0.22, twist: 0, mirror: true, threshold: 0.05, scale: 0.95 }),
    layer('jacquard-b', { name: 'Fine warp', projection: 'plane', prime: 2, ...palette('lichen'), opacity: 0.26, detail: 128, rotation: 0, twist: 0, warp: 0.15, lineWidth: 0.5, scale: 0.95 }),
  ], '#20161a') },
  { id: 'nocturne', category: 'CONTOUR', description: 'An intricate topography of violet, rose, and quiet light.', project: project('Orchid nocturne', 577215, [
    layer('nocturne-a', { name: 'Orchid contours', prime: 7, mode: 'residue', style: 'contours', ...palette('orchid'), contours: 10, detail: 160, symmetry: 7, warp: 1.15, twist: 1.5, lineWidth: 0.8 }),
    layer('nocturne-b', { name: 'Inner filaments', prime: 3, ...palette('rose'), detail: 112, scale: 0.7, opacity: 0.35, twist: -1.5, symmetry: 14, warp: 0.7 }),
  ], '#181520') },
  { id: 'solar', category: 'ROSETTE', description: 'An ember-bright sun with precise, repeating arithmetic petals.', project: project('Solar bloom', 141421, [
    layer('solar-a', { name: 'Ember petals', prime: 5, mode: 'residue', ...palette('ember'), detail: 192, symmetry: 10, warp: 1.35, twist: -0.7, lineWidth: 0.85 }),
    layer('solar-b', { name: 'Solar halo', prime: 2, style: 'contours', ...palette('copper'), detail: 144, symmetry: 20, warp: 0.65, scale: 1.07, opacity: 0.3, contours: 6, twist: 0.5 }),
  ], '#1c1118') },
  { id: 'atlas', category: 'TEXTILE', description: 'A monochrome study in arithmetic fault lines and folded paper.', project: project('Quiet atlas', 173205, [
    layer('atlas-a', { name: 'Chalk topography', projection: 'plane', prime: 5, mode: 'valuation', style: 'contours', ...palette('chalk'), detail: 192, contours: 6, rotation: -8, scale: 0.94, twist: 0.7, warp: 0.75, lineWidth: 0.7, mirror: false }),
  ], '#151a1c') },
];

// These presets demonstrate the chain while the original studies retain a one-source recipe.
PRESETS.push(
  { id: 'interference', category: 'RELATIONS', description: 'Prime structure meets a living wave and a folded coordinate field.', project: project('Living interference', 20261122, [
    { ...layer('interference-a', { prime: 3, displacement: 0.12, warp: 0.45, symmetry: 9 }), relations: [
      { ...createSource('binomial', 'interference-base'), prime: '3' },
      { ...createSource('wave', 'interference-wave'), combine: 'multiply', amount: 0.8, frequency: 6, axis: 'sum', animations: { phase: { enabled: true, amplitude: 1, period: 12, phase: 0 } } },
      { ...createTransform('twist', 'interference-twist'), value: 1.2 },
    ] },
  ]) },
  { id: 'digital', category: 'RELATIONS', description: 'Digit sums, smooth noise, and arithmetic masks compose a luminous textile.', project: project('Digital current', 8675309, [
    { ...layer('digital-a', { projection: 'plane', style: 'mosaic', ...palette('ultramarine'), displacement: 0.05, warp: 0.3 }), relations: [
      { ...createSource('digits', 'digital-digits'), axis: 'sum', prime: '7', step: '17' },
      { ...createSource('noise', 'digital-noise'), combine: 'mix', amount: 0.45, frequency: 8 },
      { ...createTransform('repeat', 'digital-repeat'), value: 2 },
    ] },
  ], '#101727') },
  { id: 'pascal-mosaic', category: 'AUTOMATON', description: 'Pascal weights spread a sparse seed into a mosaic modulo 3.', project: {
    ...project('Pascal Mosaic', 104729, [{
      ...layer('pascal-mosaic-a', { name: 'Pascal lattice', projection: 'plane', style: 'mosaic', ...palette('copper'),
        detail: 64, opacity: 1, blend: 'source-over', mirror: false, jitter: 0, warp: 0, twist: 0, contrast: 1, threshold: 0.02 }),
      relations: [{ ...createSource('automaton', 'pascal-mosaic-source'),
        automaton: { rule: 'pascal', size: 64, density: 2 } }],
    }], '#21171b'),
    motion: { rotate: false, twist: false, speed: 5, amplitude: 0.35, time: 0.75 },
  } },
  { id: 'crosswind-contours', category: 'AUTOMATON', description: 'Bands of color trace a lattice evolved by neighbor sums modulo 5.', project: {
    ...project('Crosswind Contours', 161803, [{
      ...layer('crosswind-a', { name: 'Crosswind lattice', projection: 'plane', style: 'contours', ...palette('lagoon'),
        detail: 96, contours: 7, opacity: 1, blend: 'source-over', mirror: false, jitter: 0, warp: 0.15, twist: 0, contrast: 1, threshold: 0.02 }),
      relations: [{ ...createSource('automaton', 'crosswind-source'), prime: '5',
        automaton: { rule: 'neighbor-sum', size: 96, density: 18 } }],
    }], '#0c171e'),
    motion: { rotate: false, twist: false, speed: 5, amplitude: 0.35, time: 4 },
  } },
);

export function freshPreset(index = 0): Project { return structuredClone(PRESETS[index].project); }

export function varyProject(source: Project, seed: number, locks: Locks, gentle: boolean): Project {
  const next = structuredClone(source), random = randomSource(seed);
  const pick = <T,>(items: readonly T[]) => items[Math.floor(random() * items.length)];
  const perturb = (v: number, amount: number, min: number, max: number) => Math.min(max, Math.max(min, v + (random() - 0.5) * amount));
  next.seed = locks.geometry ? source.seed : seed; next.motion.time = 0;
  next.layers = next.layers.map(l => {
    if (!locks.structure) {
      l.relations = l.relations.map(r => {
        if (r.locked) return r;
        if (r.kind === 'transform') {
          if (['quantize', 'repeat', 'mirror'].includes(r.transform)) return r;
          const [min, max] = parameterRange(r, 'value');
          return { ...r, value: perturb(r.value, (max - min) * (gentle ? 0.1 : 0.4), min, max) };
        }
        const prime = String(pick([2, 3, 5, 7, 11, 13, 17, 37, 97, 257]));
        if (r.source === 'automaton') {
          return { ...r, prime, automaton: { ...r.automaton, density: Math.round(perturb(r.automaton.density, gentle ? 6 : 20, 1, 50)) } };
        }
        return { ...r, prime, ...(gentle ? {} : { mode: pick(['valuation', 'residue'] as const) }), frequency: perturb(r.frequency, gentle ? 1 : 8, 0.1, 30) };
      });
      if (!gentle) { l.style = pick(['threads', 'threads', 'mosaic', 'contours']); }
    }
    if (!locks.geometry) {
      if (!gentle) l.projection = pick(['rosette', 'rosette', 'plane', 'spiral']);
      l.warp = perturb(l.warp, gentle ? 0.35 : 1.5, 0, 2);
      l.twist = perturb(l.twist, gentle ? 0.5 : 5, -6, 6);
      l.symmetry = gentle ? l.symmetry : pick([4, 5, 6, 7, 8, 10, 12, 16]);
      l.rotation = perturb(l.rotation, gentle ? 8 : 100, -180, 180);
      l.turns = perturb(l.turns, gentle ? 0.3 : 2, 0.5, 6);
    }
    if (!locks.colors) { const p = pick(PALETTES); l.colors = [...p.colors]; l.palette = p.id; }
    return l;
  });
  return next;
}
