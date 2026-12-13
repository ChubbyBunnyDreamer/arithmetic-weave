import type { PixiCommand, PixiReply } from '../pixi.worker';
import type { FrameViewport, MeshScene } from './render';

type Camera = Omit<FrameViewport, 'density'>;

export class PixiSurface {
  private readonly worker = new Worker(new URL('../pixi.worker.ts', import.meta.url), { type: 'module' });
  private readonly pending = new Map<number, { resolve: (value: PixiReply) => void; reject: (error: Error) => void }>();
  private nextId = 0;
  private disposed = false;
  private redraw = false;
  private creationProgress?: number;
  private creationPending = false;
  private rotation = 0;
  private twist = 0;
  private onPresented?: () => void;
  private camera?: FrameViewport;

  constructor(readonly canvas: HTMLCanvasElement, private readonly onFailure: () => void) {
    this.worker.onmessage = ({ data }: MessageEvent<PixiReply>) => {
      if (data.id === 0) { this.onFailure(); return; }
      const task = this.pending.get(data.id);
      this.pending.delete(data.id);
      if (data.error) task?.reject(new Error(data.error));
      else task?.resolve(data);
    };
    this.worker.onerror = event => { event.preventDefault(); this.onFailure(); };
  }

  init(preserveDrawingBuffer = false) {
    const canvas = this.canvas.transferControlToOffscreen();
    return this.send({ type: 'init', canvas, preserveDrawingBuffer }, [canvas]);
  }

  async exportPng(scene: MeshScene, width: number, height: number, background: string, transparent = false) {
    if (!this.camera) this.setCamera({ width, height, artWidth: width, artHeight: height, scale: 1, x: 0, y: 0 });
    const reply = await this.send({ type: 'export', scene, width, height, background, transparent,
      camera: { ...this.camera, width, height, artWidth: width, artHeight: height, scale: 1, x: 0, y: 0, density: 1 },
      rotation: 0, twist: 0 }, scene.layers.flatMap(layer => [
        layer.mesh.positions.buffer, layer.mesh.colors.buffer, layer.mesh.orders.buffer, layer.mesh.indices.buffer,
      ]));
    if (!reply.blob) throw new Error('The GPU PNG export returned no image.');
    return reply.blob;
  }

  clear() {
    if (this.disposed) return;
    void this.send({ type: 'clear' });
  }

  setCamera(camera: Camera, resolutionScale = 1) {
    this.camera = { ...camera, density: (devicePixelRatio || 1) * Math.max(0.5, Math.min(1, resolutionScale)) };
    this.redraw = true;
    this.flushView();
  }

  setPose(rotation: number, twist: number, onPresented?: () => void) {
    if (this.rotation === rotation && this.twist === twist) return;
    this.rotation = rotation;
    this.twist = twist;
    this.onPresented = onPresented;
    this.redraw = true;
    this.flushView();
  }

  async draw(scene: MeshScene, width: number, height: number, background: string, rotation: number,
              creation = false, includeBackground = true) {
    if (!this.camera) throw new Error('The WebGL viewport is unavailable.');
    this.rotation = rotation;
    this.twist = 0;
    this.onPresented = undefined;
    this.redraw = false;
    await this.send({ type: 'draw', scene, width, height, background, rotation, twist: this.twist, camera: this.camera,
      creation, includeBackground },
      scene.layers.flatMap(layer => [
        layer.mesh.positions.buffer, layer.mesh.colors.buffer, layer.mesh.orders.buffer, layer.mesh.indices.buffer,
      ]));
    this.flushView();
  }

  setCreationProgress(progress: number) {
    if (this.disposed) return;
    // Keep only the latest timestamp. If the worker is still presenting, skip
    // obsolete frames instead of queueing the short creation animation.
    this.creationProgress = progress;
    this.flushCreationProgress();
  }

  finishCreation() {
    if (this.disposed) return;
    void this.send({ type: 'finishCreation' });
  }

  private flushCreationProgress() {
    if (this.disposed || this.creationPending || this.creationProgress === undefined) return;
    // Consume the latest sample. Keeping it would re-send the same progress
    // after every worker reply and create an unbounded message feedback loop.
    const progress = this.creationProgress;
    this.creationProgress = undefined;
    this.creationPending = true;
    void this.send({ type: 'creation', progress }).then(() => {
      this.creationPending = false;
      this.flushCreationProgress();
    }, () => {
      this.creationPending = false;
      if (!this.disposed) this.onFailure();
    });
  }

  private flushView() {
    if (this.disposed || !this.camera || !this.redraw || this.pending.size) return;
    this.redraw = false;
    const presented = this.onPresented;
    this.onPresented = undefined;
    void this.send({ type: 'view', camera: this.camera, rotation: this.rotation, twist: this.twist })
      .then(() => {
        if (!this.disposed) presented?.();
        this.flushView();
      }, () => { if (!this.disposed) this.onFailure(); });
  }

  private send(command: PixiCommand, transfer: Transferable[] = []) {
    return new Promise<PixiReply>((resolve, reject) => {
      const id = ++this.nextId;
      if (this.disposed) { reject(new DOMException('Rendering stopped.', 'AbortError')); return; }
      this.pending.set(id, { resolve, reject });
      try { this.worker.postMessage({ ...command, id }, transfer); }
      catch (error) { this.pending.delete(id); reject(error); }
    });
  }

  destroy() {
    this.disposed = true;
    this.worker.terminate();
    for (const task of this.pending.values()) task.reject(new DOMException('Rendering stopped.', 'AbortError'));
    this.pending.clear();
    this.canvas.remove();
  }
}
