import { describe, expect, it } from 'vitest';
import { buildMeshScene } from '../src/lib/render';
import { immediate } from '../src/lib/pipeline';
import { MeshPath, MeshWriter, rectangleMeshData, type MeshData } from '../src/lib/mesh-geometry';
import { GpuProgram } from 'pixi.js';
import { meshFragment, meshVertex, meshWgsl } from '../src/lib/pixi-mesh';
import { freshPreset, PRESETS } from '../src/lib/presets';

function validateMesh(mesh: MeshData, label: string) {
  const vertexCount = mesh.positions.length / 2;
  expect(vertexCount, `${label}: vertex count`).toBeGreaterThan(0);
  expect(mesh.colors, `${label}: color buffer`).toHaveLength(vertexCount * 4);
  expect(mesh.orders, `${label}: order buffer`).toHaveLength(vertexCount);
  expect(mesh.jointWeights, `${label}: joint-weight buffer`).toHaveLength(vertexCount);
  expect(mesh.jointDirections, `${label}: joint-direction buffer`).toHaveLength(vertexCount * 2);
  expect(mesh.indices.length, `${label}: index count`).toBeGreaterThanOrEqual(3);
  expect(mesh.indices.length % 3, `${label}: triangle count`).toBe(0);
  expect(new Set(mesh.indices).size, `${label}: every vertex is indexed`).toBe(vertexCount);

  let area = 0;
  for (let index = 0; index < mesh.indices.length; index += 3) {
    const a = mesh.indices[index] * 2;
    const b = mesh.indices[index + 1] * 2;
    const c = mesh.indices[index + 2] * 2;
    const triangleArea = Math.abs(
      (mesh.positions[a] * (mesh.positions[b + 1] - mesh.positions[c + 1])
        + mesh.positions[b] * (mesh.positions[c + 1] - mesh.positions[a + 1])
        + mesh.positions[c] * (mesh.positions[a + 1] - mesh.positions[b + 1])) / 2
    );
    expect(triangleArea, `${label}: degenerate triangle`).toBeGreaterThan(1e-12);
    area += triangleArea;
  }
  expect(area, `${label}: mesh area`).toBeGreaterThan(0);

  for (const value of mesh.positions) expect(Number.isFinite(value), `${label}: finite position`).toBe(true);
  for (const value of mesh.colors) expect(Number.isFinite(value), `${label}: finite color`).toBe(true);
  for (const index of mesh.indices) expect(index, `${label}: index range`).toBeLessThan(vertexCount);
  for (let index = 1; index < mesh.orders.length; index++) {
    expect(mesh.orders[index], `${label}: creation order`).toBeGreaterThanOrEqual(mesh.orders[index - 1]);
  }
}

function polygonRings(...rings: [number, number][][]) {
  const path = new MeshPath(1, 0.12);
  for (const points of rings) {
    points.forEach(([x, y], index) => {
      if (index === 0) path.moveTo(x, y);
      else path.lineTo(x, y);
    });
    path.closePath();
  }
  return path;
}

function meshFromPaths(paths: MeshPath[]) {
  const writer = new MeshWriter();
  for (const path of paths) path.emit(writer, [1, 0.5, 0.25], 0, 0);
  return writer.data();
}

function covered(mesh: MeshData, x: number, y: number) {
  for (let index = 0; index < mesh.indices.length; index += 3) {
    const a = mesh.indices[index] * 2, b = mesh.indices[index + 1] * 2, c = mesh.indices[index + 2] * 2;
    const crossU = (mesh.positions[b] - mesh.positions[a]) * (y - mesh.positions[a + 1])
      - (mesh.positions[b + 1] - mesh.positions[a + 1]) * (x - mesh.positions[a]);
    const crossV = (mesh.positions[c] - mesh.positions[b]) * (y - mesh.positions[b + 1])
      - (mesh.positions[c + 1] - mesh.positions[b + 1]) * (x - mesh.positions[b]);
    const crossW = (mesh.positions[a] - mesh.positions[c]) * (y - mesh.positions[c + 1])
      - (mesh.positions[a + 1] - mesh.positions[c + 1]) * (x - mesh.positions[c]);
    if (crossU >= -1e-9 && crossV >= -1e-9 && crossW >= -1e-9) return true;
    if (crossU <= 1e-9 && crossV <= 1e-9 && crossW <= 1e-9) return true;
  }
  return false;
}

