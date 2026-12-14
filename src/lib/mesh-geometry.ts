import earcut from 'earcut';
type RGB = [number, number, number];
export type MeshData = {
  positions: Float32Array;
  colors: Float32Array;
  orders: Float32Array;
  jointWeights: Float32Array;
  jointDirections: Float32Array;
  indices: Uint32Array;
};

const maxBezierSegments = 12;
export const meshCurveTolerance = 0.12;

function parseColor(color: string): RGB {
  if (/^#[\da-f]{6}$/i.test(color)) return [parseInt(color.slice(1, 3), 16) / 255, parseInt(color.slice(3, 5), 16) / 255, parseInt(color.slice(5, 7), 16) / 255];
  const match = /rgba?\(([^)]+)\)/.exec(color);
  if (!match) throw new Error(`Unsupported render color: ${color}`);
  const parts = match[1].split(',').map(value => Number(value.trim()));
  if (parts.length < 3 || parts.some(value => !Number.isFinite(value))) {
    throw new Error(`Unsupported render color: ${color}`);
  }
  return [parts[0] / 255, parts[1] / 255, parts[2] / 255];
}

export class MeshWriter {
  positions = new Float32Array(4096);
  colors = new Float32Array(8192);
  orders = new Float32Array(4096);
  jointWeights = new Float32Array(4096);
  jointDirections = new Float32Array(8192);
  indices = new Uint32Array(8192);
  private vertexCount = 0;
  private indexCount = 0;

  private grow(required: number) {
    if (this.vertexCount + required <= this.positions.length / 2) return;
    let size = this.positions.length / 2;
    while (size < this.vertexCount + required) size *= 2;
    const positions = new Float32Array(size * 2); positions.set(this.positions); this.positions = positions;
    const colors = new Float32Array(size * 4); colors.set(this.colors); this.colors = colors;
    const orders = new Float32Array(size); orders.set(this.orders); this.orders = orders;
    const jointWeights = new Float32Array(size); jointWeights.set(this.jointWeights); this.jointWeights = jointWeights;
    const jointDirections = new Float32Array(size * 2); jointDirections.set(this.jointDirections); this.jointDirections = jointDirections;
  }

  vertex(x: number, y: number, color: RGB, order: number, jointWeight = 0, jointX = 0, jointY = 0) {
    this.grow(1);
    const index = this.vertexCount++;
    this.positions[index * 2] = x; this.positions[index * 2 + 1] = y;
    this.colors.set(color, index * 4); this.colors[index * 4 + 3] = 1;
    this.orders[index] = order;
    this.jointWeights[index] = Math.max(0, Math.min(1, jointWeight));
    this.jointDirections[index * 2] = jointX; this.jointDirections[index * 2 + 1] = jointY;
    return index;
  }

  triangle(a: number, b: number, c: number) {
    if (a === b || b === c || a === c) return;
    if (this.indexCount + 3 > this.indices.length) {
      const indices = new Uint32Array(this.indices.length * 2); indices.set(this.indices); this.indices = indices;
    }
    this.indices[this.indexCount++] = a; this.indices[this.indexCount++] = b; this.indices[this.indexCount++] = c;
  }

  data(): MeshData {
    return {
      positions: this.positions.subarray(0, this.vertexCount * 2),
      colors: this.colors.subarray(0, this.vertexCount * 4),
      orders: this.orders.subarray(0, this.vertexCount),
      jointWeights: this.jointWeights.subarray(0, this.vertexCount),
      jointDirections: this.jointDirections.subarray(0, this.vertexCount * 2),
      indices: this.indices.subarray(0, this.indexCount),
    };
  }
}

class FlatPath {
  points = new Float32Array(2048);
  pointCount = 0;
  starts: number[] = [];
  counts: number[] = [];
  closed: boolean[] = [];
  private open = false;

  private grow() {
    if (this.pointCount < this.points.length / 2) return;
    const points = new Float32Array(this.points.length * 2); points.set(this.points); this.points = points;
  }

  add(x: number, y: number) {
    this.grow();
    this.points[this.pointCount * 2] = x; this.points[this.pointCount++ * 2 + 1] = y;
  }

  begin() {
    if (this.open) return false;
    this.starts.push(this.pointCount); this.counts.push(0); this.closed.push(false);
    this.open = true;
    return true;
  }

  finish() {
    this.open = false;
  }

  close() {
    if (!this.open) return;
    this.closed[this.counts.length - 1] = true;
    this.open = false;
  }

  mark() {
    if (this.counts.length) this.counts[this.counts.length - 1] = this.pointCount - this.starts.at(-1)!;
  }
}

function cubicAt(a: number, b: number, c: number, d: number, t: number) {
  const inverse = 1 - t;
  return inverse * inverse * inverse * a + 3 * inverse * inverse * t * b +
    3 * inverse * t * t * c + t * t * t * d;
}

export class MeshPath {
  private readonly path = new FlatPath();
  private lastX = 0;
  private lastY = 0;

  constructor(private readonly unit: number, private readonly tolerance: number) {}

