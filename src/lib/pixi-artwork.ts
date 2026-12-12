import { Application, Container, DOMAdapter, Filter, GlProgram, Graphics, Rectangle, SmoothGraphics, Sprite, UniformGroup, WebWorkerAdapter, defaultFilterVert, type Texture } from 'pixi.js';
import 'pixi.js/advanced-blend-modes';
import { PathCommand, type FrameViewport, type GeometryScene } from './render';

const creationDuration = 0.25;
const creationFragment = `
in vec2 vTextureCoord;
out vec4 finalColor;

uniform sampler2D uTexture;
uniform sampler2D uOrderTexture;
uniform float uProgress;
uniform float uDuration;

void main() {
  vec4 color = texture(uTexture, vTextureCoord);
  float start = texture(uOrderTexture, vTextureCoord).r;
  float local = clamp((uProgress - start) / uDuration, 0.0, 1.0);
  float reveal = local * local * (3.0 - 2.0 * local);
  finalColor = vec4(color.rgb * reveal, color.a * reveal);
}
`;

export class PixiArtwork {
  private readonly artwork = new Container();
  private readonly background = new Graphics();
  private readonly layers = new Container();
  private readonly sprite = new Container();
  private hasScene = false;
  private creationFilter: Filter | null = null;
  private creationOrderTexture?: Texture;

  private constructor(private readonly app: Application) {
    this.artwork.addChild(this.background, this.sprite);
    this.app.stage.addChild(this.artwork);
  }

  static async create(canvas: OffscreenCanvas) {
    DOMAdapter.set(WebWorkerAdapter);
    const context = canvas.getContext('webgl2', { antialias: true, stencil: true });
    if (!context) throw new Error('WebGL 2 is unavailable in the rendering worker.');
    const app = new Application();
    await app.init({ canvas, context, preference: 'webgl', preferWebGLVersion: 2,
      antialias: true, autoStart: false, backgroundAlpha: 0, eventMode: 'none' });
    return new PixiArtwork(app);
  }

  setView(camera: FrameViewport, rotation: number, twist = 0, render = true) {
    const renderer = this.app.renderer;
    if (renderer.screen.width !== camera.width || renderer.screen.height !== camera.height || renderer.resolution !== camera.density) {
      renderer.resize(camera.width, camera.height, camera.density);
    }
    this.artwork.position.set(camera.x, camera.y);
    this.artwork.scale.set(camera.scale);
    this.sprite.angle = rotation;
    this.sprite.skew.set(twist, -twist);
    if (render && this.hasScene) {
      this.app.render();
    }
  }

