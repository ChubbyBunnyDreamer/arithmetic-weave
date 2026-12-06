import { parseProject, type Project } from './model';
import type { VectorScene } from './render';
const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
export function layerTransform(layer: VectorScene['layers'][number], width: number, height: number) {
  return `translate(${width / 2} ${height / 2}) rotate(${layer.rotation * 180 / Math.PI}) scale(${Math.min(width, height) * 0.61 * layer.scale})`;
}
export function svgDocument(scene: VectorScene, project: Project, width: number, height: number, transparent = false, recipe = true) {
  const groups = scene.layers.map(layer => `<g data-layer="${escape(layer.id)}" transform="${layerTransform(layer, width, height)}"><title>${escape(layer.name)}</title>${layer.paths.map(path => `<path d="${path.d}" ${path.stroke ? `fill="none" stroke="${path.color}" stroke-width="${path.width}" stroke-linecap="round" stroke-linejoin="round"` : `fill="${path.color}"`} opacity="${layer.opacity}" style="mix-blend-mode:${layer.blend === 'source-over' ? 'normal' : layer.blend}"/>`).join('')}</g>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" style="isolation:isolate"><title>${escape(project.name)}</title>${recipe ? `<metadata id="arithmetic-weave-project">${escape(JSON.stringify(project))}</metadata>` : ''}${transparent ? '' : `<rect width="${width}" height="${height}" fill="${project.background}"/>`}${groups}</svg>`;
}
/** Only our versioned recipe is imported. External SVG markup is never inserted into the UI. */
export function projectFromFile(text: string): Project {
  if (!text.trimStart().startsWith('<')) return parseProject(JSON.parse(text));
  const xml = new DOMParser().parseFromString(text, 'image/svg+xml');
  if (xml.querySelector('parsererror')) throw new Error('This SVG is not a valid XML document.');
  const metadata = xml.querySelector('metadata[id="arithmetic-weave-project"]');
  if (!metadata?.textContent) throw new Error('This SVG has no Arithmetic Weave recipe. Open an SVG exported by this studio.');
  return parseProject(JSON.parse(metadata.textContent));
}

/** Raster export uses the browser's SVG compositor, including identical opacity/blending. */
export async function rasterizeSVG(blob: Blob, width: number, height: number): Promise<Blob> {
  const image = new Image(), url = URL.createObjectURL(blob);
  try {
    image.src = url; await image.decode();
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D is needed for PNG export. SVG export is still available.');
    ctx.drawImage(image, 0, 0);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('PNG export failed. Try a smaller resolution.'))));
  } finally { URL.revokeObjectURL(url); }
}
