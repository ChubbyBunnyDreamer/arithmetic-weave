import { pointNoise } from './math';
import { evaluatePipeline, immediate, type ScalarField, type Work } from './pipeline';
import { dimensions, type Layer, type Project } from './model';
import { cubicHandles, stitchContours, type Point, type Segment } from './curves';

export type Paint = { d: string; color: string; stroke: boolean; width: number };
export type SceneLayer = { id: string; name: string; rotation: number; scale: number; opacity: number; blend: Layer['blend']; paths: Paint[] };
export type VectorScene = { layers: SceneLayer[]; notices: Record<string, string>; empty: boolean };
// SVG path data is the source of truth for the live view, exports, and thumbnails.
class VectorPath {
  private commands: string[] = [];
  moveTo(x: number, y: number) { this.commands.push(`M${x.toFixed(6)} ${y.toFixed(6)}`); }
  lineTo(x: number, y: number) { this.commands.push(`L${x.toFixed(6)} ${y.toFixed(6)}`); }
  cubicTo(a: Point, b: Point, end: Point) { this.commands.push(`C${a[0].toFixed(6)} ${a[1].toFixed(6)} ${b[0].toFixed(6)} ${b[1].toFixed(6)} ${end[0].toFixed(6)} ${end[1].toFixed(6)}`); }
  closePath() { this.commands.push('Z'); }
  toString() { return this.commands.join(''); }
}
class Context {
  paths: Paint[] = []; lineWidth = 1; lineCap = 'round'; lineJoin = 'round'; strokeStyle = ''; fillStyle = '';
  stroke(path: VectorPath) { const d = path.toString(); if (d) this.paths.push({ d, color: this.strokeStyle, stroke: true, width: this.lineWidth }); }
  fill(path: VectorPath) { const d = path.toString(); if (d) this.paths.push({ d, color: this.fillStyle, stroke: false, width: 0 }); }
}
export type RenderOptions = { time?: number; quality?: number; transparent?: boolean };
const TAU = Math.PI * 2;
const clamp = (v: number) => Math.max(0, Math.min(1, v));

function smoothSegment(path: VectorPath, points: Point[], index: number, closed: boolean) {
  const start = points[index], end = points[index + 1];
  const before = index ? points[index - 1] : closed ? points[points.length - 2] : [2 * start[0] - end[0], 2 * start[1] - end[1]] as Point;
  const after = index + 2 < points.length ? points[index + 2] : closed ? points[1] : [2 * end[0] - start[0], 2 * end[1] - start[1]] as Point;
  const [a, b] = cubicHandles(before, start, end, after);
  path.cubicTo(a, b, end);
}

function colors(stops: string[], count = 24) {
  const rgb = stops.map(hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)));
  return Array.from({ length: count }, (_, i) => {
    const t = i / (count - 1) * (rgb.length - 1), a = Math.min(rgb.length - 2, Math.floor(t)), f = t - a;
    return `rgb(${rgb[a].map((v, k) => Math.round(v + (rgb[a + 1][k] - v) * f)).join(',')})`;
  });
}

function valueAt(field: ScalarField, u: number, v: number, layer: Layer) {
  // Repeat a sector of the arithmetic field around a rosette. Mirroring closes its seams.
  if (layer.projection === 'rosette') u = (u * layer.symmetry) % 1;
  if (layer.mirror) u = 1 - Math.abs(2 * u - 1);
  const i = Math.min(field.size - 1, Math.max(0, Math.floor(u * (field.size - 1))));
  const j = Math.min(field.size - 1, Math.max(0, Math.floor(v * (field.size - 1))));
  return Math.pow(field.values[j * field.size + i], 1 / layer.contrast);
}

