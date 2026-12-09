export type Point = [number, number];
export type Segment = [Point, Point];

/** Interpolating cubic handles preserve the samples and smooth their joins.
 * Short-segment limits prevent a long adjacent span from producing loops. */
export function cubicHandles(before: Point, start: Point, end: Point, after: Point): [Point, Point] {
  const limit = Math.hypot(end[0] - start[0], end[1] - start[1]) * 0.5;
  const tangent = (x: number, y: number): Point => {
    const length = Math.hypot(x, y), scale = length > limit && length ? limit / length : 1;
    return [x * scale, y * scale];
  };
  const a = tangent((end[0] - before[0]) / 6, (end[1] - before[1]) / 6);
  const b = tangent((after[0] - start[0]) / 6, (after[1] - start[1]) / 6);
  return [[start[0] + a[0], start[1] + a[1]], [end[0] - b[0], end[1] - b[1]]];
}

/** Stitch marching-square segments before smoothing; fitting each isolated segment
 * would merely wrap a straight line in a cubic command and keep the same corners. */
export async function stitchContours(segments: Segment[], checkpoint: () => Promise<void>): Promise<Point[][]> {
  type Vertex = { point: Point; adjacent: number[] };
  const rows = new Map<number, Map<number, Vertex>>();
  const vertices: Vertex[] = [], edges: [Vertex, Vertex][] = [];
  function vertex(x: number, y: number, point: Point) {
    let row = rows.get(y);
    if (!row) {
      row = new Map();
      rows.set(y, row);
    }
    let result = row.get(x);
    if (result) result.point = point;
    else {
      result = { point, adjacent: [] };
      row.set(x, result);
      vertices.push(result);
    }
    return result;
  }
  for (let i = 0; i < segments.length; i++) {
    if (i % 512 === 0) await checkpoint();
    const [a, b] = segments[i];
    const ax = Math.round(a[0] * 1e9), ay = Math.round(a[1] * 1e9);
    const bx = Math.round(b[0] * 1e9), by = Math.round(b[1] * 1e9);
    if (ax === bx && ay === by) continue;
    const start = vertex(ax, ay, a), end = vertex(bx, by, b), id = edges.length;
    edges.push([start, end]);
    start.adjacent.push(id);
    end.adjacent.push(id);
  }
  const used = new Uint8Array(edges.length), paths: Point[][] = []; let visited = 0;
  const trace = async (start: Vertex, edge: number) => {
    const path = [start.point]; let current = start, next: number | undefined = edge;
    while (next !== undefined && !used[next]) {
      if (++visited % 512 === 0) await checkpoint();
      used[next] = 1; const [a, b] = edges[next]; current = a === current ? b : a;
      path.push(current.point);
      if (current === start) break;
      next = undefined;
      for (const id of current.adjacent) {
        if (used[id]) continue;
        next = id;
        break;
      }
    }
    if (path.length > 1) paths.push(path);
  };
  // Open chains first; then each remaining edge belongs to a closed component.
  for (const start of vertices) if (start.adjacent.length !== 2) for (const edge of start.adjacent) if (!used[edge]) await trace(start, edge);
  for (let i = 0; i < edges.length; i++) if (!used[i]) await trace(edges[i][0], i);
  return paths;
}
