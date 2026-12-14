/// <reference lib="webworker" />
import { PixiArtwork, type PixiSceneState } from './lib/pixi-artwork';
import type { MeshNetworkPose } from './lib/pixi-mesh';
import type { FrameViewport, MeshScene } from './lib/render';

type Ripple = { x: number; y: number; age: number; strength: number };
type View = { camera: FrameViewport; rotation: number; twist: number; phase: number; ripple?: Ripple; mesh?: MeshNetworkPose };
export type PixiCommand = { type: 'init'; canvas: OffscreenCanvas; preserveDrawingBuffer?: boolean }
  | ({ type: 'view' } & View)
  | ({ type: 'draw'; scene: MeshScene; width: number; height: number; background: string; creation?: boolean; includeBackground?: boolean } & View)
  | { type: 'clear' }
  | ({ type: 'export'; scene: MeshScene; width: number; height: number; background: string; transparent?: boolean } & View)
  | { type: 'creation'; progress: number }
  | { type: 'finishCreation' };
export type PixiReply = { id: number; blob?: Blob; error?: string; sceneState?: PixiSceneState };

const worker = self as unknown as DedicatedWorkerGlobalScope;
let artwork: PixiArtwork;
worker.onmessage = async ({ data }: MessageEvent<PixiCommand & { id: number }>) => {
  const { id } = data;
  try {
    if (data.type === 'init') {
      artwork = await PixiArtwork.create(data.canvas, data.preserveDrawingBuffer === true);
      data.canvas.addEventListener('webglcontextlost', () => worker.postMessage({ id: 0, error: 'WebGL context lost.' }));
    } else if (data.type === 'view') artwork.setView(data.camera, data.rotation, data.twist, data.phase, data.ripple, data.mesh);
    else if (data.type === 'clear') worker.postMessage({ id, sceneState: artwork.clear() });
    else if (data.type === 'creation') artwork.setCreationProgress(data.progress);
    else if (data.type === 'finishCreation') artwork.finishCreation();
    else if (data.type === 'export') {
      artwork.setView(data.camera, data.rotation, data.twist, data.phase ?? 0, data.ripple, data.mesh, false);
      const blob = await artwork.exportPng(data.scene, data.width, data.height, data.background, data.transparent === true);
      worker.postMessage({ id, blob, sceneState: artwork.getSceneState() });
      return;
    }
    else {
      artwork.setView(data.camera, data.rotation, data.twist, data.phase ?? 0, data.ripple, data.mesh, false);
      const sceneState = artwork.draw(data.scene, data.width, data.height, data.background, data.creation === true,
        false, data.includeBackground !== false);
      worker.postMessage({ id, sceneState });
      return;
    }
    worker.postMessage({ id });
  } catch (error) {
    worker.postMessage({ id, error: error instanceof Error ? error.message : 'PixiJS rendering failed.' });
  }
};
