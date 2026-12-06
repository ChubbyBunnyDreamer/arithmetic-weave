import legacy from './fixtures/legacy-project.json';
import { createLayer, createSource } from '../src/lib/model';
import { describe, expect, it } from 'vitest';
import { commit, newHistory, redo, undo } from '../src/lib/history';
import { dimensions, parseProject, serializeProject } from '../src/lib/model';
import { freshPreset, PRESETS, varyProject } from '../src/lib/presets';

describe('project files and presets', () => {
  it('round-trips all built-in presets without losing their render settings', () => {
    for (const p of PRESETS) expect(parseProject(JSON.parse(serializeProject(p.project)))).toEqual(p.project);
  });
  it('preserves animation time, layer order, seed, and custom colors', () => {
    const p = freshPreset(); p.motion.time = 144.125; p.layers.reverse(); p.layers[0].palette = 'custom'; p.layers[0].colors[0] = '#123456';
    expect(parseProject(JSON.parse(serializeProject(p)))).toEqual(p);
  });
  it.each([
    ['future format', (p: any) => { p.version = 3; }],
    ['composite prime', (p: any) => { p.layers[0].relations[0].prime = '9'; }],
    ['bad color', (p: any) => { p.layers[0].colors[0] = 'url(example)'; }],
    ['duplicate relation IDs', (p: any) => { p.layers[0].relations.push(p.layers[0].relations[0]); }],
    ['duplicate IDs', (p: any) => { p.layers[1].id = p.layers[0].id; }],
    ['nonfinite parameter', (p: any) => { p.layers[0].warp = Infinity; }],
    ['invalid detail', (p: any) => { p.layers[0].detail = 10000; }],
    ['fractional detail', (p: any) => { p.layers[0].detail = 100.5; }],
    ['invalid palette', (p: any) => { p.layers[0].palette = 'unknown'; }],
    ['missing motion', (p: any) => { delete p.motion; }],
  ])('rejects %s', (_, mutate) => { const p = freshPreset(); mutate(p); expect(() => parseProject(p)).toThrow(); });
  it('migrates a version 1 project without changing its visual parameters', () => {
    const migrated = parseProject(legacy);
    expect(migrated.version).toBe(2);
    expect(migrated.name).toBe(legacy.name);
    migrated.layers.forEach((layer, i) => {
      const { relations, displacement, ...visual } = layer;
      const { prime, mode, ...oldVisual } = legacy.layers[i];
      expect(visual).toEqual(oldVisual); expect(displacement).toBe(0);
      expect(relations[0]).toMatchObject({ kind: 'source', source: 'binomial', prime: String(prime), mode });
    });
  });
  it('accepts more than three layers and 100 relations with exact prime strings', () => {
    const p = freshPreset(); p.layers = Array.from({length: 5}, (_, i) => createLayer(`layer-${i}`));
    p.layers[0].relations = Array.from({length: 100}, (_, i) => ({ ...createSource('integer', `r-${i}`), prime: '18446744073709551557' }));
    expect(parseProject(JSON.parse(serializeProject(p)))).toEqual(p);
  });
  it('exports sensible dimensions for each format', () => {
    expect(dimensions('square', 2048)).toEqual([2048, 2048]);
    expect(dimensions('portrait', 2048)).toEqual([1536, 2048]);
    expect(dimensions('landscape', 4096)).toEqual([4096, 3072]);
  });
});

describe('variations and history', () => {
  const unlocked = { structure: false, geometry: false, colors: false };
  it('repeats the same variation from the same seed without modifying its input', () => {
    const p = freshPreset(), copy = structuredClone(p);
    expect(varyProject(p, 345, unlocked, false)).toEqual(varyProject(p, 345, unlocked, false));
    expect(p).toEqual(copy);
  });
  it('preserves geometry, including its grain seed, when geometry is locked', () => {
    const p = freshPreset(), next = varyProject(p, 345, { ...unlocked, geometry: true }, false);
    expect(next.seed).toBe(p.seed);
    for (let i = 0; i < p.layers.length; i++) for (const key of ['projection', 'rotation', 'scale', 'twist', 'warp', 'symmetry', 'mirror', 'jitter', 'turns'] as const) expect(next.layers[i][key]).toEqual(p.layers[i][key]);
  });
  it('preserves all layer settings with every group locked', () => {
    const p = freshPreset(), next = varyProject(p, 345, { structure: true, geometry: true, colors: true }, false);
    expect(next.layers).toEqual(p.layers); expect(next.seed).toBe(p.seed);
  });
  it('preserves prime, drawing style and source with structure locked, and palette with colors locked', () => {
    const p = freshPreset(), next = varyProject(p, 563, { structure: true, geometry: false, colors: true }, false);
    next.layers.forEach((l, i) => { expect(l.relations).toEqual(p.layers[i].relations); expect(l.style).toBe(p.layers[i].style); expect(l.colors).toEqual(p.layers[i].colors); });
  });
  it('supports undo, redo and branching after undo', () => {
    const p = freshPreset();
    const h = commit(newHistory(p), { ...p, name: 'Another weave' });
    expect(undo(h).present).toEqual(p);
    expect(redo(undo(h))).toEqual(h);
    expect(commit(undo(h), { ...p, name: 'Branch' }).future).toEqual([]);
  });
  it('caps history at 100 real edits and ignores unchanged snapshots', () => {
    let h = newHistory(freshPreset()); expect(commit(h, h.present)).toBe(h);
    for (let i = 0; i < 120; i++) h = commit(h, { ...h.present, seed: i });
    expect(h.past).toHaveLength(100);
  });
});
