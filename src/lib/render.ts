import { pointNoise } from './math';
import { evaluatePipeline, immediate, type ScalarField, type Work } from './pipeline';
import { dimensions, type Layer, type Project } from './model';
import { cubicHandles, stitchContours, type Point, type Segment } from './curves';
import { hasAutomaton, hasRelationAnimation } from './relations';
import { PathCommand } from './path-commands';
import { MeshPath, MeshWriter, meshCurveTolerance, type MeshData } from './mesh-geometry';

type Style = { color: string; stroke: boolean; width: number };
export type Paint = Style & { d: string };
type GeometryPaint = Style & { commands: Float32Array<ArrayBuffer> };
type SceneLayerOf<P> = { id: string; name: string; rotation: number; scale: number; opacity: number; blend: Layer['blend']; paths: P[] };
type Scene<P> = { layers: SceneLayerOf<P>[]; notices: Record<string, string>; empty: boolean; seed: number };
export type VectorScene = Scene<Paint>;
export type GeometryScene = Scene<GeometryPaint>;
export type MeshSceneLayer = Omit<SceneLayerOf<never>, 'paths'> & { mesh: MeshData };
export type MeshScene = { layers: MeshSceneLayer[]; notices: Record<string, string>; empty: boolean; seed: number };
export { PathCommand } from './path-commands';
type GeometryPath = Pick<Path2D, 'moveTo' | 'lineTo' | 'bezierCurveTo' | 'closePath'>;
type Bounds = { left: number; top: number; right: number; bottom: number };
type Drawing<P extends GeometryPath> = {
  path: () => P;
  paint: (path: P, color: string, width: number) => void;
  clip?: Bounds;
};

const asciiZero = '0'.charCodeAt(0), asciiMinus = '-'.charCodeAt(0);
const asciiPoint = '.'.charCodeAt(0), asciiSpace = ' '.charCodeAt(0);
const coordinateDigits = new Uint8Array(3000);
for (let value = 0; value < 1000; value++) {
  coordinateDigits[value * 3] = asciiZero + Math.floor(value / 100);
  coordinateDigits[value * 3 + 1] = asciiZero + Math.floor(value / 10) % 10;
  coordinateDigits[value * 3 + 2] = asciiZero + value % 10;
}
const pathDecoder = new TextDecoder();

class VectorPath implements GeometryPath {
  private readonly buffer = new Uint8Array(4096);
  private readonly chunks: string[] = [];
  private used = 0;

  private flush() {
    if (this.used) this.chunks.push(pathDecoder.decode(this.buffer.subarray(0, this.used)));
    this.used = 0;
  }

  private command(letter: string) {
    // Even six native-formatted coordinates fit after reserving this space.
    if (this.buffer.length - this.used < 192) this.flush();
    this.buffer[this.used++] = letter.charCodeAt(0);
  }

  private coordinate(value: number) {
    const scaled = Math.abs(value) * 1_000_000;
    // Keep native rounding near ties, where scaling can hide which side the
    // source double falls on. Normalized coordinates elsewhere round directly.
    if (!(scaled < 10_000_000) || Math.abs(scaled - Math.floor(scaled) - 0.5) < 1e-8) {
      const decimal = value.toFixed(6);
      for (let i = 0; i < decimal.length; i++) this.buffer[this.used++] = decimal.charCodeAt(i);
      return;
    }
    const rounded = Math.round(scaled);
    const whole = Math.floor(rounded / 1_000_000), fraction = rounded - whole * 1_000_000;
    if (value < 0) this.buffer[this.used++] = asciiMinus;
    if (whole >= 10) this.buffer[this.used++] = asciiZero + 1;
    this.buffer[this.used++] = asciiZero + whole % 10;
    this.buffer[this.used++] = asciiPoint;
    const thousands = Math.floor(fraction / 1000) * 3, units = (fraction % 1000) * 3;
    this.buffer[this.used++] = coordinateDigits[thousands];
    this.buffer[this.used++] = coordinateDigits[thousands + 1];
    this.buffer[this.used++] = coordinateDigits[thousands + 2];
    this.buffer[this.used++] = coordinateDigits[units];
    this.buffer[this.used++] = coordinateDigits[units + 1];
    this.buffer[this.used++] = coordinateDigits[units + 2];
  }

