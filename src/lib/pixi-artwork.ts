import { Application, Container, DOMAdapter, WebWorkerAdapter } from 'pixi.js';
import 'pixi.js/advanced-blend-modes';
import type { FrameViewport, MeshScene } from './render';
import { ArtworkMesh, ArtworkShader } from './pixi-mesh';
import { meshCurveTolerance, rectangleMeshData } from './mesh-geometry';

export type PixiMeshState = {
  id: string;
  attached: boolean;
  visible: boolean;
  alpha: number;
  vertexCount: number;
  indexCount: number;
};

export type PixiSceneState = {
  backgroundAttached: boolean;
  backgroundPose: { rotation: number; twist: number };
  backgroundVertexCount: number;
  backgroundIndexCount: number;
  meshCount: number;
  layerIds: string[];
  meshes: PixiMeshState[];
};

export class PixiArtwork {
  private readonly artwork = new Container();
  private readonly background: ArtworkMesh;
  private readonly layers = new Container();
  private readonly meshById = new Map<string, ArtworkMesh>();
  private readonly shader = new ArtworkShader();
  private readonly backgroundShader = new ArtworkShader();
  private camera: FrameViewport | null = null;
  private hasScene = false;

  private constructor(private readonly app: Application, private readonly canvas: OffscreenCanvas) {
    this.background = new ArtworkMesh(rectangleMeshData('#000000', 1, 1), this.backgroundShader);
    this.backgroundShader.setPose(0, 0);
    this.backgroundShader.setCreationProgress(1);
    this.artwork.addChild(this.background, this.layers);
    this.app.stage.addChild(this.artwork);
  }

  static async create(canvas: OffscreenCanvas, preserveDrawingBuffer = false) {
    DOMAdapter.set(WebWorkerAdapter);
    const app = new Application();
    await app.init({
      canvas,
      preference: ['webgpu', 'webgl'],
      antialias: true,
      autoStart: false,
      backgroundAlpha: 0,
      eventMode: 'none',
      powerPreference: 'high-performance',
      preserveDrawingBuffer,
    });
    return new PixiArtwork(app, canvas);
  }

  setView(camera: FrameViewport, rotation: number, twist = 0, render = true) {
    this.camera = camera;
    const renderer = this.app.renderer;
    if (renderer.screen.width !== camera.width || renderer.screen.height !== camera.height || renderer.resolution !== camera.density) {
      renderer.resize(camera.width, camera.height, camera.density);
    }
    this.artwork.position.set(camera.x, camera.y);
    this.artwork.scale.set(camera.scale);
    this.shader.setPose(rotation, twist);
    if (render && this.hasScene) this.app.render();
  }

  draw(scene: MeshScene, width: number, height: number, background: string, creation = false, transparent = false,
        includeBackground = true): PixiSceneState {
    // Keep an opaque, static background below blended artwork. It uses a
    // separate shader so motion pose transforms never move or shear it.
    if (includeBackground && !transparent) {
      this.background.update(rectangleMeshData(background, width, height));
      if (this.background.parent !== this.artwork) this.artwork.addChildAt(this.background, 0);
    } else this.background.removeFromParent();
    const live = new Set<string>();
    for (let index = 0; index < scene.layers.length; index++) {
      const layer = scene.layers[index], meshData = layer.mesh;
      live.add(layer.id);
      let mesh = this.meshById.get(layer.id);
      if (!meshData.indices.length) {
        if (mesh) {
          this.meshById.delete(layer.id);
          mesh.destroy({ children: true, context: true });
        }
        continue;
      }
      if (!mesh) {
        mesh = new ArtworkMesh(meshData, this.shader);
        this.meshById.set(layer.id, mesh);
        this.layers.addChild(mesh);
      } else mesh.update(meshData);
      mesh.alpha = layer.opacity;
      mesh.blendMode = layer.blend === 'source-over' ? 'normal' : layer.blend;
      mesh.rotation = layer.rotation;
    }
    for (const [id, mesh] of this.meshById) {
      if (live.has(id)) continue;
      this.meshById.delete(id);
      mesh.destroy({ children: true, context: true });
    }
    this.layers.position.set(width / 2, height / 2);
    this.layers.scale.set(Math.min(width, height));
    this.shader.setCreationProgress(creation ? 0 : 1);
    this.app.render();
    this.hasScene = true;
    return this.getSceneState();
  }

  clear(): PixiSceneState {
    // Detach, but do not destroy, the previous meshes. Pixi can otherwise leave
    // a render graph in a state where later meshes never appear in some
    // browsers. The detached meshes and their map entries are garbage-collected.
    this.layers.removeChildren();
    this.meshById.clear();
    if (this.background.parent !== this.artwork) this.artwork.addChildAt(this.background, 0);
    this.backgroundShader.setCreationProgress(1);
    this.shader.setCreationProgress(1);
    this.hasScene = false;
    this.app.render();
    return this.getSceneState();
  }

  getSceneState(): PixiSceneState {
    return {
      backgroundAttached: this.background.parent !== null,
      backgroundPose: this.backgroundShader.getPose(),
      backgroundVertexCount: this.background.geometry.getBuffer('aPosition').data.length / 2,
      backgroundIndexCount: this.background.geometry.indexBuffer.data.length,
      meshCount: this.meshById.size,
      layerIds: Array.from(this.meshById.keys()),
      meshes: Array.from(this.meshById, ([id, mesh]) => ({
        id,
        attached: mesh.parent === this.layers,
        visible: mesh.visible,
        alpha: mesh.alpha,
        vertexCount: mesh.geometry.getBuffer('aPosition').data.length / 2,
        indexCount: mesh.geometry.indexBuffer.data.length,
      })),
    };
  }

  finishCreation() {
    this.shader.setCreationProgress(1);
    this.app.render();
  }

  setCreationProgress(progress: number) {
    this.shader.setCreationProgress(progress);
    this.app.render();
  }

  async exportPng(scene: MeshScene, width: number, height: number, background: string, transparent = false) {
    this.draw(scene, width, height, background, false, transparent, true);
    const gl = this.canvas.getContext('webgl2') as WebGL2RenderingContext | null;
    gl?.finish();
    return this.canvas.convertToBlob({ type: 'image/png' });
  }
}
