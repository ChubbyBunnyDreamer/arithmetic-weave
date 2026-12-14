import type { PixiCommand, PixiReply } from '../pixi.worker';
import type { FrameViewport, MeshScene } from './render';
import type { MeshNetworkPose } from './pixi-mesh';

type Camera = Omit<FrameViewport, 'density'>;

function cloneMesh(mesh: MeshNetworkPose): MeshNetworkPose {
  return {
    origins: new Float32Array(mesh.origins),
    offsets: new Float32Array(mesh.offsets),
    count: mesh.count,
    radius: mesh.radius,
  };
}

export class PixiSurface {
  private readonly worker = new Worker(new URL('../pixi.worker.ts', import.meta.url), { type: 'module' });
  private readonly pending = new Map<number, { resolve: (value: PixiReply) => void; reject: (error: Error) => void }>();
  private nextId = 0;
  private disposed = false;
  private redraw = false;
  private creationProgress?: number;
  private creationPending = false;
  private breath = 0;
  private phase = 0;
  private ripple?: { x: number; y: number; age: number; strength: number };
  private mesh?: MeshNetworkPose;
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
      rotation: 0, twist: 0, phase: 0 }, scene.layers.flatMap(layer => [
        layer.mesh.positions.buffer, layer.mesh.colors.buffer, layer.mesh.orders.buffer, layer.mesh.jointWeights.buffer, layer.mesh.jointDirections.buffer, layer.mesh.indices.buffer,
      ]));
    if (!reply.blob) throw new Error('The GPU PNG export returned no image.');
    return reply.blob;
  }

  clear() {
    if (this.disposed) return;
    void this.send({ type: 'clear' });
  }

  setCamera(camera: Camera, resolutionScale = 1) {
    const displayDensity = devicePixelRatio || 1;
    // Render at least two samples per CSS pixel when the display provides only
    // one. Browser MSAA plus this supersampling removes staircase edges.
    const adaptiveDensity = displayDensity * Math.max(0.5, Math.min(1, resolutionScale));
    const supersampledDensity = Math.max(2, adaptiveDensity);
    this.camera = { ...camera, density: supersampledDensity };
    this.redraw = true;
    this.flushView();
  }

  setBreath(breath: number, phase: number, ripple: { x: number; y: number; age: number; strength: number } | undefined,
             mesh?: MeshNetworkPose, onPresented?: () => void) {
    const sameRipple = (!ripple && !this.ripple)
      || (ripple && this.ripple && ripple.x === this.ripple.x && ripple.y === this.ripple.y
        && ripple.age === this.ripple.age && ripple.strength === this.ripple.strength);
    if (this.breath === breath && this.phase === phase && sameRipple && !mesh) return;
    this.breath = breath;
    this.phase = phase;
    this.ripple = ripple;
    if (mesh) this.mesh = cloneMesh(mesh);
    this.onPresented = onPresented;
    this.redraw = true;
    this.flushView();
  }

  setMesh(mesh: MeshNetworkPose) {
    if (this.disposed) return;
    this.mesh = cloneMesh(mesh);
    this.redraw = true;
    this.flushView();
  }

  updateMesh(mesh: MeshNetworkPose) {
    if (this.disposed) return;
    this.mesh = cloneMesh(mesh);
    this.redraw = true;
  }

  clearMesh() {
    if (this.disposed) return;
    this.mesh = undefined;
    this.redraw = true;
    this.flushView();
  }

  async draw(scene: MeshScene, width: number, height: number, background: string, _rotation: number,
              creation = false, includeBackground = true) {
    if (!this.camera) throw new Error('The WebGL viewport is unavailable.');
    this.breath = 0;
    this.phase = 0;
    this.ripple = undefined;
    this.onPresented = undefined;
    this.redraw = false;
    await this.send({ type: 'draw', scene, width, height, background, rotation: 0, twist: this.breath,
      camera: this.camera, phase: 0, ripple: undefined, mesh: this.mesh, creation, includeBackground },
      scene.layers.flatMap(layer => [
        layer.mesh.positions.buffer, layer.mesh.colors.buffer, layer.mesh.orders.buffer, layer.mesh.jointWeights.buffer, layer.mesh.jointDirections.buffer, layer.mesh.indices.buffer,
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
    void this.send({ type: 'view', camera: this.camera, rotation: 0, twist: this.breath, phase: this.phase, ripple: this.ripple, mesh: this.mesh })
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
