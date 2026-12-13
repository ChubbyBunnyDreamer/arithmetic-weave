import { Application, Container, DOMAdapter, WebWorkerAdapter } from 'pixi.js';
import 'pixi.js/advanced-blend-modes';
import type { FrameViewport, GeometryScene } from './render';
import { ArtworkMesh, ArtworkShader } from './pixi-mesh';
import { buildMeshData, MeshWriterPair, rectangleMeshData } from './mesh-geometry';

export class PixiArtwork {
  private readonly artwork = new Container();
  private readonly background: ArtworkMesh;
  private readonly layers = new Container();
  private readonly meshById = new Map<string, ArtworkMesh>();
  private writerPool: MeshWriterPair[] = [];
  private readonly shader = new ArtworkShader();
  private hasScene = false;

  private constructor(private readonly app: Application, private readonly canvas: OffscreenCanvas) {
    this.background = new ArtworkMesh(rectangleMeshData('#000000', 1, 1), this.shader);
    this.artwork.addChild(this.background, this.layers);
    this.app.stage.addChild(this.artwork);
  }

  static async create(canvas: OffscreenCanvas, preserveDrawingBuffer = false) {
    DOMAdapter.set(WebWorkerAdapter);
    const context = canvas.getContext('webgl2', {
      antialias: true,
      stencil: true,
      powerPreference: 'low-power',
      preserveDrawingBuffer,
    });
    if (!context) throw new Error('WebGL 2 is unavailable in the rendering worker.');
    const app = new Application();
    await app.init({ canvas, context, preference: 'webgl', preferWebGLVersion: 2,
      antialias: true, autoStart: false, backgroundAlpha: 0, eventMode: 'none' });
    return new PixiArtwork(app, canvas);
  }

  setView(camera: FrameViewport, rotation: number, twist = 0, render = true) {
    const renderer = this.app.renderer;
    if (renderer.screen.width !== camera.width || renderer.screen.height !== camera.height || renderer.resolution !== camera.density) {
      renderer.resize(camera.width, camera.height, camera.density);
    }
    this.artwork.position.set(camera.x, camera.y);
    this.artwork.scale.set(camera.scale);
    this.shader.setPose(rotation, twist);
    if (render && this.hasScene) this.app.render();
  }

  draw(scene: GeometryScene, width: number, height: number, background: string, creation = false, transparent = false) {
    this.background.visible = !transparent;
    if (!transparent) this.background.update(rectangleMeshData(background, width, height));
    if (this.writerPool.length !== scene.layers.length) this.writerPool = scene.layers.map(() => new MeshWriterPair());
    const data = buildMeshData(scene, width, height, this.writerPool);
    const live = new Set<string>();
    for (let index = 0; index < scene.layers.length; index++) {
      const layer = scene.layers[index], meshData = data[index];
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
    this.shader.setCreationProgress(creation ? 0 : 1);
    this.app.render();
    this.hasScene = true;
  }

  finishCreation() {
    this.shader.setCreationProgress(1);
    this.app.render();
  }

  setCreationProgress(progress: number) {
    this.shader.setCreationProgress(progress);
    this.app.render();
  }

  async exportPng(scene: GeometryScene, width: number, height: number, background: string, transparent = false) {
    this.draw(scene, width, height, background, false, transparent);
    const gl = this.canvas.getContext('webgl2') as WebGL2RenderingContext | null;
    gl?.finish();
    return this.canvas.convertToBlob({ type: 'image/png' });
  }
}
