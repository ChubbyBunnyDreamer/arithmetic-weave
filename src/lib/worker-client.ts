import type { FrameRequest, GeometryRequest, RenderRequest, RenderResponse } from '../render.worker';
import { buildScene, type FrameViewport, type VectorScene } from './render';
import { svgDocument, rasterizeSVG } from './svg';
import { renderPngWithPixi } from './gpu-export';
const abort = () => new DOMException('Render cancelled', 'AbortError');
type PendingRender = {
  request: RenderRequest | FrameRequest | GeometryRequest;
  resolve: (value: RenderResponse) => void;
  reject: (error: Error) => void;
  progress?: (message: string) => void;
  acceptsFrame?: () => boolean;
};

export class Renderer {
  private worker: Worker | null = null;
  private pending = new Map<number, PendingRender>();
  private nextId = 0;
  private frameProject?: RenderRequest['project'];
  constructor() {
    try {
      this.worker = new Worker(new URL('../render.worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = ({ data }: MessageEvent<RenderResponse>) => {
        const task = this.pending.get(data.id);
        if (!task) { data.frame?.bitmap.close(); return; }
        if (data.progress) { task.progress?.(data.progress); return; }
        this.pending.delete(data.id);
        if (data.frame && task.acceptsFrame?.() === false) {
          data.frame.bitmap.close();
          task.reject(abort());
          return;
        }
        if (data.error) task.reject(new Error(data.error));
        else if (data.cancelled) task.reject(abort());
        else if (data.fallback && task.request.type !== 'frame' && task.request.type !== 'geometry') this.fallback(task.request, task.progress, data.scene, data.blob).then(task.resolve, task.reject);
        else task.resolve(data);
      };
      this.worker.onerror = event => {
        event.preventDefault(); this.worker?.terminate(); this.worker = null;
        for (const task of this.pending.values()) {
          if (task.request.type === 'frame' || task.request.type === 'geometry') task.resolve({ id: task.request.id });
          else this.fallback(task.request, task.progress).then(task.resolve, task.reject);
        }
        this.pending.clear();
      };
    } catch { this.worker = null; }
  }
  async render(request: Omit<RenderRequest, 'id'>, progress?: (message: string) => void): Promise<RenderResponse> {
    this.cancel();
    const full = { ...request, id: ++this.nextId };
    if (!this.worker) return this.fallback(full, progress);
    if (request.type === 'export') {
      progress?.('Building full-detail GPU geometry…');
      const geometry = await this.drawGeometry(request.project, request.time, 1);
      if (geometry) {
        progress?.('Rendering PNG on the GPU…');
        const blob = await renderPngWithPixi(geometry, request.project, request.width, request.height, request.transparent === true);
        if (blob) return { id: full.id, blob };
      }
    }
    return this.request(full, progress);
  }
  async drawFrame(project: RenderRequest['project'], viewport: FrameViewport, time: number, acceptsFrame?: () => boolean) {
    if (!this.worker) return;
    const request: FrameRequest = { id: ++this.nextId, type: 'frame', viewport, time };
    if (this.frameProject !== project) request.project = project;
    this.frameProject = project;
    return (await this.request(request, undefined, acceptsFrame)).frame;
  }
  async drawGeometry(project: RenderRequest['project'], time: number, quality: number, view?: GeometryRequest['view']) {
    if (!this.worker) return;
    const request: GeometryRequest = { id: ++this.nextId, type: 'geometry', time, quality, view };
    if (this.frameProject !== project) request.project = project;
    this.frameProject = project;
    return (await this.request(request)).geometry;
  }
  private request(request: RenderRequest | FrameRequest | GeometryRequest, progress?: (message: string) => void, acceptsFrame?: () => boolean): Promise<RenderResponse> {
    return new Promise((resolve, reject) => {
      this.pending.set(request.id, { request, resolve, reject, progress, acceptsFrame });
      try { this.worker!.postMessage(request); }
      catch (error) { this.pending.delete(request.id); reject(error); }
    });
  }
  cancel() {
    ++this.nextId; this.worker?.postMessage({ type: 'cancel', id: this.nextId });
    for (const task of this.pending.values()) task.reject(abort()); this.pending.clear();
  }
  private async fallback(request: RenderRequest, progress?: (message: string) => void, existing?: VectorScene, svgBlob?: Blob): Promise<RenderResponse> {
    let last = performance.now();
    const checkpoint = async (message?: string) => {
      if (request.id !== this.nextId) throw abort();
      if (performance.now() - last > 8) { progress?.(message || 'Drawing vectors'); await new Promise(resolve => setTimeout(resolve, 0)); last = performance.now(); }
      if (request.id !== this.nextId) throw abort();
    };
    const scene = existing ?? (svgBlob ? null : await buildScene(request.project, request, { checkpoint }));
    await checkpoint();
    if (request.type === 'preview') return { id: request.id, scene: scene! };
    const vector = svgBlob ?? new Blob([svgDocument(scene!, request.project, request.width, request.height, request.transparent)], { type: 'image/svg+xml' });
    if (request.type === 'svg') return { id: request.id, blob: vector };
    progress?.('Rasterizing the SVG composition…');
    const blob = await rasterizeSVG(vector, request.width, request.height); await checkpoint();
    return { id: request.id, blob };
  }
  dispose() { this.cancel(); this.worker?.terminate(); this.worker = null; }
}