  moveTo(x: number, y: number) {
    this.lastX = x; this.lastY = y;
    this.path.finish();
    this.path.begin();
    this.path.add(x * this.unit, y * this.unit);
    this.path.mark();
  }

  lineTo(x: number, y: number) {
    if (this.path.begin()) this.path.add(this.lastX * this.unit, this.lastY * this.unit);
    this.lastX = x; this.lastY = y;
    this.path.add(x * this.unit, y * this.unit);
    this.path.mark();
  }

  bezierCurveTo(ax: number, ay: number, bx: number, by: number, x: number, y: number) {
    if (this.path.begin()) this.path.add(this.lastX * this.unit, this.lastY * this.unit);
    const segments = cubicSegmentCount(this.lastX, this.lastY, ax, ay, bx, by, x, y, this.unit, this.tolerance);
    for (let segment = 1; segment <= segments; segment++) {
      const t = segment / segments;
      this.path.add(cubicAt(this.lastX, ax, bx, x, t) * this.unit,
        cubicAt(this.lastY, ay, by, y, t) * this.unit);
    }
    this.lastX = x; this.lastY = y;
    this.path.mark();
  }

  closePath() {
    this.path.close();
  }

  emit(writer: MeshWriter, color: RGB, width: number, order: number) {
    if (width > 0) {
      for (let subpath = 0; subpath < this.path.starts.length; subpath++) {
        const count = this.path.counts[subpath];
        if (count < 2) continue;
        strokeSubpath(writer, this.path.points, this.path.starts[subpath], count,
          this.path.closed[subpath], color, order, width * this.unit);
      }
      return;
    }
    fillRings(writer, this.path, color, order);
  }
}

function distanceToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax, dy = by - ay;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSquared)) : 0;
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

function cubicSegmentCount(ax: number, ay: number, bx: number, by: number,
  cx: number, cy: number, dx: number, dy: number, unit: number, tolerance: number) {
  const x0 = ax * unit, y0 = ay * unit, x1 = bx * unit, y1 = by * unit;
  const x2 = cx * unit, y2 = cy * unit, x3 = dx * unit, y3 = dy * unit;
  const flatness = Math.max(distanceToSegment(x1, y1, x0, y0, x3, y3),
    distanceToSegment(x2, y2, x0, y0, x3, y3));
  const segments = Math.ceil(Math.sqrt(flatness / (8 * tolerance)));
  return Math.max(1, Math.min(maxBezierSegments, segments));
}

