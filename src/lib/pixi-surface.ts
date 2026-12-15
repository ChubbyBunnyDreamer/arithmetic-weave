import type { PixiCommand, PixiReply } from '../pixi.worker';
import type { FrameViewport, MeshScene } from './render';
import type { MeshNetworkPose } from './pixi-mesh';
import type { PixiArtwork } from './pixi-artwork';

type Camera = Omit<FrameViewport, 'density'>;
type Ripple = { x: number; y: number; age: number; strength: number };

function cloneMesh(mesh: MeshNetworkPose): MeshNetworkPose {
  return {
    origins: new Float32Array(mesh.origins),
    offsets: new Float32Array(mesh.offsets),
    count: mesh.count,
    radius: mesh.radius,
  };
}

/**
 * PixiJS renderer facade.
 *
 * Chromium and Firefox render in a dedicated Worker with an OffscreenCanvas.
 * Safari currently exposes WebGL on a normal canvas but not on an
 * OffscreenCanvas inside a Worker. The facade probes that capability once and
 * transparently uses the same PixiArtwork scene graph on Safari's main thread.
 * The rest of the application never needs to know which execution mode was
 * selected.
 */
export class PixiSurface {
  private worker: Worker | null = null;
  private readonly pending = new Map<number, { resolve: (value: PixiReply) => void; reject: (error: Error) => void }>();
  private nextId = 0;
  private disposed = false;
  private mode: 'worker' | 'main' = 'worker';
  private artwork?: PixiArtwork;
  private redraw = false;
  private creationProgress?: number;
  private creationPending = false;
  private breath = 0;
  private phase = 0;
  private ripple?: Ripple;
  private mesh?: MeshNetworkPose;
  private onPresented?: () => void;
  private camera?: FrameViewport;
  private mainFrame = 0;

  constructor(readonly canvas: HTMLCanvasElement, private readonly onFailure: () => void) {}

  /**
   * Ask a tiny, disposable Worker whether it can make a WebGL 2 or WebGPU
   * context on an OffscreenCanvas. Feature detection is preferable to user-agent
   * sniffing: a future Safari can move to the Worker path without a code change.
   */
  private static canRenderInWorker(): Promise<boolean> {
    return new Promise(resolve => {
      let worker: Worker | null = null;
      let url = '';
      let timer = 0;
      let settled = false;

      const finish = (supported: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        worker?.terminate();
        if (url) URL.revokeObjectURL(url);
        resolve(supported);
      };

      try {
        // A classic Blob Worker avoids loading the much larger Pixi bundle just
        // to answer this compatibility question.
        const source = `
          const canvas = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(1, 1) : null;
          const webgl = Boolean(canvas && canvas.getContext('webgl2'));
          const webgpu = typeof navigator !== 'undefined' && 'gpu' in navigator;
          postMessage(webgl || webgpu);
        `;
        url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
        worker = new Worker(url);
        worker.onmessage = ({ data }: MessageEvent<boolean>) => finish(data === true);
        worker.onerror = () => finish(false);
        timer = window.setTimeout(() => finish(false), 2000);
      } catch {
        finish(false);
      }
    });
  }

