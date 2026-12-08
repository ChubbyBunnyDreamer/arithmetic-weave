import { pointNoise } from './math';
import { evaluatePipeline, immediate, type ScalarField, type Work } from './pipeline';
import { dimensions, type Layer, type Project } from './model';
import { cubicHandles, stitchContours, type Point, type Segment } from './curves';
import { hasRelationAnimation } from './relations';

export type Paint = { d: string; color: string; stroke: boolean; width: number };
export type SceneLayer = { id: string; name: string; rotation: number; scale: number; opacity: number; blend: Layer['blend']; paths: Paint[] };
export type VectorScene = { layers: SceneLayer[]; notices: Record<string, string>; empty: boolean };
type GeometryPath = Pick<Path2D, 'moveTo' | 'lineTo' | 'bezierCurveTo' | 'closePath'>;
type Drawing<P extends GeometryPath> = {
  path: () => P;
  paint: (path: P, color: string, width: number) => void;
};

class VectorPath implements GeometryPath {
  private commands: string[] = [];
  moveTo(x: number, y: number) { this.commands.push(`M${x.toFixed(6)} ${y.toFixed(6)}`); }
  lineTo(x: number, y: number) { this.commands.push(`L${x.toFixed(6)} ${y.toFixed(6)}`); }
  bezierCurveTo(ax: number, ay: number, bx: number, by: number, x: number, y: number) {
    this.commands.push(`C${ax.toFixed(6)} ${ay.toFixed(6)} ${bx.toFixed(6)} ${by.toFixed(6)} ${x.toFixed(6)} ${y.toFixed(6)}`);
  }
  closePath() { this.commands.push('Z'); }
  toString() { return this.commands.join(''); }
}
export type RenderOptions = { time?: number; quality?: number; transparent?: boolean };
const TAU = Math.PI * 2;
const clamp = (v: number) => Math.max(0, Math.min(1, v));

