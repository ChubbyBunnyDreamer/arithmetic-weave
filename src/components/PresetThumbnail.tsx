import { useEffect, useRef, useState } from 'react';
import type { Project } from '../lib/model';
import { buildScene, type VectorScene } from '../lib/render';
import VectorArtwork from './VectorArtwork';

// Thumbnails are true SVG; a lazy serial queue avoids a worker per library item.
let queue = Promise.resolve();
export default function PresetThumbnail({ project }: { project: Project }) {
  const host = useRef<SVGSVGElement>(null);
  const [visible, setVisible] = useState(false), [scene, setScene] = useState<VectorScene | null>(null);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin: '100px' });
    observer.observe(host.current!); return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    queue = queue.catch(() => {}).then(async () => {
      if (cancelled) return;
      let last = performance.now();
      const checkpoint = async () => {
        if (cancelled) throw new DOMException('Thumbnail hidden', 'AbortError');
        if (performance.now() - last > 8) { await new Promise(resolve => setTimeout(resolve, 0)); last = performance.now(); }
      };
      // Simplify drawing only; changing lattice detail would change the recipe's domain.
      const quality = Math.max(1, ...project.layers.map(l => l.detail / 48));
      try { const result = await buildScene(project, { quality }, { checkpoint }); if (!cancelled) setScene(result); }
      catch { /* A hidden or invalid thumbnail does not stop the rest of the library. */ }
    });
    return () => { cancelled = true; };
  }, [visible, project]);
  return <svg ref={host} xmlns="http://www.w3.org/2000/svg" viewBox="0 0 260 180" aria-hidden="true" style={{ isolation: 'isolate' }}><VectorArtwork scene={scene} project={project} width={260} height={180} /></svg>;
}
