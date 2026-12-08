import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { Expand, Focus, Minus, Plus } from 'lucide-react';
import type { Project } from '../lib/model';
import { hasRelationAnimation } from '../lib/relations';
import { dimensions } from '../lib/model';
import { Renderer } from '../lib/worker-client';
import type { FrameViewport, VectorScene } from '../lib/render';
import VectorArtwork from './VectorArtwork';
import { IconButton } from './Controls';

type View = { zoom: number; x: number; y: number };
const initialView: View = { zoom: 1, x: 0, y: 0 };
const zoomSettleDelay = 650;

export default function Artboard({ project, playing, editing, clock, onError, onFrame, onNotices }: { project: Project; playing: boolean; editing: boolean; clock: MutableRefObject<number>; onError: (message: string) => void; onFrame: (time: number) => void; onNotices?: (notices: Record<string, string>) => void }) {
  const host = useRef<HTMLDivElement>(null), renderer = useRef<Renderer | null>(null);
  const [size, setSize] = useState<[number, number]>([600, 600]);
  const [view, setView] = useState(initialView), [rasterZoom, setRasterZoom] = useState(1);
  const pendingView = useRef(initialView);
  const viewFrame = useRef(0), zoomIdle = useRef(0);
  const [rendering, setRendering] = useState(true);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [showFrame, setShowFrame] = useState(false), [frameEmpty, setFrameEmpty] = useState(false);
  const settled = useRef<{ recipe: Project; time: number; quality: number; scene: VectorScene } | null>(null);
  const rotationPreview = useRef<{ recipe: Project; scene: VectorScene } | null>(null);
  const waitingForRotation = useRef(false);
  const canvasUnavailable = useRef(false);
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

  useLayoutEffect(() => {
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
      if (speed && !waitingForRotation.current && (!canvas.current || canvasUnavailable.current)) position();
      if (now - notified >= 250) { callbacks.current.onFrame(clock.current); notified = now; }
      frame = requestAnimationFrame(tick);
    };
    const resume = () => { last = performance.now(); };
    document.addEventListener('visibilitychange', resume);
    frame = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(frame); document.removeEventListener('visibilitychange', resume); };
  }, [playing, speed, clock, artWidth, artHeight, project.motion.time]);

  const fit = Math.max(0.001, Math.min((size[0] - 32) / artWidth, (size[1] - 28) / artHeight));
  const frameX = (size[0] - artWidth * fit) / 2, frameY = (size[1] - artHeight * fit) / 2;
  const viewport = useMemo((): Omit<FrameViewport, 'density'> => ({
    width: size[0], height: size[1], artWidth, artHeight, scale: fit * view.zoom,
    x: frameX * view.zoom + (1 - view.zoom) * size[0] / 2 + view.x,
    y: frameY * view.zoom + (1 - view.zoom) * size[1] / 2 + view.y,
  }), [size, artWidth, artHeight, fit, frameX, frameY, view]);

  const { layers, seed, background, aspect, motion } = project;
  const twist = motion.twist && motion.amplitude > 0;
  const participates = useMemo(() => layers.filter(layer => layer.visible && layer.opacity > 0
    && layer.relations.some(relation => relation.kind === 'source' && relation.enabled)), [layers]);
  const changesWithTime = participates.length > 0 && (twist || participates.some(layer => hasRelationAnimation(layer.relations)));
  const poseTime = changesWithTime ? motion.time : 0;
  const twistSpeed = twist ? motion.speed : 0;
  const amplitude = twist ? motion.amplitude : 0;
  // Time and global rotation do not change the cached SVG geometry for a static recipe.
  const recipe = useMemo((): Project => ({
    version: 2, name: '', layers, seed, background, aspect,
    motion: { rotate: false, twist, speed: twistSpeed, amplitude, time: 0 },
  }), [layers, seed, background, aspect, twist, twistSpeed, amplitude]);
  const frameRecipe = useMemo((): Project => ({
    ...recipe, motion: { ...recipe.motion, rotate: speed !== 0, speed: speed || twistSpeed },
  }), [recipe, speed, twistSpeed]);
  const rotating = playing && speed !== 0 && !changesWithTime;
  // At deep zoom, even rotating prebuilt SVG paths can trigger expensive
  // rasterization. The worker reuses the same paths and clips to the viewport.
  const rasterPlayback = playing && (changesWithTime || (rotating && view.zoom >= 2 && participates.length > 0));
  const frameViewport = rasterPlayback ? viewport : null;
  const frameBudget = useRef<{ recipe: Project; detail: number; resolution: number } | null>(null);
  const sceneQuality = editing ? participates.reduce((quality, layer) => Math.max(quality, layer.detail / 38), 1) : 1;
  const rotationQuality = participates.reduce((quality, layer) => Math.max(quality, layer.detail / 42), 1);

  useLayoutEffect(() => {
    const engine = renderer.current;
    if (!engine) return;
    const saved = settled.current?.recipe === recipe ? settled.current : null;
    const cachedRotation = rotationPreview.current?.recipe === recipe ? rotationPreview.current.scene : null;
    const denseRotation = rotating && !rasterPlayback && (cachedRotation !== null || !saved
      || saved.scene.layers.reduce((size, layer) => layer.paths.reduce((chars, path) => chars + path.d.length, size), 0) > 500_000);
    if (denseRotation && cachedRotation) {
      setScene(cachedRotation);
      setShowFrame(false);
      setRendering(false);
      return;
    }
    if (!rasterPlayback && !denseRotation && saved?.time === poseTime && saved.quality === sceneQuality) {
      setScene(saved.scene);
      setShowFrame(false);
      setRendering(false);
      return;
    }
    waitingForRotation.current = !!denseRotation;
    let stopped = false, callback = 0, finished = false;
    const timer = rasterPlayback ? undefined : window.setTimeout(() => { if (!finished && !stopped) setRendering(true); }, 250);
    const renderVector = async (time: number, quality: number) => {
      const result = await engine.render({ type: 'preview', project: recipe, width: artWidth, height: artHeight, time, quality },
        rasterPlayback ? undefined : message => { if (!stopped) setProgress(message); });
      if (stopped || !result.scene) return;
      if (denseRotation) {
        rotationPreview.current = { recipe, scene: result.scene };
        waitingForRotation.current = false;
      } else if (!rasterPlayback) settled.current = { recipe, time, quality, scene: result.scene };
      setScene(result.scene);
      setShowFrame(false);
      callbacks.current.onNotices?.(result.scene.notices);
      finished = true; setRendering(false);
    };

    let playbackDetail = 0, resolution = 1, cheapFrames = 0, slowFrames = 0;
    let previouslyEmpty: boolean | undefined;
    const maxDetail = Math.min(64, participates.reduce((max, layer) => Math.max(max, layer.detail), 16));
    const minDetail = Math.min(maxDetail, participates.length <= 3 ? 16 : 10);
    if (frameViewport) {
      const startDetail = participates.some(layer => layer.style === 'contours' && layer.contours >= 8) ? 20 : 26;
      const initialDetail = Math.max(minDetail, Math.round(startDetail / Math.sqrt(Math.max(1, participates.length / 2))));
      const previous = frameBudget.current?.recipe === frameRecipe ? frameBudget.current : null;
      playbackDetail = Math.min(maxDetail, previous?.detail ?? initialDetail);
      resolution = previous?.resolution ?? 1;
    }

    const draw = async () => {
      if (stopped) return;
      try {
        if (!frameViewport) { await renderVector(poseTime, denseRotation ? rotationQuality : sceneQuality); return; }
        if (document.hidden) return;
        const time = clock.current;
        if (!canvasUnavailable.current) {
          const start = performance.now();
          const density = Math.min(window.devicePixelRatio || 1, 960 / Math.max(frameViewport.width, frameViewport.height)) * resolution;
          const frame = await engine.drawFrame(frameRecipe, { ...frameViewport, density }, time, playbackDetail);
          if (stopped || document.hidden) { frame?.bitmap.close(); return; }
          if (frame && canvas.current) {
            const target = canvas.current, { bitmap } = frame;
            if (target.width !== bitmap.width) target.width = bitmap.width;
            if (target.height !== bitmap.height) target.height = bitmap.height;
            const bitmapContext = target.getContext('bitmaprenderer');
            if (bitmapContext) bitmapContext.transferFromImageBitmap(bitmap);
            else {
              const ctx = target.getContext('2d');
              if (!ctx) canvasUnavailable.current = true;
              else {
                ctx.globalCompositeOperation = 'copy';
                ctx.drawImage(bitmap, 0, 0);
              }
              bitmap.close();
            }
            if (!canvasUnavailable.current) {
              if (!finished) { setShowFrame(true); setRendering(false); finished = true; }
              if (previouslyEmpty !== frame.empty) setFrameEmpty(frame.empty);
              previouslyEmpty = frame.empty;
              callbacks.current.onNotices?.(frame.notices);
              const cost = performance.now() - start;
              slowFrames = cost > 14 ? slowFrames + 1 : 0;
              cheapFrames = cost < 9 ? cheapFrames + 1 : 0;
              if (slowFrames >= 3) {
                if (playbackDetail > minDetail) playbackDetail = Math.max(minDetail, Math.floor(playbackDetail * 0.82));
                else resolution = Math.max(0.45, resolution * 0.8);
                slowFrames = 0;
              } else if (cheapFrames >= 45) {
                if (resolution < 1) resolution = Math.min(1, resolution * 1.15);
                else playbackDetail = Math.min(maxDetail, playbackDetail + 2);
                cheapFrames = 0;
              }
              frameBudget.current = { recipe: frameRecipe, detail: playbackDetail, resolution };
              return;
            }
          }
          canvasUnavailable.current = true;
        }
        const detail = participates.reduce((quality, layer) => Math.max(quality, layer.detail / playbackDetail), 1);
        await renderVector(time, detail);
      } catch (error) {
        if (!stopped && !(error instanceof Error && error.name === 'AbortError')) {
          callbacks.current.onError(error instanceof Error ? error.message : 'Preview failed.');
          stop(); setRendering(false);
        }
      }
    };
    function stop() {
      stopped = true;
      waitingForRotation.current = false;
      clearTimeout(timer);
      cancelAnimationFrame(callback);
      document.removeEventListener('visibilitychange', resume);
      engine?.cancel();
    }
    function resume() {
      if (document.hidden) { cancelAnimationFrame(callback); return; }
      // An in-flight frame will schedule its successor when it completes.
      if (!drawing) callback = requestAnimationFrame(run);
    }
    let drawing = false;
    const run = async () => {
      if (drawing) return;
      drawing = true;
      try { await draw(); } finally {
        drawing = false;
        if (!stopped && rasterPlayback && (!rotating || !canvasUnavailable.current) && !document.hidden) {
          callback = requestAnimationFrame(run);
        }
      }
    };
    if (rasterPlayback) document.addEventListener('visibilitychange', resume);
    if (rasterPlayback || denseRotation) void run();
    else callback = requestAnimationFrame(run);
    return stop;
  }, [recipe, frameRecipe, poseTime, sceneQuality, rotating, rotationQuality, rasterPlayback, frameViewport, participates, artWidth, artHeight, clock]);

  const moveView = useCallback((next: View) => {
    const previous = pendingView.current;
    if (previous.zoom === next.zoom && previous.x === next.x && previous.y === next.y) return;
    pendingView.current = next;
    if (previous.zoom !== next.zoom || zoomIdle.current) {
      // Repaint the SVG once at the final scale. Until then, the compositor moves
      // and scales the existing surface without rasterizing the paths per event.
      clearTimeout(zoomIdle.current);
      zoomIdle.current = window.setTimeout(() => {
        zoomIdle.current = 0;
        setRasterZoom(pendingView.current.zoom);
      }, zoomSettleDelay);
    }
    if (!viewFrame.current) viewFrame.current = requestAnimationFrame(() => {
      viewFrame.current = 0;
      setView(pendingView.current);
    });
  }, []);
  useEffect(() => () => {
    cancelAnimationFrame(viewFrame.current);
    clearTimeout(zoomIdle.current);
  }, []);
  const zoom = useCallback((factor: number) => {
    const current = pendingView.current;
    moveView({ ...current, zoom: Math.min(4, Math.max(0.5, current.zoom * factor)) });
  }, [moveView]);
  useEffect(() => {
    const el = host.current!;
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) { event.preventDefault(); zoom(event.deltaY < 0 ? 1.08 : 1 / 1.08); }
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [zoom]);
  const reset = () => moveView(initialView);
  const [width, height] = size;
  const visualScale = view.zoom / rasterZoom;
  const cameraTransform = `translate3d(${view.x + (1 - visualScale) * width / 2}px, ${view.y + (1 - visualScale) * height / 2}px, 0) scale(${visualScale})`;
  const beginPointers = () => {
    const pts = [...pointers.current.values()];
    if (!pts.length) { pointerStart.current = null; return; }
    const center = pts.length > 1 ? { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 } : pts[0];
    pointerStart.current = { view: pendingView.current, distance: pts.length > 1 ? Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) : 0, center };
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
        moveView({ zoom: Math.min(4, Math.max(0.5, start.view.zoom * scale)), x: start.view.x + center.x - start.center.x, y: start.view.y + center.y - start.center.y });
      }} onPointerUp={e => { pointers.current.delete(e.pointerId); beginPointers(); }} onPointerCancel={e => { pointers.current.delete(e.pointerId); beginPointers(); }}>
      {(rasterPlayback || showFrame) && <canvas ref={canvas} className="artwork-playback" aria-hidden="true" hidden={!showFrame} />}
      <svg className="artwork" xmlns="http://www.w3.org/2000/svg" viewBox={`${width / 2 - width / (2 * rasterZoom)} ${height / 2 - height / (2 * rasterZoom)} ${width / rasterZoom} ${height / rasterZoom}`} role="img" aria-label={`${project.name}, a generative arithmetic composition`} style={{ width, height, transform: cameraTransform }}>
        <g transform={`translate(${frameX} ${frameY}) scale(${fit})`}>
          <g visibility={showFrame ? 'hidden' : undefined}>
            <rect width={artWidth} height={artHeight} fill={project.background} />
            <g ref={rotationGroup}><VectorArtwork scene={scene} width={artWidth} height={artHeight} /></g>
          </g>
        </g>
      </svg>
      <svg className="artboard-guide" aria-hidden="true" viewBox={`0 0 ${width} ${height}`} style={{ width, height }}>
        <g transform={`translate(${viewport.x} ${viewport.y}) scale(${viewport.scale})`}>
          <rect className="export-frame-guide" x={0} y={0} width={artWidth} height={artHeight} fill="none" stroke="#b9cba3" strokeOpacity={0.24} strokeWidth={1} strokeDasharray="5 5" vectorEffect="non-scaling-stroke" pointerEvents="none" />
        </g>
      </svg>
      {rendering && <div className="render-status" role="status"><span>{progress}</span><button className="button secondary" onClick={() => { cancelPreview.current(); setRendering(false); }}>Cancel render</button></div>}
      {!rendering && (showFrame ? frameEmpty : scene?.empty) && <span className="empty-artwork">Add an enabled source to start weaving.</span>}
    </div>
    <div className="canvas-tools"><IconButton label="Zoom out" onClick={() => zoom(1 / 1.2)}><Minus size={15} /></IconButton><button className="zoom-value" onClick={reset} title="Reset view">{Math.round(view.zoom * 100)}%</button><IconButton label="Zoom in" onClick={() => zoom(1.2)}><Plus size={15} /></IconButton><span className="tool-divider" /><IconButton label="Fit artwork" onClick={reset}><Focus size={17} /></IconButton><IconButton label="Toggle fullscreen" onClick={() => { if (document.fullscreenElement) void document.exitFullscreen().catch(() => onError('Fullscreen is unavailable.')); else void host.current?.parentElement?.requestFullscreen?.().catch(() => onError('Fullscreen is unavailable in this browser.')); }}><Expand size={16} /></IconButton></div>
  </div>;
}