function smoothSegment(path: GeometryPath, points: Point[], index: number, closed: boolean) {
  const start = points[index], end = points[index + 1];
  const before = index ? points[index - 1] : closed ? points[points.length - 2] : [2 * start[0] - end[0], 2 * start[1] - end[1]] as Point;
  const after = index + 2 < points.length ? points[index + 2] : closed ? points[1] : [2 * end[0] - start[0], 2 * end[1] - start[1]] as Point;
  const [a, b] = cubicHandles(before, start, end, after);
  path.bezierCurveTo(a[0], a[1], b[0], b[1], end[0], end[1]);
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

// The sample positions and colors stay fixed when the projection alone animates.
const sampledValues = new WeakMap<Layer, { field: ScalarField; count: number; values: Float64Array }>();

function gridSamples(layer: Layer, field: ScalarField, count: number, side: number) {
  const previous = sampledValues.get(layer);
  const reuse = previous?.field === field && previous.count === count;
  const values = reuse ? previous.values : count <= 64 ? new Float64Array(side * side) : undefined;
  return {
    at(u: number, v: number, index: number) {
      if (reuse) return values![index];
      const value = valueAt(field, u, v, layer);
      if (values) values[index] = value;
      return value;
    },
    save() { if (values && !reuse) sampledValues.set(layer, { field, count, values }); },
  };
}

async function drawThreads<P extends GeometryPath>(ctx: Drawing<P>, l: Layer, field: ScalarField, seed: number, twist: number, count: number, work: Work) {
  const palette = colors(l.colors);
  const paths: (P | undefined)[] = new Array(palette.length);
  const samples = gridSamples(l, field, count, count + 1);
  const vertex = (i: number, j: number) => {
    const u = i / count, v = j / count;
    const value = samples.at(u, v, j * (count + 1) + i);
    return { value, point: projectPoint(u, v, value, l, seed, twist) };
  };
  // Keep the arithmetic lattice fixed, but use continuous cubic filaments between samples.
  const filament = (vertices: ReturnType<typeof vertex>[], closed = false) => {
    if (closed) vertices[vertices.length - 1] = vertices[0];
    const points = vertices.map(v => v.point);
    for (let i = 0; i + 1 < vertices.length; i++) {
      const value = (vertices[i].value + vertices[i + 1].value) / 2;
      if (value < l.threshold) continue;
      const color = Math.min(palette.length - 1, Math.floor(value * (palette.length - 1)));
      const path = paths[color] ??= ctx.path();
      path.moveTo(...points[i]); smoothSegment(path, points, i, closed);
    }
  };
  // The crossing filaments share each sample. Keep the unclosed grid for
  // columns since a closed rosette row substitutes its first endpoint.
  const grid: ReturnType<typeof vertex>[][] = [];
  for (let j = 0; j <= count; j++) {
    if (j % 16 === 0) await work.checkpoint();
    const row = Array.from({ length: count + 1 }, (_, i) => vertex(i, j));
    grid.push(row);
    filament(l.projection === 'rosette' ? row.slice() : row, l.projection === 'rosette');
  }
  for (let i = 0; i <= count; i++) {
    if (i % 16 === 0) await work.checkpoint();
    filament(grid.map(row => row[i]));
  }
  samples.save();
  paths.forEach((path, i) => { if (path) ctx.paint(path, palette[i], l.lineWidth * 0.0015); });
}

async function drawMosaic<P extends GeometryPath>(ctx: Drawing<P>, l: Layer, field: ScalarField, seed: number, twist: number, count: number, work: Work) {
  const palette = colors(l.colors);
  const paths: (P | undefined)[] = new Array(palette.length), d = 1 / count, inset = 0.1 * d;
  const samples = gridSamples(l, field, count, count);
  for (let j = 0; j < count; j++) {
    if (j % 8 === 0) await work.checkpoint();
    for (let i = 0; i < count; i++) {
      const u = i * d, v = j * d, value = samples.at(u + d / 2, v + d / 2, j * count + i);
    if (value < l.threshold) continue;
    const color = Math.min(palette.length - 1, Math.floor(value * (palette.length - 1)));
    const path = paths[color] ??= ctx.path();
    const corners = [[u + inset, v + inset], [u + d - inset, v + inset], [u + d - inset, v + d - inset], [u + inset, v + d - inset]];
    corners.forEach(([x, y], index) => {
      const p = projectPoint(x, y, value, l, seed, twist);
      if (index === 0) path.moveTo(...p); else path.lineTo(...p);
    });
    path.closePath();
  }}
  samples.save();
  paths.forEach((path, i) => { if (path) ctx.paint(path, palette[i], 0); });
}

type Contour = { threshold: number; chains: Point[][] };
type ContourCache = WeakMap<Layer, { field: ScalarField; count: number; contours: Contour[] }>;
const contourCache: ContourCache = new WeakMap();

async function traceContours(l: Layer, field: ScalarField, count: number, work: Work): Promise<Contour[]> {
  const values = new Float32Array((count + 1) ** 2);
  for (let j = 0; j <= count; j++) for (let i = 0; i <= count; i++) values[j * (count + 1) + i] = valueAt(field, i / count, j / count, l);
  const contours: Contour[] = [];
  for (let level = 0; level < l.contours; level++) {
    const threshold = l.threshold + (1 - l.threshold) * (level + 0.5) / l.contours;
    const segments: Segment[] = [];
    // Marching squares with interpolated crossings and center-based saddle resolution.
    for (let j = 0; j < count; j++) {
      if (j % 8 === 0) await work.checkpoint();
      for (let i = 0; i < count; i++) {
        const k = j * (count + 1) + i;
        const a = values[k], b = values[k + 1], c = values[k + count + 2], d = values[k + count + 1];
        if ((a >= threshold) === (b >= threshold) && (a >= threshold) === (c >= threshold) && (a >= threshold) === (d >= threshold)) continue;
        const u = i / count, v = j / count, spacing = 1 / count;
        const corners: Point[] = [[u, v], [u + spacing, v], [u + spacing, v + spacing], [u, v + spacing]];
        const f = [a, b, c, d], crossings: Point[] = [];
        for (let edge = 0; edge < 4; edge++) {
          const next = (edge + 1) % 4;
          if ((f[edge] >= threshold) === (f[next] >= threshold)) continue;
          const t = (threshold - f[edge]) / (f[next] - f[edge]);
          crossings.push([corners[edge][0] + (corners[next][0] - corners[edge][0]) * t, corners[edge][1] + (corners[next][1] - corners[edge][1]) * t]);
        }
        if (crossings.length === 4 && ((f.reduce((a, b) => a + b, 0) / 4 >= threshold) === (f[0] >= threshold))) crossings.push(crossings.shift()!);
        for (let c = 0; c + 1 < crossings.length; c += 2) segments.push([crossings[c], crossings[c + 1]]);
      }
    }
    contours.push({ threshold, chains: await stitchContours(segments, () => work.checkpoint()) });
  }
  return contours;
}

async function drawContours<P extends GeometryPath>(ctx: Drawing<P>, l: Layer, field: ScalarField, seed: number, twist: number, count: number, work: Work) {
  const palette = colors(l.colors, l.contours);
  const previous = contourCache.get(l);
  const contours = previous?.field === field && previous.count === count ? previous.contours : await traceContours(l, field, count, work);
  contourCache.set(l, { field, count, contours });
  for (const [level, { threshold, chains }] of contours.entries()) {
    if (!chains.length) continue;
    const path = ctx.path();
    for (const [index, chain] of chains.entries()) {
      if (index % 128 === 0) await work.checkpoint();
      const points = chain.map(([u, v]) => projectPoint(u, v, threshold, l, seed, twist));
      const closed = Math.hypot(chain[0][0] - chain.at(-1)![0], chain[0][1] - chain.at(-1)![1]) < 1e-8;
      if (closed) points[points.length - 1] = points[0];
      path.moveTo(...points[0]);
      for (let i = 0; i + 1 < points.length; i++) smoothSegment(path, points, i, closed);
      if (closed) path.closePath();
    }
    ctx.paint(path, palette[level], l.lineWidth * 0.0015);
  }
}

function layerPose(project: Project, layer: Layer, time: number) {
  const rotation = layer.rotation * Math.PI / 180 + (project.motion.rotate ? time * project.motion.speed * Math.PI / 180 : 0);
  const twist = layer.twist + (project.motion.twist ? Math.sin(time * project.motion.speed * 0.05) * project.motion.amplitude : 0);
  return { rotation, twist };
}

async function drawLayer<P extends GeometryPath>(
  drawing: Drawing<P>, layer: Layer, field: ScalarField, seed: number, twist: number, count: number, work: Work,
) {
  const draw = layer.style === 'mosaic' ? drawMosaic : layer.style === 'contours' ? drawContours : drawThreads;
  await draw(drawing, layer, field, seed, twist, count, work);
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
    const paths: Paint[] = [], { rotation, twist } = layerPose(project, layer, time);
    await drawLayer({
      path: () => new VectorPath(),
      paint(path, color, width) {
        const d = path.toString();
        if (d) paths.push({ d, color, stroke: width > 0, width });
      },
    }, layer, field, project.seed, twist, Math.max(layer.style === 'mosaic' ? 16 : 20, Math.floor(layer.detail / quality)), work);
    scene.layers.push({ id: layer.id, name: layer.name, rotation, scale: layer.scale, opacity: layer.opacity, blend: layer.blend, paths });
    if (paths.length) scene.empty = false;
  }
  return scene;
}