  async init(preserveDrawingBuffer = false) {
    if (await PixiSurface.canRenderInWorker()) {
      this.worker = new Worker(new URL('../pixi.worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = ({ data }: MessageEvent<PixiReply>) => {
        if (data.id === 0) { this.onFailure(); return; }
        const task = this.pending.get(data.id);
        this.pending.delete(data.id);
        if (data.error) task?.reject(new Error(data.error));
        else task?.resolve(data);
      };
      this.worker.onerror = event => { event.preventDefault(); this.onFailure(); };
      const canvas = this.canvas.transferControlToOffscreen();
      await this.send({ type: 'init', canvas, preserveDrawingBuffer }, [canvas]);
      this.canvas.dataset.renderMode = 'worker';
      return;
    }

    // Safari's compatible path. Dynamic import keeps Pixi's main-thread renderer
    // out of the initial payload for browsers that use the Worker path.
    this.mode = 'main';
    const { PixiArtwork } = await import('./pixi-artwork');
    this.artwork = await PixiArtwork.create(this.canvas, preserveDrawingBuffer);
    this.canvas.dataset.renderMode = 'main';
  }

  async exportPng(scene: MeshScene, width: number, height: number, background: string, transparent = false) {
    if (!this.camera) this.setCamera({ width, height, artWidth: width, artHeight: height, scale: 1, x: 0, y: 0 });
    if (this.mode === 'main') return this.artwork!.exportPng(scene, width, height, background, transparent);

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
    if (this.mode === 'main') {
      this.artwork?.clear();
      return;
    }
    void this.send({ type: 'clear' });
  }

  setCamera(camera: Camera, resolutionScale = 1) {
    const displayDensity = devicePixelRatio || 1;
    // Render at least two samples per CSS pixel when the display provides only
    // one. Browser MSAA plus this supersampling removes staircase edges.
    const adaptiveDensity = displayDensity * Math.max(0.5, Math.min(1, resolutionScale));
    const supersampledDensity = Math.max(2, adaptiveDensity);
    this.camera = { ...camera, density: supersampledDensity };
    if (this.mode === 'main') {
      this.scheduleMainView();
      return;
    }
    this.redraw = true;
    this.flushView();
  }

  setBreath(breath: number, phase: number, ripple: Ripple | undefined,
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
    if (this.mode === 'main') {
      this.scheduleMainView(onPresented);
      return;
    }
    this.redraw = true;
    this.flushView();
  }

  setMesh(mesh: MeshNetworkPose) {
    if (this.disposed) return;
    this.mesh = cloneMesh(mesh);
    if (this.mode === 'main') {
      this.scheduleMainView();
      return;
    }
    this.redraw = true;
    this.flushView();
  }

  updateMesh(mesh: MeshNetworkPose) {
    if (this.disposed) return;
    this.mesh = cloneMesh(mesh);
    if (this.mode !== 'main') this.redraw = true;
  }

  clearMesh() {
    if (this.disposed) return;
    this.mesh = undefined;
    if (this.mode === 'main') {
      this.scheduleMainView();
      return;
    }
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
    if (this.mode === 'main') {
      this.cancelMainFrame();
      this.artwork!.draw(scene, width, height, background, creation, false, includeBackground);
      return;
    }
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
    if (this.mode === 'main') {
      this.artwork?.setCreationProgress(progress);
      return;
    }
    // Keep only the latest timestamp. If the worker is still presenting, skip
    // obsolete frames instead of queueing the short creation animation.
    this.creationProgress = progress;
    this.flushCreationProgress();
  }

  finishCreation() {
    if (this.disposed) return;
    if (this.mode === 'main') {
      this.artwork?.finishCreation();
      return;
    }
    void this.send({ type: 'finishCreation' });
  }

  private cancelMainFrame() {
    if (!this.mainFrame) return;
    cancelAnimationFrame(this.mainFrame);
    this.mainFrame = 0;
  }

  private scheduleMainView(onPresented?: () => void) {
    if (this.disposed || this.mode !== 'main' || this.mainFrame) return;
    const presented = onPresented ?? this.onPresented;
    this.onPresented = undefined;
    if (!this.artwork || !this.camera) {
      presented?.();
      return;
    }
    this.mainFrame = requestAnimationFrame(() => {
      this.mainFrame = 0;
      this.artwork!.setView(this.camera!, 0, this.breath, this.phase, this.ripple, this.mesh);
      presented?.();
    });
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
    if (this.disposed || this.mode !== 'worker' || !this.camera || !this.redraw || this.pending.size) return;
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
      if (this.disposed || !this.worker) { reject(new DOMException('Rendering stopped.', 'AbortError')); return; }
      this.pending.set(id, { resolve, reject });
      try { this.worker.postMessage({ ...command, id }, transfer); }
      catch (error) {
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  destroy() {
    this.disposed = true;
    this.cancelMainFrame();
    this.worker?.terminate();
    for (const task of this.pending.values()) task.reject(new DOMException('Rendering stopped.', 'AbortError'));
    this.pending.clear();
    this.artwork?.destroy();
    this.canvas.remove();
  }
}
