import { describe, expect, it } from 'vitest';
import { buildMeshScene } from '../src/lib/render';
import { immediate } from '../src/lib/pipeline';
import { rectangleMeshData } from '../src/lib/mesh-geometry';
import { GpuProgram } from 'pixi.js';
import { meshFragment, meshWgsl } from '../src/lib/pixi-mesh';
import { freshPreset } from '../src/lib/presets';

describe('GPU mesh batching', () => {
  it('converts every rendered path into one finite, indexed vertex bundle per layer', async () => {
    const project = freshPreset(3);
    for (const layer of project.layers) layer.detail = 20;
    const scene = await buildMeshScene(project, { time: 1.25, quality: 1 }, immediate);
    const meshes = scene.layers.map(layer => layer.mesh);
    expect(meshes).toHaveLength(scene.layers.length);
    for (const mesh of meshes) {
      const vertexCount = mesh.positions.length / 2;
      expect(vertexCount).toBeGreaterThan(0);
      expect(mesh.colors).toHaveLength(vertexCount * 4);
      expect(mesh.orders).toHaveLength(vertexCount);
      expect(mesh.indices.length % 3).toBe(0);
      for (const value of mesh.positions) expect(Number.isFinite(value)).toBe(true);
      for (const index of mesh.indices) expect(index).toBeLessThan(vertexCount);
      for (let i = 1; i < mesh.orders.length; i++) expect(mesh.orders[i]).toBeGreaterThanOrEqual(mesh.orders[i - 1]);
    }
  });

it('provides a WebGPU program with the creation uniform in bind group 2', () => {
    const program = GpuProgram.from({
      vertex: { source: meshWgsl, entryPoint: 'mainVertex' },
      fragment: { source: meshWgsl, entryPoint: 'mainFragment' },
    });
    expect(program.layout[2]?.creationUniforms).toBe(0);
  });

  it('keeps pose uniforms out of the WebGL fragment stage for Firefox', () => {
    expect(meshFragment).toContain('uniform float uCreationProgress;');
    expect(meshFragment).not.toContain('uPoseRotation');
    expect(meshFragment).not.toContain('uPoseTwist');
  });

  it('creates a reusable opaque background quad', () => {
    const mesh = rectangleMeshData('#123456', 320, 240);
    expect(mesh.positions).toEqual(new Float32Array([0, 0, 320, 0, 320, 240, 0, 240]));
    expect(Array.from(mesh.indices)).toEqual([0, 1, 2, 0, 2, 3]);
    expect(mesh.colors.subarray(0, 4)).toEqual(new Float32Array([0x12 / 255, 0x34 / 255, 0x56 / 255, 1]));
  });
});
