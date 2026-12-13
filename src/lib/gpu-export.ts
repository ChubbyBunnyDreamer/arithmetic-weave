import { PixiSurface } from './pixi-surface';
import type { GeometryScene } from './render';
import type { Project } from './model';

export async function renderPngWithPixi(scene: GeometryScene, project: Project, width: number, height: number, transparent: boolean) {
  const canvas = document.createElement('canvas');
  let failed = false;
  const surface = new PixiSurface(canvas, () => { failed = true; });
  try {
    await surface.init(true);
    if (failed) return null;
    return await surface.exportPng(scene, width, height, project.background, transparent);
  } catch {
    return null;
  } finally {
    surface.destroy();
  }
}
