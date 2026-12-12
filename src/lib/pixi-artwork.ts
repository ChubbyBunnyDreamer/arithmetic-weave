import { Application, Container, DOMAdapter, Graphics, Rectangle, SmoothGraphics, Sprite, WebWorkerAdapter } from 'pixi.js';
import 'pixi.js/advanced-blend-modes';
import { PathCommand, type FrameViewport, type GeometryScene } from './render';

export class PixiArtwork {
  private readonly artwork = new Container();
  private readonly background = new Graphics();
  private readonly layers = new Container();
  private readonly sprite = new Container();
  private hasScene = false;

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

  draw(scene: GeometryScene, width: number, height: number, background: string) {
    for (const layer of this.layers.removeChildren()) layer.destroy({ children: true, context: true });
    for (const child of this.sprite.removeChildren()) child.destroy({ children: true, texture: true });
    this.background.clear().rect(0, 0, width, height).fill(background);
    this.layers.position.set(width / 2, height / 2);
    for (const layer of scene.layers) {
      const group = new Container();
      const unit = Math.min(width, height) * 0.61 * layer.scale;
      group.rotation = layer.rotation;
      for (const { commands, stroke, color, width } of layer.paths) {
        const path = new SmoothGraphics();
        path.alpha = layer.opacity;
        path.blendMode = layer.blend === 'source-over' ? 'normal' : layer.blend;
        for (let i = 0; i < commands.length;) {
          switch (commands[i++]) {
            case PathCommand.Move: path.moveTo(commands[i++] * unit, commands[i++] * unit); break;
            case PathCommand.Line: path.lineTo(commands[i++] * unit, commands[i++] * unit); break;
            case PathCommand.Cubic:
              path.bezierCurveTo(commands[i++] * unit, commands[i++] * unit,
                commands[i++] * unit, commands[i++] * unit, commands[i++] * unit, commands[i++] * unit, 0.95);
              break;
            case PathCommand.Close: path.closePath(); break;
          }
        }
        if (stroke) path.stroke({ color, width: width * unit, cap: 'round', join: 'round' });
        else path.fill(color);
        group.addChild(path);
      }
      this.layers.addChild(group);
    }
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

}
