import { memo, useEffect, useRef, useState } from 'react';
import type { Project } from '../lib/model';
import type { VectorScene } from '../lib/render';
import { Renderer } from '../lib/worker-client';
import VectorArtwork from './VectorArtwork';

// Serialize visible thumbnails on a dedicated worker so opening the library
// cannot cancel the editor's preview. Released projects can be garbage-collected.
let queue = Promise.resolve();
let renderer: Renderer | undefined;
const scenes = new WeakMap<Project, VectorScene>();

export default memo(function PresetThumbnail({ project, paused = false }: { project: Project; paused?: boolean }) {
  const host = useRef<SVGSVGElement>(null);
  const [visible, setVisible] = useState(false), [scene, setScene] = useState<VectorScene | null>(null);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin: '100px' });
    observer.observe(host.current!); return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!visible || paused) return;
    let cancelled = false, drawing = false;
    const render = () => { queue = queue.then(async () => {
      if (cancelled) return;
      const cached = scenes.get(project);
      if (cached) { setScene(cached); return; }
      renderer ??= new Renderer();
      drawing = true;
      const quality = project.layers.reduce((q, layer) => Math.max(q, layer.detail / 48), 1);
      const result = await renderer.render({ type: 'preview', project, quality, time: project.motion.time, width: 260, height: 180 });
      if (!cancelled && result.scene) { scenes.set(project, result.scene); setScene(result.scene); }
    }).catch(() => { /* An interrupted thumbnail leaves the next queued preview free to run. */ })
      .finally(() => { drawing = false; }); };
    const timer = window.setTimeout(render, 150);
    return () => { cancelled = true; clearTimeout(timer); if (drawing) renderer?.cancel(); };
  }, [visible, project, paused]);
  return <svg ref={host} xmlns="http://www.w3.org/2000/svg" viewBox="0 0 260 180" aria-hidden="true" style={{ isolation: 'isolate' }}><VectorArtwork scene={scene} background={project.background} width={260} height={180} /></svg>;
});