function projectPoint(u: number, v: number, value: number, l: Layer, seed: number, twist: number): Point {
  const noise = pointNoise(Math.round(u * l.detail), Math.round(v * l.detail), seed) * l.jitter / l.detail;
  const relief = (value - 0.5) * (l.warp * 0.012 + l.displacement);
  if (l.projection === 'plane') {
    const x = (u - 0.5) * 1.43;
    const y = (v - 0.5) * 1.43;
    return [x + l.warp * 0.045 * Math.sin(TAU * v * 2 + twist) + noise,
      y + l.warp * 0.045 * Math.sin(TAU * u * 2) + twist * 0.045 * x * x + relief + noise];
  }
  if (l.projection === 'spiral') {
    const angle = TAU * (l.turns * v + (u - 0.5) * 0.22) + twist * v;
    const radius = 0.08 + v * 0.63 + (u - 0.5) * 0.16 + relief;
    const ripple = l.warp * 0.02 * Math.sin(angle * l.symmetry);
    return [(radius + ripple) * Math.cos(angle) + noise, (radius + ripple) * Math.sin(angle) + noise];
  }
  const angle = TAU * u + twist * v * v;
  const envelope = Math.sin(Math.PI * v);
  const radius = 0.035 + v * 0.66 + l.warp * 0.09 * Math.cos(TAU * u * l.symmetry) * envelope + relief;
  return [radius * Math.cos(angle) + noise, radius * Math.sin(angle) + noise];
}

async function drawThreads(ctx: Context, l: Layer, field: ScalarField, seed: number, twist: number, quality: number, work: Work) {
  const count = Math.max(20, Math.floor(l.detail / quality)), palette = colors(l.colors);
  const paths = palette.map(() => new VectorPath());
  const vertex = (u: number, v: number) => {
    const value = valueAt(field, u, v, l);
    return { value, point: projectPoint(u, v, value, l, seed, twist) };
  };
  // Keep the arithmetic lattice fixed, but use continuous cubic filaments between samples.
  const filament = (vertices: ReturnType<typeof vertex>[], closed = false) => {
    if (closed) vertices[vertices.length - 1] = vertices[0];
    const points = vertices.map(v => v.point);
    for (let i = 0; i + 1 < vertices.length; i++) {
      const value = (vertices[i].value + vertices[i + 1].value) / 2;
      if (value < l.threshold) continue;
      const path = paths[Math.min(palette.length - 1, Math.floor(value * (palette.length - 1)))];
      path.moveTo(...points[i]); smoothSegment(path, points, i, closed);
    }
  };
  // The crossing filaments share each sample. Keep the unclosed grid for
  // columns since a closed rosette row substitutes its first endpoint.
  const grid: ReturnType<typeof vertex>[][] = [];
  for (let j = 0; j <= count; j++) {
    if (j % 16 === 0) await work.checkpoint();
    const row = Array.from({ length: count + 1 }, (_, i) => vertex(i / count, j / count));
    grid.push(row);
    filament(l.projection === 'rosette' ? row.slice() : row, l.projection === 'rosette');
  }
  for (let i = 0; i <= count; i++) {
    if (i % 16 === 0) await work.checkpoint();
    filament(grid.map(row => row[i]));
  }
  ctx.lineWidth = l.lineWidth * 0.0015;
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  paths.forEach((path, i) => { ctx.strokeStyle = palette[i]; ctx.stroke(path); });
}

async function drawMosaic(ctx: Context, l: Layer, field: ScalarField, seed: number, twist: number, quality: number, work: Work) {
  const count = Math.max(16, Math.floor(l.detail / quality)), palette = colors(l.colors);
  const paths = palette.map(() => new VectorPath()), d = 1 / count, inset = 0.1 * d;
  for (let j = 0; j < count; j++) {
    if (j % 8 === 0) await work.checkpoint();
    for (let i = 0; i < count; i++) {
    const u = i * d, v = j * d, value = valueAt(field, u + d / 2, v + d / 2, l);
    if (value < l.threshold) continue;
    const path = paths[Math.min(palette.length - 1, Math.floor(value * (palette.length - 1)))];
    const corners = [[u + inset, v + inset], [u + d - inset, v + inset], [u + d - inset, v + d - inset], [u + inset, v + d - inset]];
    corners.forEach(([x, y], index) => {
      const p = projectPoint(x, y, value, l, seed, twist);
      if (index === 0) path.moveTo(...p); else path.lineTo(...p);
    });
    path.closePath();
  }}
  paths.forEach((path, i) => { ctx.fillStyle = palette[i]; ctx.fill(path); });
}

