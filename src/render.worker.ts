/// <reference lib="webworker" />
import { buildMeshScene, buildScene, drawFrame, type FrameViewport, type MeshScene, type VectorScene } from './lib/render';
import { immediate, type Work } from './lib/pipeline';
import { svgDocument } from './lib/svg';
import type { Project } from './lib/model';

export type RenderRequest = { id: number; type: 'preview' | 'export' | 'svg'; project: Project; width: number; height: number; time: number; quality: number; transparent?: boolean };
export type FrameRequest = { id: number; type: 'frame'; project?: Project; viewport: FrameViewport; time: number };
export type GeometryRequest = { id: number; type: 'geometry'; project?: Project; time: number; quality: number;
  view?: { viewport: FrameViewport; rotation: number } };
export type RenderResponse = {
  id: number; scene?: VectorScene; geometry?: MeshScene; blob?: Blob; error?: string; fallback?: boolean; cancelled?: boolean; progress?: string;
  frame?: Pick<VectorScene, 'notices' | 'empty'> & { bitmap: ImageBitmap };
};
let latest = 0;
let frameProject: Project | undefined;
let frameContext: OffscreenCanvasRenderingContext2D | null | undefined;
const worker = self as unknown as DedicatedWorkerGlobalScope;
worker.onmessage = async ({ data }: MessageEvent<RenderRequest | FrameRequest | GeometryRequest | { type: 'cancel'; id: number }>) => {
  latest = data.id;
  if (data.type === 'cancel') return;
  const { id, time } = data;
  let lastYield = performance.now(), lastProgress = 0;
  const checkpoint = async (message?: string) => {
    if (latest !== id) throw new DOMException('Render cancelled', 'AbortError');
    const now = performance.now();
    if (message && now - lastProgress > 150) { worker.postMessage({ id, progress: message }); lastProgress = now; }
    if (now - lastYield > 8) { await new Promise(resolve => setTimeout(resolve, 0)); lastYield = performance.now(); }
    if (latest !== id) throw new DOMException('Render cancelled', 'AbortError');
  };
  // Animated GPU geometry is frame-serialized. Cooperative yielding adds timer
  // latency and does not make the next frame arrive sooner, so let it run freely.
  const work: Work = data.type === 'geometry' ? immediate : { checkpoint };
  try {
    if (data.type === 'geometry') {
      if (data.project) frameProject = data.project;
      if (!frameProject) { worker.postMessage({ id }); return; }
      const geometry = await buildMeshScene(frameProject, data, work, data.view);
      worker.postMessage({ id, geometry }, geometry.layers.flatMap(layer => [
        layer.mesh.positions.buffer, layer.mesh.colors.buffer, layer.mesh.orders.buffer, layer.mesh.jointWeights.buffer, layer.mesh.jointDirections.buffer, layer.mesh.indices.buffer,
      ]));
      return;
    }
    if (data.type === 'frame') {
      if (data.project) frameProject = data.project;
      if (frameContext === undefined) {
        frameContext = typeof OffscreenCanvas === 'function' && typeof Path2D === 'function'
          ? new OffscreenCanvas(1, 1).getContext('2d') : null;
      }
      if (!frameContext || !frameProject) { worker.postMessage({ id }); return; }
      const { viewport } = data;
      const { canvas } = frameContext;
      const width = Math.max(1, Math.round(viewport.width * viewport.density));
      const height = Math.max(1, Math.round(viewport.height * viewport.density));
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      const frame = await drawFrame(frameContext, frameProject, viewport, time, { checkpoint });
      await checkpoint();
      const bitmap = canvas.transferToImageBitmap();
      try { worker.postMessage({ id, frame: { ...frame, bitmap } }, [bitmap]); }
      catch (error) { bitmap.close(); throw error; }
      return;
    }
    const { project, width, height, quality, transparent } = data;
    const scene = await buildScene(project, { time, quality }, { checkpoint });
    await checkpoint();
    if (data.type === 'preview') worker.postMessage({ id, scene });
    else if (data.type === 'svg') worker.postMessage({ id, blob: new Blob([svgDocument(scene, project, width, height, transparent)], { type: 'image/svg+xml' }) });
    else worker.postMessage({ id, fallback: true, blob: new Blob([svgDocument(scene, project, width, height, transparent)], { type: 'image/svg+xml' }) });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') worker.postMessage({ id, cancelled: true });
    else if (data.type === 'frame') { frameContext = null; worker.postMessage({ id }); }
    else worker.postMessage({ id, error: error instanceof Error ? error.message : 'The artwork could not be rendered.' });
  }
};
