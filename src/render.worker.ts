/// <reference lib="webworker" />
import { buildScene, type VectorScene } from './lib/render';
import { svgDocument } from './lib/svg';
import type { Project } from './lib/model';

export type RenderRequest = { id: number; type: 'preview' | 'export' | 'svg'; project: Project; width: number; height: number; time: number; quality: number; transparent?: boolean };
export type RenderResponse = { id: number; scene?: VectorScene; blob?: Blob; error?: string; fallback?: boolean; cancelled?: boolean; progress?: string };
let latest = 0;
self.onmessage = async ({ data }: MessageEvent<RenderRequest | { type: 'cancel'; id: number }>) => {
  latest = data.id;
  if (data.type === 'cancel') return;
  const { id, project, width, height, time, quality, transparent } = data;
  let lastYield = performance.now(), lastProgress = 0;
  const checkpoint = async (message?: string) => {
    if (latest !== id) throw new DOMException('Render cancelled', 'AbortError');
    const now = performance.now();
    if (message && now - lastProgress > 150) { self.postMessage({ id, progress: message }); lastProgress = now; }
    if (now - lastYield > 8) { await new Promise(resolve => setTimeout(resolve, 0)); lastYield = performance.now(); }
    if (latest !== id) throw new DOMException('Render cancelled', 'AbortError');
  };
  try {
    const scene = await buildScene(project, { time, quality }, { checkpoint });
    await checkpoint();
    if (data.type === 'preview') self.postMessage({ id, scene });
    else if (data.type === 'svg') self.postMessage({ id, blob: new Blob([svgDocument(scene, project, width, height, transparent)], { type: 'image/svg+xml' }) });
    else self.postMessage({ id, fallback: true, blob: new Blob([svgDocument(scene, project, width, height, transparent)], { type: 'image/svg+xml' }) });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') self.postMessage({ id, cancelled: true });
    else self.postMessage({ id, error: error instanceof Error ? error.message : 'The artwork could not be rendered.' });
  }
};
