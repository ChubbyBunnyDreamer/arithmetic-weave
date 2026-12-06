import { describe, expect, it } from 'vitest';
import { cubicHandles, stitchContours, type Point } from '../src/lib/curves';
import { buildScene } from '../src/lib/render';
import { freshPreset } from '../src/lib/presets';

describe('continuous curve geometry', () => {
  it('uses curved handles at a bend and aligned tangents at a shared sample', () => {
    const p0: Point = [0, 0], p1: Point = [1, 0], p2: Point = [1, 1], p3: Point = [2, 2];
    const [a] = cubicHandles(p0, p1, p2, p3);
    expect(a[0]).toBeGreaterThan(1); expect(a[1]).toBeGreaterThan(0);
    const [, previous] = cubicHandles([-1, 0], p0, p1, p2);
    const incoming = [p1[0] - previous[0], p1[1] - previous[1]], outgoing = [a[0] - p1[0], a[1] - p1[1]];
    expect(incoming[0] * outgoing[1] - incoming[1] * outgoing[0]).toBeCloseTo(0, 12);
    expect(incoming[0] * outgoing[0] + incoming[1] * outgoing[1]).toBeGreaterThan(0);
  });
  it('keeps short and repeated samples finite without large control-point loops', () => {
    const [a, b] = cubicHandles([-100, 100], [0, 0], [0.001, 0], [100, -100]);
    expect(Math.hypot(...a)).toBeLessThanOrEqual(0.00050000001);
    expect(Math.hypot(b[0] - 0.001, b[1])).toBeLessThanOrEqual(0.00050000001);
    expect(cubicHandles([0, 1], [0, 0], [0, 0], [1, 0])).toEqual([[0, 0], [0, 0]]);
  });
  it('joins unordered marching-square edges into a complete open contour', async () => {
    const a: Point = [0, 0], b: Point = [1, 0], c: Point = [1, 1], d: Point = [2, 1];
    expect(await stitchContours([[b, c], [a, b], [c, d]], async () => {})).toEqual([[a, b, c, d]]);
  });
  it('closes cycles and tolerates floating point differences at shared edges', async () => {
    const loop = await stitchContours([[[0, 0], [1, 0]], [[1, 1], [0, 1]], [[1, 0], [1, 1]], [[0, 1], [0, 0]]], async () => {});
    expect(loop).toHaveLength(1); expect(loop[0]).toHaveLength(5); expect(loop[0][0]).toEqual(loop[0].at(-1));
    const open = await stitchContours([[[0, 0], [0.5, 0]], [[0.5 + 1e-12, 0], [1, 0]]], async () => {});
    expect(open).toHaveLength(1); expect(open[0]).toHaveLength(3);
  });
  it('renders threads and joined contours as cubic paths, while keeping mosaic cells', async () => {
    const p = freshPreset(); p.layers = p.layers.slice(0, 1); p.layers[0].detail = 32;
    for (const style of ['threads', 'contours', 'mosaic'] as const) {
      p.layers[0].style = style; const recipe = JSON.stringify(p), scene = await buildScene(p);
      expect(scene.layers[0].paths.some(path => path.d.includes('C'))).toBe(style !== 'mosaic');
      expect(JSON.stringify(p)).toBe(recipe);
    }
  });
});