  private point(x: number, y: number) {
    this.coordinate(x);
    this.buffer[this.used++] = asciiSpace;
    this.coordinate(y);
  }

  moveTo(x: number, y: number) { this.command('M'); this.point(x, y); }
  lineTo(x: number, y: number) { this.command('L'); this.point(x, y); }
  bezierCurveTo(ax: number, ay: number, bx: number, by: number, x: number, y: number) {
    this.command('C');
    this.point(ax, ay);
    this.buffer[this.used++] = asciiSpace;
    this.point(bx, by);
    this.buffer[this.used++] = asciiSpace;
    this.point(x, y);
  }
  closePath() { this.command('Z'); }
  toString() { this.flush(); return this.chunks.join(''); }
}

class PackedPath implements GeometryPath {
  private commands = new Float32Array(512);
  private length = 0;

  private add(...values: number[]) {
    if (this.length + values.length > this.commands.length) {
      const larger = new Float32Array(this.commands.length * 2);
      larger.set(this.commands);
      this.commands = larger;
    }
    this.commands.set(values, this.length);
    this.length += values.length;
  }

  moveTo(x: number, y: number) { this.add(PathCommand.Move, x, y); }
  lineTo(x: number, y: number) { this.add(PathCommand.Line, x, y); }
  bezierCurveTo(ax: number, ay: number, bx: number, by: number, x: number, y: number) {
    this.add(PathCommand.Cubic, ax, ay, bx, by, x, y);
  }
  closePath() { this.add(PathCommand.Close); }
  data() { return this.commands.subarray(0, this.length); }
}
export type RenderOptions = { time?: number; quality?: number; transparent?: boolean };
const TAU = Math.PI * 2;
const clamp = (v: number) => Math.max(0, Math.min(1, v));

function gapOutside(clip: Bounds, left: number, top: number, right: number, bottom: number) {
  return Math.max(clip.left - right, clip.top - bottom, left - clip.right, top - clip.bottom);
}

function segmentOutside(clip: Bounds, start: Point, end: Point) {
  const gap = gapOutside(clip, Math.min(start[0], end[0]), Math.min(start[1], end[1]),
    Math.max(start[0], end[0]), Math.max(start[1], end[1]));
  if (gap <= 0) return false;
  // The handles extend by at most half the distance between adjacent samples.
  const dx = end[0] - start[0], dy = end[1] - start[1];
  return 4 * gap * gap > dx * dx + dy * dy;
}

function strokeOutside(points: Point[], clip: Bounds) {
  let [left, top] = points[0];
  let right = left, bottom = top, maxSpanSquared = 0;
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i];
    left = Math.min(left, x); top = Math.min(top, y);
    right = Math.max(right, x); bottom = Math.max(bottom, y);
    const dx = x - points[i - 1][0], dy = y - points[i - 1][1];
    maxSpanSquared = Math.max(maxSpanSquared, dx * dx + dy * dy);
  }
  const gap = gapOutside(clip, left, top, right, bottom);
  // The handles extend by at most half the distance between adjacent samples.
  return gap > 0 && 4 * gap * gap > maxSpanSquared;
}

