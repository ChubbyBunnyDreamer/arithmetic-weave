import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MutableRefObject } from 'react';
import { Expand, Focus, Minus, Plus } from 'lucide-react';
import type { Project } from '../lib/model';
import { hasRelationAnimation } from '../lib/relations';
import { dimensions } from '../lib/model';
import { Renderer } from '../lib/worker-client';
import type { VectorScene } from '../lib/render';
import VectorArtwork from './VectorArtwork';
import { IconButton } from './Controls';

type View = { zoom: number; x: number; y: number };
export default function Artboard({ project, playing, editing, clock, onError, onFrame, onNotices }: { project: Project; playing: boolean; editing: boolean; clock: MutableRefObject<number>; onError: (message: string) => void; onFrame: (time: number) => void; onNotices?: (notices: Record<string, string>) => void }) {
  const host = useRef<HTMLDivElement>(null), renderer = useRef<Renderer | null>(null);
  const [size, setSize] = useState<[number, number]>([600, 600]);
  const [view, setView] = useState<View>({ zoom: 1, x: 0, y: 0 });
  const [rendering, setRendering] = useState(true);
  const [scene, setScene] = useState<VectorScene | null>(null), [progress, setProgress] = useState('Weaving your composition…');
  const rotationGroup = useRef<SVGGElement>(null);
  const cancelPreview = useRef(() => {});
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pointerStart = useRef<{ view: View; distance: number; center: { x: number; y: number } } | null>(null);
  const callbacks = useRef({ onError, onFrame, onNotices }); callbacks.current = { onError, onFrame, onNotices };

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      // The editing viewport fills the workspace; export proportions must not clip it.
      setSize([Math.max(1, Math.round(width)), Math.max(1, Math.round(height))]);
    });
    observer.observe(host.current!); return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const engine = new Renderer();
    renderer.current = engine;
    return () => { engine.dispose(); renderer.current = null; };
  }, []);

  const [artWidth, artHeight] = dimensions(project.aspect, 1000);
  const speed = project.motion.rotate ? project.motion.speed : 0;
  useLayoutEffect(() => {
    // Rotation is common to all layers. Move the SVG group at display cadence
    // while the worker independently samples any time-dependent geometry.
    const position = () => rotationGroup.current?.setAttribute('transform',
      `rotate(${(playing ? clock.current : project.motion.time) * speed} ${artWidth / 2} ${artHeight / 2})`);
    position();
    if (!playing) return;
    let last = performance.now(), notified = last, frame = 0;
    const tick = (now: number) => {
      clock.current += Math.max(0, now - last) / 1000;
      last = now;
      if (speed) position();
      if (now - notified >= 250) { callbacks.current.onFrame(clock.current); notified = now; }
      frame = requestAnimationFrame(tick);
    };
    const resume = () => { last = performance.now(); };
    document.addEventListener('visibilitychange', resume);
    frame = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(frame); document.removeEventListener('visibilitychange', resume); };
  }, [playing, speed, clock, artWidth, artHeight, project.motion.time]);

  useEffect(() => {
    const engine = renderer.current!;
    const visible = project.layers.filter(layer => layer.visible && layer.opacity > 0);
    const dynamic = playing && ((project.motion.twist && project.motion.amplitude > 0) ||
      visible.some(layer => hasRelationAnimation(layer.relations)));
    // Keep a bounded number of drawing samples per layer during interaction.
    // The source lattice retains its full detail at every quality level.
    const previewQuality = visible.reduce((quality, layer) => Math.max(quality, layer.detail / 44), 1);
    const quality = Math.max(playing || editing ? previewQuality : 1, Math.sqrt(visible.length / 6));
    const recipe = { ...project, motion: { ...project.motion, rotate: false } };
    let stopped = false, busy = false, frame = 0, finished = false;
    const timer = window.setTimeout(() => { if (!finished && !stopped && !playing) setRendering(true); }, 250);
    const draw = async () => {
      busy = true;
      try {
        const result = await engine.render({ type: 'preview', project: recipe, width: artWidth, height: artHeight, time: playing ? clock.current : project.motion.time, quality },
          !playing ? message => { if (!stopped) setProgress(message); } : undefined);
        if (!stopped && result.scene) {
          setScene(result.scene);
          callbacks.current.onNotices?.(result.scene.notices);
          finished = true; setRendering(false);
        }
      } catch (e) {
        if (!stopped && !(e instanceof Error && e.name === 'AbortError')) {
          callbacks.current.onError(e instanceof Error ? e.message : 'Preview failed.');
          stop(); setRendering(false);
        }
      } finally { busy = false; }
    };
    // Keep at most one frame in flight, with no extra display-frame wait on completion.
    const tick = () => {
      if (stopped) return;
      if (!busy) void draw();
      if (dynamic) frame = requestAnimationFrame(tick);
    };
    function stop() {
      stopped = true; clearTimeout(timer); cancelAnimationFrame(frame); engine.cancel();
    }
    cancelPreview.current = stop;
    frame = requestAnimationFrame(tick);
    return stop;
  }, [project, playing, editing, clock, artWidth, artHeight]);

  const zoom = useCallback((factor: number) => setView(v => ({ ...v, zoom: Math.min(4, Math.max(0.5, v.zoom * factor)) })), []);
  useEffect(() => {
    const el = host.current!;
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) { event.preventDefault(); zoom(event.deltaY < 0 ? 1.08 : 1 / 1.08); }
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [zoom]);
  const reset = () => setView({ zoom: 1, x: 0, y: 0 });
  const fit = Math.max(0.001, Math.min((size[0] - 32) / artWidth, (size[1] - 28) / artHeight));
  const frameX = (size[0] - artWidth * fit) / 2, frameY = (size[1] - artHeight * fit) / 2;
  const beginPointers = () => {
    const pts = [...pointers.current.values()];
    if (!pts.length) { pointerStart.current = null; return; }
    const center = pts.length > 1 ? { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 } : pts[0];
    pointerStart.current = { view, distance: pts.length > 1 ? Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) : 0, center };
  };
  return <div className="artboard-shell">
    <div ref={host} className="artboard-host" onDoubleClick={reset}
      onPointerDown={e => { if ((e.target as Element).closest('button')) return; e.currentTarget.setPointerCapture(e.pointerId); pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY }); beginPointers(); }}
      onPointerMove={e => {
        if (!pointers.current.has(e.pointerId) || !pointerStart.current) return;
        pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const pts = [...pointers.current.values()], start = pointerStart.current;
        const center = pts.length > 1 ? { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 } : pts[0];
        const scale = pts.length > 1 && start.distance ? Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) / start.distance : 1;
        setView({ zoom: Math.min(4, Math.max(0.5, start.view.zoom * scale)), x: start.view.x + center.x - start.center.x, y: start.view.y + center.y - start.center.y });
      }} onPointerUp={e => { pointers.current.delete(e.pointerId); beginPointers(); }} onPointerCancel={e => { pointers.current.delete(e.pointerId); beginPointers(); }}>
      <svg className="artwork" xmlns="http://www.w3.org/2000/svg" viewBox={`${size[0] / 2 - size[0] / (2 * view.zoom) - view.x / view.zoom} ${size[1] / 2 - size[1] / (2 * view.zoom) - view.y / view.zoom} ${size[0] / view.zoom} ${size[1] / view.zoom}`} role="img" aria-label={`${project.name}, a generative arithmetic composition`} style={{ width: size[0], height: size[1], isolation: 'isolate' }}>
        <g className="artboard-content" transform={`translate(${frameX} ${frameY}) scale(${fit})`}>
          <rect width={artWidth} height={artHeight} fill={project.background} />
          <g ref={rotationGroup}><VectorArtwork background={false} scene={scene} project={project} width={artWidth} height={artHeight} /></g>
          <rect className="export-frame-guide" x={0} y={0} width={artWidth} height={artHeight} fill="none" stroke="#b9cba3" strokeOpacity={0.24} strokeWidth={1} strokeDasharray="5 5" vectorEffect="non-scaling-stroke" pointerEvents="none" />
        </g>
      </svg>
      {rendering && <div className="render-status" role="status"><span>{progress}</span><button className="button secondary" onClick={() => { cancelPreview.current(); setRendering(false); }}>Cancel render</button></div>}
      {!rendering && scene?.empty && <span className="empty-artwork">Add an enabled source to start weaving.</span>}
    </div>
    <div className="canvas-tools"><IconButton label="Zoom out" onClick={() => zoom(1 / 1.2)}><Minus size={15} /></IconButton><button className="zoom-value" onClick={reset} title="Reset view">{Math.round(view.zoom * 100)}%</button><IconButton label="Zoom in" onClick={() => zoom(1.2)}><Plus size={15} /></IconButton><span className="tool-divider" /><IconButton label="Fit artwork" onClick={reset}><Focus size={17} /></IconButton><IconButton label="Toggle fullscreen" onClick={() => { if (document.fullscreenElement) void document.exitFullscreen().catch(() => onError('Fullscreen is unavailable.')); else void host.current?.parentElement?.requestFullscreen?.().catch(() => onError('Fullscreen is unavailable in this browser.')); }}><Expand size={16} /></IconButton></div>
  </div>;
}
