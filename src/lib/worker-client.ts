import type { RenderRequest, RenderResponse } from '../render.worker';
import { buildScene, type VectorScene } from './render';
import { svgDocument, rasterizeSVG } from './svg';
const abort = () => new DOMException('Render cancelled', 'AbortError');

export class Renderer {
  private worker: Worker | null = null;
  private pending = new Map<number, { request: RenderRequest; resolve: (v: RenderResponse) => void; reject: (e: Error) => void; progress?: (message: string) => void }>();
  private nextId = 0;
  constructor() {
    try {
      this.worker = new Worker(new URL('../render.worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = ({ data }: MessageEvent<RenderResponse>) => {
        const task = this.pending.get(data.id); if (!task) return;
        if (data.progress) { task.progress?.(data.progress); return; }
        this.pending.delete(data.id);
        if (data.error) task.reject(new Error(data.error));
        else if (data.cancelled) task.reject(abort());
        else if (data.fallback) this.fallback(task.request, task.progress, data.scene, data.blob).then(task.resolve, task.reject);
        else task.resolve(data);
      };
      this.worker.onerror = event => {
        event.preventDefault(); this.worker?.terminate(); this.worker = null;
        for (const task of this.pending.values()) this.fallback(task.request, task.progress).then(task.resolve, task.reject);
        this.pending.clear();
      };
    } catch { this.worker = null; }
  }
  render(request: Omit<RenderRequest, 'id'>, progress?: (message: string) => void): Promise<RenderResponse> {
    this.cancel();
    const full = { ...request, id: ++this.nextId };
    if (!this.worker) return this.fallback(full, progress);
    return new Promise((resolve, reject) => { this.pending.set(full.id, { request: full, resolve, reject, progress }); this.worker!.postMessage(full); });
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