function smoothSegment(path: GeometryPath, points: Point[], index: number, closed: boolean) {
  const start = points[index], end = points[index + 1];
  const before = index ? points[index - 1] : closed ? points[points.length - 2] : [2 * start[0] - end[0], 2 * start[1] - end[1]] as Point;
  const after = index + 2 < points.length ? points[index + 2] : closed ? points[1] : [2 * end[0] - start[0], 2 * end[1] - start[1]] as Point;
  const [a, b] = cubicHandles(before, start, end, after);
  path.bezierCurveTo(a[0], a[1], b[0], b[1], end[0], end[1]);
}
function smoothPathSegment(path: GeometryPath, beforeX: number, beforeY: number,
  startX: number, startY: number, endX: number, endY: number, afterX: number, afterY: number) {
  const dx = endX - startX, dy = endY - startY;
  const limit = Math.hypot(dx, dy) * 0.5;
  let ax = (endX - beforeX) / 6, ay = (endY - beforeY) / 6;
  let aLength = Math.hypot(ax, ay);
  if (aLength > limit && aLength) { const scale = limit / aLength; ax *= scale; ay *= scale; }
  let bx = (afterX - startX) / 6, by = (afterY - startY) / 6;
  let bLength = Math.hypot(bx, by);
  if (bLength > limit && bLength) { const scale = limit / bLength; bx *= scale; by *= scale; }
  path.bezierCurveTo(startX + ax, startY + ay, endX - bx, endY - by, endX, endY);
}

function parseRenderColor(color: string): [number, number, number] {
  if (/^[\da-f]{6}$/i.test(color)) return [parseInt(color.slice(1, 3), 16) / 255, parseInt(color.slice(3, 5), 16) / 255, parseInt(color.slice(5, 7), 16) / 255];
  const match = /rgba?\(([^)]+)\)/.exec(color);
  if (!match) throw new Error(`Unsupported render color: ${color}`);
  const parts = match[1].split(',').map(value => Number(value.trim()));
  if (parts.length < 3 || parts.some(value => !Number.isFinite(value))) throw new Error(`Unsupported render color: ${color}`);
  return [parts[0] / 255, parts[1] / 255, parts[2] / 255];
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
  const steps = field.discrete ? field.size : field.size - 1;
  const i = Math.min(field.size - 1, Math.max(0, Math.floor(u * steps)));
  const j = Math.min(field.size - 1, Math.max(0, Math.floor(v * steps)));
  return Math.pow(field.values[j * field.size + i], 1 / layer.contrast);
}

function projectPoint(u: number, v: number, value: number, l: Layer, seed: number, twist: number): Point {
  const noise = l.jitter ? pointNoise(Math.round(u * l.detail), Math.round(v * l.detail), seed) * l.jitter / l.detail : 0;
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
  const side = count + 1, values = new Float64Array(side * side);
  const xs = new Float64Array(side * side), ys = new Float64Array(side * side);
  for (let j = 0; j <= count; j++) {
    if (j % 16 === 0) await work.checkpoint();
    const v = j / count;
    for (let i = 0; i <= count; i++) {
      const u = i / count, at = j * side + i;
      const value = samples.at(u, v, at);
      values[at] = value;
      const point = projectPoint(u, v, value, l, seed, twist);
      xs[at] = point[0]; ys[at] = point[1];
    }
  }
  samples.save();

  const emit = async (row: boolean, closed: boolean) => {
    for (let outer = 0; outer <= count; outer++) {
      if (outer % 16 === 0 && outer !== 0) await work.checkpoint();
      let previousPath: P | undefined;
      for (let inner = 0; inner < count; inner++) {
        const start = row ? outer * side + inner : inner * side + outer;
        const end = closed && inner === count - 1 ? (row ? outer * side : outer) : row ? start + 1 : start + side;
        const value = (values[start] + values[end]) / 2;
        if (value < l.threshold) { previousPath = undefined; continue; }
        const color = Math.min(palette.length - 1, Math.floor(value * (palette.length - 1)));
        const path = paths[color] ??= ctx.path();
        const startX = xs[start], startY = ys[start], endX = xs[end], endY = ys[end];
        if (ctx.clip && segmentOutside(ctx.clip, [startX, startY], [endX, endY])) { previousPath = undefined; continue; }
        let beforeX: number, beforeY: number, afterX: number, afterY: number;
        if (inner) {
          const before = row ? start - 1 : start - side;
          beforeX = xs[before]; beforeY = ys[before];
        } else if (closed) {
          const before = row ? outer * side + count - 1 : (count - 1) * side + outer;
          beforeX = xs[before]; beforeY = ys[before];
        } else {
          beforeX = 2 * startX - endX; beforeY = 2 * startY - endY;
        }
        if (inner + 2 <= count) {
          const after = row ? start + 2 : start + 2 * side;
          afterX = xs[after]; afterY = ys[after];
        } else if (closed) {
          const after = row ? outer * side + 1 : side + outer;
          afterX = xs[after]; afterY = ys[after];
        } else {
          afterX = 2 * endX - startX; afterY = 2 * endY - startY;
        }
        if (path !== previousPath) path.moveTo(startX, startY);
        smoothPathSegment(path, beforeX, beforeY, startX, startY, endX, endY, afterX, afterY);
        previousPath = path;
      }
    }
  };

  await emit(true, l.projection === 'rosette');
  await emit(false, false);
  paths.forEach((path, i) => { if (path) ctx.paint(path, palette[i], l.lineWidth * 0.0015); });
}