export type FrameViewport = {
  width: number; height: number; density: number;
  artWidth: number; artHeight: number;
  x: number; y: number; scale: number;
};

type CanvasPaint = { path: Path2D; color: string; width: number };
const canvasPaths = new WeakMap<Layer, { field: ScalarField; twist: number; count: number; paths: CanvasPaint[] }>();
const staticFields = new WeakMap<Layer, { seed: number; result: Awaited<ReturnType<typeof evaluatePipeline>> }>();

export async function drawFrame(
  ctx: OffscreenCanvasRenderingContext2D, project: Project, viewport: FrameViewport,
  time: number, detail: number, work: Work,
) {
  const { artWidth, artHeight, width, height, x, y, scale } = viewport;
  const sx = ctx.canvas.width / width, sy = ctx.canvas.height / height;
  ctx.resetTransform();
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.setTransform(scale * sx, 0, 0, scale * sy, x * sx, y * sy);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = project.background;
  ctx.fillRect(0, 0, artWidth, artHeight);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const notices: VectorScene['notices'] = {};
  const unit = Math.min(artWidth, artHeight) * 0.61;
  let empty = true;
  for (const layer of project.layers) {
    if (!layer.visible || layer.opacity === 0) continue;
    await work.checkpoint();
    const savedField = staticFields.get(layer);
    const result = savedField?.seed === project.seed ? savedField.result
      : await evaluatePipeline(layer.relations, layer.detail, project.seed, time, work);
    if (!savedField && !hasRelationAnimation(layer.relations)) staticFields.set(layer, { seed: project.seed, result });
    const { field, notices: layerNotices } = result;
    Object.assign(notices, layerNotices);
    if (!layer.relations.some(relation => relation.kind === 'source' && relation.enabled)) continue;
    const { rotation, twist } = layerPose(project, layer, time);
    const count = Math.min(layer.detail, detail);
    const previous = canvasPaths.get(layer);
    let paths = previous?.field === field && previous.twist === twist && previous.count === count ? previous.paths : undefined;
    if (!paths) {
      const paints: CanvasPaint[] = [];
      await drawLayer({
        path: () => new Path2D(),
        paint: (path, color, width) => paints.push({ path, color, width }),
      }, layer, field, project.seed, twist, count, work);
      paths = paints;
      canvasPaths.set(layer, { field, twist, count, paths });
    }

    ctx.setTransform(scale * sx, 0, 0, scale * sy, x * sx, y * sy);
    ctx.translate(artWidth / 2, artHeight / 2);
    ctx.rotate(rotation);
    ctx.scale(unit * layer.scale, unit * layer.scale);
    ctx.globalAlpha = layer.opacity;
    ctx.globalCompositeOperation = layer.blend;
    for (const paint of paths) {
      if (paint.width > 0) {
        ctx.strokeStyle = paint.color;
        ctx.lineWidth = paint.width;
        ctx.stroke(paint.path);
      } else {
        ctx.fillStyle = paint.color;
        ctx.fill(paint.path);
      }
    }
    if (paths.length) empty = false;
  }
  return { notices, empty };
}

export function exportDimensions(project: Project, size: number) { return dimensions(project.aspect, size); }