function smoothstep(edge0: number, edge1: number, value: number) {
  const t = Math.max(0, Math.min(1, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** A joint is a locally bendy span, not merely any sampled vertex. Straight
 * spans receive zero weight; corners and strongly curved joins approach one. */
function jointWeightAt(points: ArrayLike<number>, previous: number, current: number, next: number) {
  const ax = points[current * 2] - points[previous * 2];
  const ay = points[current * 2 + 1] - points[previous * 2 + 1];
  const bx = points[next * 2] - points[current * 2];
  const by = points[next * 2 + 1] - points[current * 2 + 1];
  const aLength = Math.hypot(ax, ay), bLength = Math.hypot(bx, by);
  if (!aLength || !bLength) return 0;
  const dot = (ax * bx + ay * by) / (aLength * bLength);
  const turn = Math.acos(Math.max(-1, Math.min(1, dot)));
  return smoothstep(0.035, 0.38, turn);
}

function strokeSubpath(writer: MeshWriter, points: Float32Array, start: number, count: number,
  closed: boolean, color: RGB, order: number, width: number) {
  if (count < 2 || width <= 0) return;
  const half = width / 2;
  const left = new Int32Array(count), right = new Int32Array(count);
  const end = start + count;
  for (let point = start; point < end; point++) {
    const x = points[point * 2], y = points[point * 2 + 1];
    const previous = closed ? (point === start ? end - 1 : point - 1) : Math.max(start, point - 1);
    const next = closed ? (point === end - 1 ? start : point + 1) : Math.min(end - 1, point + 1);
    let dx = points[next * 2] - points[previous * 2], dy = points[next * 2 + 1] - points[previous * 2 + 1];
    if (!closed && point === start) { dx = points[next * 2] - x; dy = points[next * 2 + 1] - y; }
    if (!closed && point === end - 1) { dx = x - points[previous * 2]; dy = y - points[previous * 2 + 1]; }
    const length = Math.hypot(dx, dy) || 1;
    const nx = -dy / length, ny = dx / length;
    const local = point - start;
    const jointWeight = jointWeightAt(points, previous, point, next);
    left[local] = writer.vertex(x + nx * half, y + ny * half, color, order, jointWeight, nx, ny);
    right[local] = writer.vertex(x - nx * half, y - ny * half, color, order, jointWeight, -nx, -ny);
  }
  for (let i = 0; i < count - 1; i++) {
    writer.triangle(left[i], right[i], left[i + 1]);
    writer.triangle(right[i], right[i + 1], left[i + 1]);
  }
  if (closed) {
    const last = count - 1;
    writer.triangle(left[last], right[last], left[0]);
    writer.triangle(right[last], right[0], left[0]);
  }
}

type FillRing = {
  points: number[];
  bounds: { left: number; top: number; right: number; bottom: number };
  area: number;
  parent: FillRing | null;
  depth: number;
};

function pointInPolygon(points: number[], x: number, y: number) {
  let inside = false;
  for (let i = 0, j = points.length / 2 - 1; i < points.length / 2; j = i++) {
    const xi = points[i * 2], yi = points[i * 2 + 1];
    const xj = points[j * 2], yj = points[j * 2 + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function ringContains(outer: FillRing, inner: FillRing) {
  const bounds = outer.bounds, point = inner.points;
  if (point[0] < bounds.left || point[0] > bounds.right || point[1] < bounds.top || point[1] > bounds.bottom) return false;
  return pointInPolygon(outer.points, point[0], point[1]);
}

function fillRings(writer: MeshWriter, path: FlatPath, color: RGB, order: number) {
  const rings: FillRing[] = [];
  for (let subpath = 0; subpath < path.starts.length; subpath++) {
    const start = path.starts[subpath], count = path.counts[subpath];
    if (count < 3) continue;
    const points: number[] = [];
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity, area = 0;
    for (let index = 0; index < count; index++) {
      const x = path.points[(start + index) * 2], y = path.points[(start + index) * 2 + 1];
      if (index && Math.abs(x - points[0]) < 1e-9 && Math.abs(y - points[1]) < 1e-9
        && Math.hypot(x - points[(points.length - 2)], y - points[points.length - 1]) < 1e-9) continue;
      points.push(x, y);
      left = Math.min(left, x); top = Math.min(top, y);
      right = Math.max(right, x); bottom = Math.max(bottom, y);
      if (index) {
        const previousX = points[(points.length - 4)] ?? x, previousY = points[points.length - 3] ?? y;
        area += (previousX * y - x * previousY) / 2;
      }
    }
    if (points.length < 6) continue;
    const firstX = points[0], firstY = points[1];
    const lastX = points[points.length - 2], lastY = points[points.length - 1];
    area += (lastX * firstY - firstX * lastY) / 2;
    rings.push({ points, bounds: { left, top, right, bottom }, area: Math.abs(area), parent: null, depth: 0 });
  }
  if (!rings.length) return;

  // Classify even-odd rings. Depth-zero rings are separate filled polygons;
  // odd-depth rings are holes in their immediate parent. This preserves mosaic
  // tiles as independent polygons while also triangulating true SVG holes.
  const sorted = [...rings].sort((a, b) => b.area - a.area);
  for (const ring of sorted) {
    for (const candidate of sorted) {
      if (candidate === ring || candidate.area <= ring.area || !ringContains(candidate, ring)) continue;
      if (!ring.parent || candidate.area < ring.parent.area) ring.parent = candidate;
    }
    ring.depth = ring.parent ? ring.parent.depth + 1 : 0;
  }

  for (const outer of rings.filter(ring => ring.depth % 2 === 0)) {
    const holes = rings.filter(ring => ring.parent === outer);
    const vertices: number[] = [], weights: number[] = [], directions: number[] = [];
    const holeIndices: number[] = [];
    for (const ring of [outer, ...holes]) {
      if (vertices.length) holeIndices.push(vertices.length / 2);
      const count = ring.points.length / 2;
      let centroidX = 0, centroidY = 0;
      for (let index = 0; index < count; index++) {
        centroidX += ring.points[index * 2];
        centroidY += ring.points[index * 2 + 1];
      }
      centroidX /= count; centroidY /= count;
      for (let index = 0; index < count; index++) {
        const previous = (index - 1 + count) % count;
        const next = (index + 1) % count;
        const weight = jointWeightAt(ring.points, previous, index, next);
        const dx = ring.points[index * 2] - centroidX;
        const dy = ring.points[index * 2 + 1] - centroidY;
        const length = Math.hypot(dx, dy) || 1;
        vertices.push(ring.points[index * 2], ring.points[index * 2 + 1]);
        weights.push(weight);
        directions.push(dx / length, dy / length);
      }
    }
    const triangles = earcut(vertices, holeIndices, 2);
    if (!triangles.length) continue;
    const indices: number[] = [];
    for (let index = 0; index < weights.length; index++) {
      indices.push(writer.vertex(vertices[index * 2], vertices[index * 2 + 1], color, order,
        weights[index], directions[index * 2], directions[index * 2 + 1]));
    }
    for (let index = 0; index < triangles.length; index += 3) {
      writer.triangle(indices[triangles[index]], indices[triangles[index + 1]], indices[triangles[index + 2]]);
    }
  }
}

export function rectangleMeshData(color: string, width: number, height: number): MeshData {
  const [r, g, b] = parseColor(color);
  const positions = new Float32Array([0, 0, width, 0, width, height, 0, height]);
  const colors = new Float32Array(16);
  for (let i = 0; i < 4; i++) colors.set([r, g, b, 1], i * 4);
  return {
    positions, colors,
    orders: new Float32Array(4),
    jointWeights: new Float32Array(4),
    jointDirections: new Float32Array(8),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
  };
}