async function drawMosaic<P extends GeometryPath>(ctx: Drawing<P>, l: Layer, field: ScalarField, seed: number, twist: number, count: number, work: Work) {
  const palette = colors(l.colors);
  const paths: (P | undefined)[] = new Array(palette.length), d = 1 / count, inset = 0.1 * d;
  const samples = gridSamples(l, field, count, count);
  const clip = ctx.clip;
  for (let j = 0; j < count; j++) {
    if (j % 8 === 0) await work.checkpoint();
    for (let i = 0; i < count; i++) {
      const u = i * d, v = j * d, value = samples.at(u + d / 2, v + d / 2, j * count + i);
    if (value < l.threshold) continue;
      const points = [[u + inset, v + inset], [u + d - inset, v + inset], [u + d - inset, v + d - inset], [u + inset, v + d - inset]]
        .map(([x, y]) => projectPoint(x, y, value, l, seed, twist));
      if (clip && (points.every(([x]) => x < clip.left) || points.every(([x]) => x > clip.right)
        || points.every(([, y]) => y < clip.top) || points.every(([, y]) => y > clip.bottom))) continue;
    const color = Math.min(palette.length - 1, Math.floor(value * (palette.length - 1)));
    const path = paths[color] ??= ctx.path();
      points.forEach((p, index) => {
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
const contourEdges = Array.from({ length: 16 }, (_, mask) => [0, 1, 2, 3].filter(edge =>
  Boolean(mask & (1 << edge)) !== Boolean(mask & (1 << ((edge + 1) % 4)))));
const alternateSaddleEdges = [1, 2, 3, 0];

function contourCrossing(edge: number, u: number, v: number, right: number, bottom: number, a: number, b: number, c: number, d: number, threshold: number): Point {
  switch (edge) {
    case 0: return [u + (right - u) * ((threshold - a) / (b - a)), v];
    case 1: return [right, v + (bottom - v) * ((threshold - b) / (c - b))];
    case 2: return [right + (u - right) * ((threshold - c) / (d - c)), bottom];
    default: return [u, bottom + (v - bottom) * ((threshold - d) / (a - d))];
  }
}

async function traceContours(l: Layer, field: ScalarField, count: number, work: Work): Promise<Contour[]> {
  const values = new Float32Array((count + 1) ** 2);
  const spacing = 1 / count, side = count + 1;
  for (let j = 0; j <= count; j++) for (let i = 0; i <= count; i++) values[j * side + i] = valueAt(field, i / count, j / count, l);
  const contours: Contour[] = [];
  for (let level = 0; level < l.contours; level++) {
    const threshold = l.threshold + (1 - l.threshold) * (level + 0.5) / l.contours;
    const segments: Segment[] = [];
    // Marching squares with interpolated crossings and center-based saddle resolution.
    for (let j = 0; j < count; j++) {
      if (j % 8 === 0) await work.checkpoint();
      const v = j / count, bottom = v + spacing;
      for (let i = 0; i < count; i++) {
        const k = j * side + i;
        const a = values[k], b = values[k + 1], c = values[k + side + 1], d = values[k + side];
        const mask = Number(a >= threshold) | (Number(b >= threshold) << 1) | (Number(c >= threshold) << 2) | (Number(d >= threshold) << 3);
        if (mask === 0 || mask === 15) continue;
        const u = i / count, right = u + spacing;
        let edges = contourEdges[mask];
        if (edges.length === 4 && ((a + b + c + d) / 4 >= threshold) === (a >= threshold)) edges = alternateSaddleEdges;
        for (let edge = 0; edge < edges.length; edge += 2) {
          segments.push([
            contourCrossing(edges[edge], u, v, right, bottom, a, b, c, d, threshold),
            contourCrossing(edges[edge + 1], u, v, right, bottom, a, b, c, d, threshold),
          ]);
        }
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
      const first = chain[0], last = chain.at(-1)!;
      const closed = first === last || Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-8;
      if (closed) points[points.length - 1] = points[0];
      if (ctx.clip && strokeOutside(points, ctx.clip)) continue;
      if (ctx.clip) traceVisibleContour(path, points, closed, ctx.clip);
      else {
        path.moveTo(...points[0]);
        for (let i = 0; i + 1 < points.length; i++) smoothSegment(path, points, i, closed);
        if (closed) path.closePath();
      }
    }
    ctx.paint(path, palette[level], l.lineWidth * 0.0015);
  }
}

function traceVisibleContour(path: GeometryPath, points: Point[], closed: boolean, clip: Bounds) {
  const segments = points.length - 1;
  // If part of a loop is hidden, cut it there so its original seam keeps a smooth join.
  let first = 0;
  if (closed) {
    const hidden = points.findIndex((point, i) => i < segments && segmentOutside(clip, point, points[i + 1]));
    if (hidden >= 0) first = hidden + 1;
  }
  let connected = false;
  for (let offset = 0; offset < segments; offset++) {
    const i = (first + offset) % segments;
    if (segmentOutside(clip, points[i], points[i + 1])) {
      connected = false;
      continue;
    }
    if (!connected) path.moveTo(...points[i]);
    smoothSegment(path, points, i, closed);
    connected = true;
  }
  if (closed && first === 0) path.closePath();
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

function layerDetail(layer: Layer, quality = 1) {
  return Math.max(layer.style === 'mosaic' ? 16 : 20, Math.floor(layer.detail / quality));
}

type GeometryView = { viewport: FrameViewport; rotation: number };

async function buildArtwork<P extends GeometryPath, T>(project: Project, options: RenderOptions, work: Work,
  path: () => P, paint: (path: P, style: Style) => T | undefined, reuseFields = false, view?: GeometryView): Promise<Scene<T>> {
  const time = options.time ?? project.motion.time;
  const scene: Scene<T> = { layers: [], notices: {}, empty: true, seed: project.seed };
  const quality = options.quality ?? 1;
  for (const layer of project.layers) {
    if (!layer.visible || layer.opacity === 0) continue;
    await work.checkpoint(`Drawing ${layer.name}`);
    const count = layerDetail(layer, quality);
    const { field, notices } = reuseFields ? await frameField(layer, project.seed, time, count, work)
      : await evaluatePipeline(layer.relations, layer.detail, project.seed, time, work);
    Object.assign(scene.notices, notices);
    if (!layer.relations.some(r => r.kind === 'source' && r.enabled)) continue;
    const paths: T[] = [], { rotation, twist } = layerPose(project, layer, time);
    const unit = view ? Math.min(view.viewport.artWidth, view.viewport.artHeight) * 0.61 * layer.scale : 0;
    const clip = view && layerViewport(view.viewport, unit, rotation + view.rotation,
      layer.lineWidth * 0.00075 + 2 / (view.viewport.scale * unit * view.viewport.density));
    await drawLayer({
      path,
      clip,
      paint(geometry, color, width) {
        const result = paint(geometry, { color, stroke: width > 0, width });
        if (result !== undefined) paths.push(result);
      },
    }, layer, field, project.seed, twist, count, work);
    scene.layers.push({ id: layer.id, name: layer.name, rotation, scale: layer.scale, opacity: layer.opacity, blend: layer.blend, paths });
    if (paths.length) scene.empty = false;
  }
  return scene;
}

export async function buildMeshScene(project: Project, options: RenderOptions, work: Work, view?: GeometryView): Promise<MeshScene> {
  const time = options.time ?? project.motion.time;
  const quality = options.quality ?? 1;
  const records: { layer: number; path: MeshPath; color: string; width: number }[] = [];
  const scene: MeshScene = { layers: [], notices: {}, empty: true, seed: project.seed };
  for (const layer of project.layers) {
    if (!layer.visible || layer.opacity === 0) continue;
    await work.checkpoint(`Drawing ${layer.name}`);
    const count = layerDetail(layer, quality);
    const { field, notices } = await frameField(layer, project.seed, time, count, work);
    Object.assign(scene.notices, notices);
    if (!layer.relations.some(r => r.kind === 'source' && r.enabled)) continue;
    const { rotation, twist } = layerPose(project, layer, time);
    const unit = 0.61 * layer.scale;
    const clipUnit = view ? Math.min(view.viewport.artWidth, view.viewport.artHeight) * unit : 0;
    const tolerance = view ? Math.max(meshCurveTolerance, 0.5 / Math.max(0.01, view.viewport.scale * view.viewport.density)) : meshCurveTolerance;
    const clip = view ? layerViewport(view.viewport, clipUnit, rotation + view.rotation,
      layer.lineWidth * 0.00075 + 2 / (view.viewport.scale * clipUnit * view.viewport.density)) : undefined;
    const layerIndex = scene.layers.length;
    await drawLayer({
      path: () => new MeshPath(unit, tolerance),
      clip,
      paint(geometry, color, width) {
        records.push({ layer: layerIndex, path: geometry, color, width });
      },
    }, layer, field, project.seed, twist, count, work);
    scene.layers.push({ id: layer.id, name: layer.name, rotation, scale: layer.scale,
      opacity: layer.opacity, blend: layer.blend, mesh: null! });
  }
  const writers = scene.layers.map(() => new MeshWriter());
  const total = Math.max(1, records.length);
  for (let index = 0; index < records.length; index++) {
    const record = records[index];
    const order = index === 0 ? 0 : index / (total - 1) * 0.75;
    record.path.emit(writers[record.layer], parseRenderColor(record.color), record.width, order);
    await work.checkpoint();
  }
  for (let index = 0; index < scene.layers.length; index++) {
    scene.layers[index].mesh = writers[index].data();
    if (scene.layers[index].mesh.indices.length) scene.empty = false;
  }
  return scene;
}

/** Geometry stays in normalized units and is independent of output pixel dimensions. */
export function buildScene(project: Project, options: RenderOptions = {}, work: Work = immediate): Promise<VectorScene> {
  return buildArtwork(project, options, work, () => new VectorPath(), (path, style) => {
    const d = path.toString();
    return d ? { ...style, d } : undefined;
  });
}

export function buildGeometry(project: Project, options: RenderOptions, work: Work, view?: GeometryView): Promise<GeometryScene> {
  return buildArtwork(project, options, work, () => new PackedPath(), (path, style) => {
    const commands = path.data();
    return commands.length ? { ...style, commands } : undefined;
  }, true, view);
}

export type FrameViewport = {
  width: number; height: number; density: number;
  artWidth: number; artHeight: number;
  x: number; y: number; scale: number;
};

type CanvasPaint = { path: Path2D; color: string; width: number };
const canvasPaths = new WeakMap<Layer, { field: ScalarField; twist: number; count: number; paths: CanvasPaint[] }>();
const staticFields = new WeakMap<Layer, Map<number, { seed: number; result: Awaited<ReturnType<typeof evaluatePipeline>> }>>();

async function frameField(layer: Layer, seed: number, time: number, size: number, work: Work) {
  let bySize = staticFields.get(layer);
  if (!bySize) staticFields.set(layer, bySize = new Map());
  const saved = bySize.get(size);
  if (saved?.seed === seed) return saved.result;
  const result = await evaluatePipeline(layer.relations, size, seed, time, work);
  if (!hasAutomaton(layer.relations) && !hasRelationAnimation(layer.relations)) bySize.set(size, { seed, result });
  return result;
}

function layerViewport(view: FrameViewport, unit: number, rotation: number, padding: number): Bounds {
  const scale = view.scale * unit;
  const cx = (view.width / 2 - view.x - view.artWidth * view.scale / 2) / scale;
  const cy = (view.height / 2 - view.y - view.artHeight * view.scale / 2) / scale;
  const cos = Math.cos(rotation), sin = Math.sin(rotation);
  const x = cx * cos + cy * sin, y = cy * cos - cx * sin;
  const halfWidth = view.width / (2 * scale), halfHeight = view.height / (2 * scale);
  const dx = halfWidth * Math.abs(cos) + halfHeight * Math.abs(sin) + padding;
  const dy = halfWidth * Math.abs(sin) + halfHeight * Math.abs(cos) + padding;
  return { left: x - dx, top: y - dy, right: x + dx, bottom: y + dy };
}

export async function drawFrame(
  ctx: OffscreenCanvasRenderingContext2D, project: Project, viewport: FrameViewport,
  time: number, work: Work,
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
  const cropAnimatedStrokes = project.motion.twist && project.motion.amplitude > 0
    && Math.min(width, height) < 0.55 * scale * Math.min(artWidth, artHeight);
  let empty = true;
  for (const layer of project.layers) {
    if (!layer.visible || layer.opacity === 0) continue;
    await work.checkpoint();
    const count = layerDetail(layer);
    const result = await frameField(layer, project.seed, time, count, work);
    const { field, notices: layerNotices } = result;
    Object.assign(notices, layerNotices);
    if (!layer.relations.some(relation => relation.kind === 'source' && relation.enabled)) continue;
    const { rotation, twist } = layerPose(project, layer, time);
    const layerUnit = unit * layer.scale;
    const clip = cropAnimatedStrokes && layer.style !== 'mosaic'
      ? layerViewport(viewport, layerUnit, rotation, layer.lineWidth * 0.00075 + 2 / (scale * layerUnit * Math.min(sx, sy)))
      : undefined;
    const previous = canvasPaths.get(layer);
    let paths = !clip && previous?.field === field && previous.twist === twist && previous.count === count ? previous.paths : undefined;
    if (!paths) {
      const paints: CanvasPaint[] = [];
      await drawLayer({
        path: () => new Path2D(),
        paint: (path, color, width) => paints.push({ path, color, width }),
        clip,
      }, layer, field, project.seed, twist, count, work);
      paths = paints;
      if (!clip) canvasPaths.set(layer, { field, twist, count, paths });
    }

    ctx.setTransform(scale * sx, 0, 0, scale * sy, x * sx, y * sy);
    ctx.translate(artWidth / 2, artHeight / 2);
    ctx.rotate(rotation);
    ctx.scale(layerUnit, layerUnit);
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