describe('GPU mesh batching', () => {
  it('builds a valid indexed mesh for every layer of every preset', async () => {
    for (const [presetIndex, preset] of PRESETS.entries()) {
      const project = structuredClone(preset.project);
      for (const layer of project.layers) layer.detail = Math.min(layer.detail, 24);
      const scene = await buildMeshScene(project, { time: presetIndex * 0.13, quality: 1 }, immediate);
      expect(scene.layers.length, `${preset.id}: participating layers`).toBeGreaterThan(0);
      const ids = new Set<string>();
      for (const layer of scene.layers) {
        expect(ids.has(layer.id), `${preset.id}: unique layer id`).toBe(false);
        ids.add(layer.id);
        validateMesh(layer.mesh, `${preset.id}/${layer.id}`);
      }
    }
  });

  it('triangulates concave polygons without fan holes', () => {
    const mesh = meshFromPaths([polygonRings([
      [-5, -5], [5, -5], [5, 5], [1, 5], [1, -1], [-1, -1], [-1, 5], [-5, 5]
    ])]);
    validateMesh(mesh, 'concave polygon');
    expect(covered(mesh, 0, 3)).toBe(false);
    expect(covered(mesh, 0, -3)).toBe(true);
    expect(covered(mesh, 3, 0)).toBe(true);
    expect(covered(mesh, -3, 0)).toBe(true);
  });

  it('triangulates true polygon holes', () => {
    const mesh = meshFromPaths([polygonRings(
      [[-5, -5], [5, -5], [5, 5], [-5, 5]],
      [[-2, -2], [2, -2], [2, 2], [-2, 2]],
    )]);
    validateMesh(mesh, 'polygon with hole');
    expect(covered(mesh, 0, 4.5)).toBe(true);
    expect(covered(mesh, 4.5, 0)).toBe(true);
    expect(covered(mesh, 0, 0)).toBe(false);
  });

  it('triangulates nested even-odd rings as hole, island, and hole', () => {
    const mesh = meshFromPaths([polygonRings(
      [[-6, -6], [6, -6], [6, 6], [-6, 6]],
      [[-4, -4], [4, -4], [4, 4], [-4, 4]],
      [[-1, -1], [1, -1], [1, 1], [-1, 1]],
    )]);
    validateMesh(mesh, 'nested even-odd rings');
    expect(covered(mesh, 5, 0)).toBe(true);
    expect(covered(mesh, 0, 0)).toBe(true);
    expect(covered(mesh, 0, 2.5)).toBe(false);
    expect(covered(mesh, 2.5, 0)).toBe(false);
  });

  it('keeps disjoint mosaic polygons independent', () => {
    const mesh = meshFromPaths([polygonRings(
      [[-3, -1], [-1, -1], [-1, 1], [-3, 1]],
      [[1, -1], [3, -1], [3, 1], [1, 1]],
    )]);
    validateMesh(mesh, 'disjoint polygons');
    expect(covered(mesh, -2, 0)).toBe(true);
    expect(covered(mesh, 2, 0)).toBe(true);
    expect(covered(mesh, 0, 0)).toBe(false);
  });

  it('provides a WebGPU program with the creation uniform in bind group 2', () => {
    const program = GpuProgram.from({
      vertex: { source: meshWgsl, entryPoint: 'mainVertex' },
      fragment: { source: meshWgsl, entryPoint: 'mainFragment' },
    });
    expect(program.layout[2]?.creationUniforms).toBe(0);
  });

  it('breathes at mesh joints without rotating or shearing', () => {
    expect(meshFragment).toContain('uniform float uCreationProgress;');
    expect(meshFragment).not.toContain('uPoseBreath');
    expect(meshVertex).toContain('in float aJoint;');
    expect(meshVertex).toContain('in vec2 aJointDirection;');
    expect(meshVertex).toContain('float travelingWave = sin(uPosePhase');
    expect(meshVertex).toContain('distance(worldPosition, uRippleOrigin)');
    expect(meshVertex).toContain('aJointDirection * breathingDisplacement * aJoint');
    expect(meshVertex).not.toContain('aPosition * (1.0 + uPoseBreath)');
    expect(meshVertex).not.toContain('uPoseRotation');
    expect(meshVertex).not.toContain('uPoseTwist');
    expect(meshVertex).not.toMatch(/position\.x\s*\+[^;]*position\.y/);
    expect(meshVertex).not.toMatch(/position\.y\s*-[^;]*position\.x/);
    expect(meshWgsl).toContain('travelingWave');
    expect(meshWgsl).toContain('uRippleOrigin');
    expect(meshWgsl).toContain('aJointDirection');
    expect(meshWgsl).toContain('uPoseBreath');
    expect(meshVertex).toContain('uMeshOrigins[25]');
    expect(meshVertex).toContain('if (node >= uMeshActiveNodes) break;');
    expect(meshVertex).toContain('uMeshOffsets[25]');
    expect(meshVertex).toContain('worldToLocalVector(offset * falloff)');
    expect(meshWgsl).toContain('array<vec4<f32>, 25>');
    expect(meshWgsl).not.toContain('uPoseRotation');
    expect(meshWgsl).not.toContain('uPoseTwist');
  });

  it('weights stroke joints and pushes opposite stroke sides along their normals', () => {
    const path = new MeshPath(1, 0.12);
    path.moveTo(-1, 0);
    path.lineTo(0, 0);
    path.lineTo(1, 0.25);
    const writer = new MeshWriter();
    path.emit(writer, [1, 0.5, 0.25], 0.04, 0);
    const mesh = writer.data();
    // MeshPath emits a left/right pair for every centreline sample.
    const straightStart = mesh.jointWeights[0];
    const joint = mesh.jointWeights[2];
    const straightEnd = mesh.jointWeights[mesh.jointWeights.length - 1];
    expect(joint).toBeGreaterThan(straightStart);
    expect(joint).toBeGreaterThan(straightEnd);
    for (let index = 0; index < mesh.jointWeights.length; index += 2) {
      const leftX = mesh.jointDirections[index * 2];
      const leftY = mesh.jointDirections[index * 2 + 1];
      const rightX = mesh.jointDirections[(index + 1) * 2];
      const rightY = mesh.jointDirections[(index + 1) * 2 + 1];
      expect(leftX * rightX + leftY * rightY).toBeCloseTo(-1, 5);
      expect(Math.hypot(leftX, leftY)).toBeCloseTo(1, 5);
      expect(Math.hypot(rightX, rightY)).toBeCloseTo(1, 5);
    }
  });

  it('breathes filled polygon corners away from their local centroid', () => {
    const mesh = meshFromPaths([polygonRings([
      [-5, -5], [5, -5], [5, 5], [-5, 5],
    ])]);
    expect(mesh.jointWeights.length).toBeGreaterThan(0);
    for (const weight of mesh.jointWeights) expect(weight).toBeGreaterThan(0.5);
    for (let index = 0; index < mesh.jointWeights.length; index++) {
      const x = mesh.jointDirections[index * 2], y = mesh.jointDirections[index * 2 + 1];
      expect(Math.hypot(x, y)).toBeCloseTo(1, 5);
    }
  });

  it('creates a reusable opaque background quad', () => {
    const mesh = rectangleMeshData('#123456', 320, 240);
    validateMesh(mesh, 'background quad');
    expect(mesh.positions).toEqual(new Float32Array([0, 0, 320, 0, 320, 240, 0, 240]));
    expect(Array.from(mesh.indices)).toEqual([0, 1, 2, 0, 2, 3]);
    expect(mesh.colors.subarray(0, 4)).toEqual(new Float32Array([0x12 / 255, 0x34 / 255, 0x56 / 255, 1]));
  });
});