/** Marching squares: interpolate crossings; resolve saddles using the cell center. */
async function drawContours(ctx: Context, l: Layer, field: ScalarField, seed: number, twist: number, quality: number, work: Work) {
  const count = Math.max(20, Math.floor(l.detail / quality)), palette = colors(l.colors, l.contours);
  const values = new Float32Array((count + 1) ** 2);
  for (let j = 0; j <= count; j++) for (let i = 0; i <= count; i++) values[j * (count + 1) + i] = valueAt(field, i / count, j / count, l);
  ctx.lineWidth = l.lineWidth * 0.0015; ctx.lineCap = 'round';
  for (let level = 0; level < l.contours; level++) {
    const threshold = l.threshold + (1 - l.threshold) * (level + 0.5) / l.contours;
    const path = new VectorPath(), segments: Segment[] = [];
    for (let j = 0; j < count; j++) {
    if (j % 8 === 0) await work.checkpoint();
    for (let i = 0; i < count; i++) {
      const k = j * (count + 1) + i;
      const a = values[k], b = values[k + 1], c = values[k + count + 2], d = values[k + count + 1];
      if ((a >= threshold) === (b >= threshold) && (a >= threshold) === (c >= threshold) && (a >= threshold) === (d >= threshold)) continue;
      const u = i / count, v = j / count, spacing = 1 / count;
      const corners: Point[] = [[u, v], [u + spacing, v], [u + spacing, v + spacing], [u, v + spacing]];
      const f = [a, b, c, d];
      const crossings: Point[] = [];
      for (let edge = 0; edge < 4; edge++) {
        const next = (edge + 1) % 4;
        if ((f[edge] >= threshold) === (f[next] >= threshold)) continue;
        const t = (threshold - f[edge]) / (f[next] - f[edge]);
        crossings.push([corners[edge][0] + (corners[next][0] - corners[edge][0]) * t, corners[edge][1] + (corners[next][1] - corners[edge][1]) * t]);
      }
      if (crossings.length === 4 && ((f.reduce((a, b) => a + b, 0) / 4 >= threshold) === (f[0] >= threshold))) crossings.push(crossings.shift()!);
      for (let c = 0; c + 1 < crossings.length; c += 2) {
        segments.push([crossings[c], crossings[c + 1]]);
      }
    }
    }
    for (const chain of await stitchContours(segments, () => work.checkpoint())) {
      const points = chain.map(([u, v]) => projectPoint(u, v, threshold, l, seed, twist));
      const closed = Math.hypot(chain[0][0] - chain.at(-1)![0], chain[0][1] - chain.at(-1)![1]) < 1e-8;
      if (closed) points[points.length - 1] = points[0];
      path.moveTo(...points[0]);
      for (let i = 0; i + 1 < points.length; i++) smoothSegment(path, points, i, closed);
      if (closed) path.closePath();
    }
    ctx.strokeStyle = palette[level]; ctx.stroke(path);
  }
}

/** Geometry stays in normalized units and is independent of output pixel dimensions. */
export async function buildScene(project: Project, options: RenderOptions = {}, work: Work = immediate): Promise<VectorScene> {
  const time = options.time ?? project.motion.time;
  const scene: VectorScene = { layers: [], notices: {}, empty: true };
  const quality = options.quality ?? 1;
  for (const layer of project.layers) {
    if (!layer.visible || layer.opacity === 0) continue;
    await work.checkpoint(`Drawing ${layer.name}`);
    const { field, notices } = await evaluatePipeline(layer.relations, layer.detail, project.seed, time, work);
    Object.assign(scene.notices, notices);
    if (!layer.relations.some(r => r.kind === 'source' && r.enabled)) continue;
    const ctx = new Context();
    const rotation = layer.rotation * Math.PI / 180 + (project.motion.rotate ? time * project.motion.speed * Math.PI / 180 : 0);
    const twist = layer.twist + (project.motion.twist ? Math.sin(time * project.motion.speed * 0.05) * project.motion.amplitude : 0);
    const draw = layer.style === 'mosaic' ? drawMosaic : layer.style === 'contours' ? drawContours : drawThreads;
    await draw(ctx, layer, field, project.seed, twist, quality, work);
    scene.layers.push({ id: layer.id, name: layer.name, rotation, scale: layer.scale, opacity: layer.opacity, blend: layer.blend, paths: ctx.paths });
    if (ctx.paths.length) scene.empty = false;
  }
  return scene;
}

export function exportDimensions(project: Project, size: number) { return dimensions(project.aspect, size); }
