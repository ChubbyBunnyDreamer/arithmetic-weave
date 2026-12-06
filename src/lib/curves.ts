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
  const key = (p: Point) => `${Math.round(p[0] * 1e9)},${Math.round(p[1] * 1e9)}`;
  const points = new Map<string, Point>(), neighbors = new Map<string, number[]>(), edges: [string, string][] = [];
  for (let i = 0; i < segments.length; i++) {
    if (i % 512 === 0) await checkpoint();
    const [a, b] = segments[i], start = key(a), end = key(b);
    if (start === end) continue;
    points.set(start, a); points.set(end, b);
    const id = edges.length; edges.push([start, end]);
    for (const p of [start, end]) { const adjacent = neighbors.get(p) ?? []; adjacent.push(id); neighbors.set(p, adjacent); }
  }
  const used = new Uint8Array(edges.length), paths: Point[][] = []; let visited = 0;
  const trace = async (start: string, edge: number) => {
    const path = [points.get(start)!]; let current = start, next: number | undefined = edge;
    while (next !== undefined && !used[next]) {
      if (++visited % 512 === 0) await checkpoint();
      used[next] = 1; const [a, b] = edges[next]; current = a === current ? b : a;
      path.push(points.get(current)!);
      if (current === start) break;
      next = neighbors.get(current)!.find(id => !used[id]);
    }
    if (path.length > 1) paths.push(path);
  };
  // Open chains first; then each remaining edge belongs to a closed component.
  for (const [start, adjacent] of neighbors) if (adjacent.length !== 2) for (const edge of adjacent) if (!used[edge]) await trace(start, edge);
  for (let i = 0; i < edges.length; i++) if (!used[i]) await trace(edges[i][0], i);
  return paths;
}