  draw(scene: GeometryScene, width: number, height: number, background: string, creation = false) {
    for (const layer of this.layers.removeChildren()) layer.destroy({ children: true, context: true });
    for (const child of this.sprite.removeChildren()) child.destroy({ children: true, texture: true });
    this.background.clear().rect(0, 0, width, height).fill(background);
    this.layers.position.set(width / 2, height / 2);
    this.creationFilter?.destroy();
    this.creationOrderTexture?.destroy(true);
    this.creationFilter = null;
    this.creationOrderTexture = undefined;
    let creationIndex = 0;
    const creationTotal = scene.layers.reduce((sum, layer) => sum + layer.paths.length, 0);
    const orderLayers = creation ? new Container() : null;
    if (orderLayers) orderLayers.position.set(width / 2, height / 2);
    for (const layer of scene.layers) {
      const group = new Container();
      const orderGroup = creation ? new Container() : null;
      const unit = Math.min(width, height) * 0.61 * layer.scale;
      group.rotation = layer.rotation;
      if (orderGroup) orderGroup.rotation = layer.rotation;
      for (const { commands, stroke, color, width } of layer.paths) {
        const path = new SmoothGraphics();
        const order = creation ? new SmoothGraphics() : null;
        path.alpha = layer.opacity;
        path.blendMode = layer.blend === 'source-over' ? 'normal' : layer.blend;
        let start = 0, orderColor = 0;
        if (order) {
          start = creationIndex === 0 ? 0 : creationIndex / Math.max(1, creationTotal - 1) * (1 - creationDuration);
          const shade = Math.max(0, Math.min(255, Math.round(start * 255)));
          orderColor = (shade << 16) | (shade << 8) | shade;
        }
        for (let i = 0; i < commands.length;) {
          switch (commands[i++]) {
            case PathCommand.Move: {
              const x = commands[i++] * unit, y = commands[i++] * unit;
              path.moveTo(x, y); order?.moveTo(x, y); break;
            }
            case PathCommand.Line: {
              const x = commands[i++] * unit, y = commands[i++] * unit;
              path.lineTo(x, y); order?.lineTo(x, y); break;
            }
            case PathCommand.Cubic: {
              const ax = commands[i++] * unit, ay = commands[i++] * unit;
              const bx = commands[i++] * unit, by = commands[i++] * unit;
              const x = commands[i++] * unit, y = commands[i++] * unit;
              path.bezierCurveTo(ax, ay, bx, by, x, y, 0.95);
              order?.bezierCurveTo(ax, ay, bx, by, x, y, 0.95); break;
            }
            case PathCommand.Close: path.closePath(); order?.closePath(); break;
          }
        }
        if (stroke) {
          path.stroke({ color, width: width * unit, cap: 'round', join: 'round' });
          order?.stroke({ color: orderColor, width: width * unit, cap: 'round', join: 'round' });
        } else {
          path.fill(color);
          order?.fill(orderColor);
        }
        group.addChild(path);
        if (order) orderGroup?.addChild(order);
        creationIndex++;
      }
      this.layers.addChild(group);
      if (orderGroup) orderLayers?.addChild(orderGroup);
    }
    if (creation && orderLayers) {
      const frame = new Rectangle(-width / 2, -height / 2, width, height);
      const textureOptions = { frame, resolution: this.app.renderer.resolution, antialias: true };
      const artworkTexture = this.app.renderer.textureGenerator.generateTexture({ target: this.layers, ...textureOptions });
      const orderTexture = this.app.renderer.textureGenerator.generateTexture({ target: orderLayers, ...textureOptions });
      const creationUniforms = new UniformGroup({
        uProgress: { value: 0, type: 'f32' },
        uDuration: { value: creationDuration, type: 'f32' },
      });
      const filter = new Filter({
        glProgram: GlProgram.from({ vertex: defaultFilterVert, fragment: creationFragment, name: 'arithmetic-creation-reveal' }),
        resources: { creationUniforms, uOrderTexture: orderTexture.source },
      });
      const artwork = new Sprite(artworkTexture);
      artwork.anchor.set(0.5);
      artwork.filters = [filter];
      this.creationFilter = filter;
      this.creationOrderTexture = orderTexture;
      this.sprite.position.set(width / 2, height / 2);
      this.sprite.addChild(artwork);
      this.layers.removeChildren().forEach(child => child.destroy({ children: true, context: true }));
      orderLayers.destroy({ children: true, context: true });
      this.app.render();
      this.hasScene = true;
      return;
    }
    if (this.layers.parent) this.layers.removeFromParent();
    const texture = this.app.renderer.textureGenerator.generateTexture({
      target: this.layers,
      frame: new Rectangle(-width / 2, -height / 2, width, height),
      resolution: this.app.renderer.resolution,
      antialias: true,
    });
    const artwork = new Sprite(texture);
    artwork.anchor.set(0.5);
    this.sprite.position.set(width / 2, height / 2);
    this.sprite.addChild(artwork);
    this.app.render();
    this.hasScene = true;
  }

  finishCreation() {
    const filter = this.creationFilter;
    if (!filter) return;
    for (const child of this.sprite.children) if (child instanceof Sprite) child.filters = [];
    filter.destroy();
    this.creationOrderTexture?.destroy(true);
    this.creationFilter = null;
    this.creationOrderTexture = undefined;
    this.app.render();
  }

  setCreationProgress(progress: number) {
    const filter = this.creationFilter;
    if (!filter) return;
    const uniforms = filter.resources.creationUniforms as { uniforms: { uProgress: number }; update: () => void };
    uniforms.uniforms.uProgress = Math.max(0, Math.min(1, progress));
    uniforms.update();
    this.app.render();
  }
}
