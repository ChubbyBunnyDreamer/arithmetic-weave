import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { Expand, Focus, Minus, Plus } from 'lucide-react';
import { CREATION_ANIMATION_SECONDS, type Project } from '../lib/model';
import { AUTOMATON_GENERATIONS_PER_SECOND, automatonGeneration, hasAutomaton, hasRelationAnimation, LAST_AUTOMATON_GENERATION } from '../lib/relations';
import { dimensions } from '../lib/model';
import { Renderer } from '../lib/worker-client';
import type { FrameViewport, VectorScene } from '../lib/render';
import { PixiSurface } from '../lib/pixi-surface';
import { meshNetworkNodeCount, type MeshNetworkPose } from '../lib/pixi-mesh';
import VectorArtwork from './VectorArtwork';
import { IconButton } from './Controls';

type Point = { x: number; y: number };
type View = Point & { zoom: number };
type Camera = Omit<FrameViewport, 'density'>;
type PointerRipple = { x: number; y: number; start: number };
type MeshOffset = { x: number; y: number };
type CameraGesture = 'pan' | 'zoom';
type PendingClick = { id: number; x: number; y: number; moved: boolean; wantsRipple: boolean };
const initialView: View = { zoom: 1, x: 0, y: 0 };
const zoomSettleDelay = 650;
const playbackInterval = 1000 / 60;
const cpuPlaybackInterval = 1000 / 30;
const editPreviewDelay = 100;
const deepZoomMargin = 32;
const clampZoom = (zoom: number) => Math.min(4, Math.max(0.5, zoom));

function anchoredView(start: View, factor: number, from: Point, to: Point = from): View {
  const zoom = clampZoom(start.zoom * factor);
  const ratio = zoom / start.zoom;
  return { zoom, x: to.x - (from.x - start.x) * ratio, y: to.y - (from.y - start.y) * ratio };
}

export default function Artboard({ project, playing, editing, playbackRevision = 0, clock, presentedTime, onError, onFrame, onAutomatonFrame, onNotices, projectRevision = 0,
  meshNetworkEnabled = false, meshInfluence = 180, meshResetRevision = 0 }: {
  project: Project; playing: boolean; editing: boolean; playbackRevision: number; clock: MutableRefObject<number>;
  presentedTime: MutableRefObject<number | null>;
  onError: (message: string) => void; onFrame: (time: number) => void;
  onAutomatonFrame: (time: number, finished: boolean) => void;
  onNotices?: (notices: Record<string, string>) => void; projectRevision?: number;
  meshNetworkEnabled?: boolean; meshInfluence?: number; meshResetRevision?: number;
}) {
  const host = useRef<HTMLDivElement>(null), renderer = useRef<Renderer | null>(null);
  const [size, setSize] = useState<[number, number]>([600, 600]);
  const rasterZoomRef = useRef(1);
  const snapshotZoom = useRef(1);
  const snapshotCapturing = useRef(false);
  const snapshotRetry = useRef(false);
  const snapshotVisibleRef = useRef(false);
  const [cameraRevision, setCameraRevision] = useState(0);
  const reportedZoom = useRef(1);
  const zoomValue = useRef<HTMLButtonElement>(null);
  const vectorSvg = useRef<SVGSVGElement>(null);
  const snapshotCanvas = useRef<HTMLCanvasElement>(null);
  const interactionRef = useRef(false);
  const cameraGesture = useRef<CameraGesture | null>(null);
  const gpuInteractionBase = useRef<Camera | null>(null);
  const gpuInteractionBaseView = useRef<View | null>(null);
  const pendingClick = useRef<PendingClick | null>(null);
  const snapshotReady = useRef(false);
  const snapshotVersion = useRef(0);
  const pendingView = useRef(initialView);
  const viewFrame = useRef(0), zoomIdle = useRef(0);
  const [rendering, setRendering] = useState(true);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [gpu, setGpu] = useState<PixiSurface | null>(null);
  const [showGpu, setShowGpu] = useState(false);
  const disableGpu = useRef(() => {});
  const gpuPose = useRef<{ recipe: Project; time: number; quality: number; empty: boolean; notices: Record<string, string> } | null>(null);
  const artwork = useRef<HTMLDivElement>(null);
  const paintedCamera = useRef<Camera | null>(null);
  const requestCameraFrame = useRef<(() => void) | null>(null);
  const requestDisplayFrame = useRef<(() => void) | null>(null);
  const [showFrame, setShowFrame] = useState(false), [frameEmpty, setFrameEmpty] = useState(false);
  const [cpuCanvasAvailable, setCpuCanvasAvailable] = useState(true);
  const [cpuRevealActive, setCpuRevealActive] = useState(false);
  const cpuRevealStartedRevision = useRef(-1);
  const settled = useRef<{ recipe: Project; time: number; quality: number; scene: VectorScene } | null>(null);
  const canvasUnavailable = useRef(false);
  const [scene, setScene] = useState<VectorScene | null>(null), [progress, setProgress] = useState('Weaving your composition…');
  const [sceneQuality, setSceneQuality] = useState(1);
  const [resolutionScale, setResolutionScale] = useState(1);
  const renderSamples = useRef<number[]>([]);
  const slowFrames = useRef(0), fastFrames = useRef(0);
  const rotationGroup = useRef<SVGGElement>(null);
  const cancelPreview = useRef(() => {});
  const drag = useRef<{ id: number; view: View; start: Point } | null>(null);
  const pointerRipple = useRef<PointerRipple | null>(null);
  const pausedRippleFrame = useRef(0);
  const meshOffsets = useRef<MeshOffset[]>(Array.from({ length: meshNetworkNodeCount }, () => ({ x: 0, y: 0 })));
  const [rippleRevision, setRippleRevision] = useState(0);
  const meshDrag = useRef<{ id: number; node: number } | null>(null);
  const callbacks = useRef({ onError, onFrame, onAutomatonFrame, onNotices });
  callbacks.current = { onError, onFrame, onAutomatonFrame, onNotices };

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

  useEffect(() => {
    let active = true;
    let instance: PixiSurface | undefined;
    const surface = document.createElement('canvas');
    const dispose = () => {
      instance?.destroy();
      instance = undefined;
      surface.remove();
    };
    function fallback() {
      active = false;
      setShowGpu(false);
      setGpu(null);
      gpuPose.current = null;
      queueMicrotask(dispose);
    }
    disableGpu.current = fallback;
    void Promise.resolve().then(async () => {
      if (!active) return;
      if (typeof surface.transferControlToOffscreen !== 'function') return;
      // A software WebGL 2 rasterizer is still dramatically faster than the
      // Canvas 2D fallback for the indexed mesh pipeline. Only a missing
      // context or a later context-loss event should disable this path.
      const gl = document.createElement('canvas').getContext('webgl2', { powerPreference: 'high-performance' });
      if (!gl) return;
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      instance = new PixiSurface(surface, fallback);
      await instance.init();
      if (!active) { dispose(); return; }
      surface.className = 'artwork-gpu';
      surface.hidden = true;
      surface.setAttribute('aria-hidden', 'true');
      host.current?.prepend(surface);
      setGpu(instance);
    }).catch(() => { if (active) fallback(); });
    return () => { active = false; dispose(); };
  }, []);

  const [artWidth, artHeight] = dimensions(project.aspect, 1000);
  // Presentation motion is build-then-breathe only. Global rotation is disabled
  // even for legacy projects that still contain motion.rotate = true.
  const speed = 0;

  const fit = Math.max(0.001, Math.min((size[0] - 32) / artWidth, (size[1] - 28) / artHeight));
  const frameX = (size[0] - artWidth * fit) / 2, frameY = (size[1] - artHeight * fit) / 2;
  const activeCamera = useRef<{ viewport: Camera; zoom: number }>({
    viewport: { width: size[0], height: size[1], artWidth, artHeight, scale: fit, x: frameX, y: frameY },
    zoom: 1,
  });
  const positionCanvas = useCallback(() => {
    const source = paintedCamera.current, target = canvas.current;
    if (!source || !target) return;
    const camera = activeCamera.current.viewport;
    const ratio = camera.scale / source.scale;
    const transform = `translate3d(${camera.x - source.x * ratio}px, ${camera.y - source.y * ratio}px, 0px) scale(${ratio})`;
    if (target.style.transform !== transform) target.style.transform = transform;
  }, []);
  const setSnapshotVisible = useCallback((visible: boolean, restoreVector = false) => {
    snapshotVisibleRef.current = visible;
    if (snapshotCanvas.current) snapshotCanvas.current.hidden = !visible;
    if (visible && vectorSvg.current) vectorSvg.current.style.display = 'none';
    // Hiding a snapshot does not normally change presentation ownership. The
    // zoom-settle path explicitly opts in because it has just replaced the
    // transient bitmap with the vector's final, full-resolution viewBox.
    if (!visible && restoreVector && !playing && !showFrame && !showGpu && vectorSvg.current) {
      vectorSvg.current.style.display = 'block';
    }
  }, [playing, showFrame, showGpu]);
  const captureSnapshot = useCallback(async function captureSnapshot() {
    if (snapshotCapturing.current) {
      snapshotRetry.current = true;
      return;
    }
    const source = vectorSvg.current, target = snapshotCanvas.current;
    if (!source || !target) return;
    snapshotCapturing.current = true;
    const version = snapshotVersion.current;
    const width = source.parentElement?.clientWidth || source.viewBox.baseVal.width;
    const height = source.parentElement?.clientHeight || source.viewBox.baseVal.height;
    if (!width || !height) return;
    const density = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
    const bitmapWidth = Math.round(width * density), bitmapHeight = Math.round(height * density);
    if (target.width !== bitmapWidth) target.width = bitmapWidth;
    if (target.height !== bitmapHeight) target.height = bitmapHeight;
    const context = target.getContext('2d');
    if (!context) return;
    // Snapshots are always captured at the base viewport. This lets one bitmap
    // serve every zoom level; capturing the current zoomed viewBox would crop
    // the artwork when the user later zooms out.
    const baseSnapshot = source.cloneNode(true) as SVGSVGElement;
    baseSnapshot.setAttribute('viewBox', `0 0 ${width} ${height}`);
    baseSnapshot.style.display = 'block';
    const serialized = new XMLSerializer().serializeToString(baseSnapshot);
    const url = URL.createObjectURL(new Blob([serialized], { type: 'image/svg+xml' }));
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      context.clearRect(0, 0, target.width, target.height);
      context.drawImage(image, 0, 0, target.width, target.height);
      if (version !== snapshotVersion.current) return;
      snapshotReady.current = true;
      snapshotZoom.current = 1;
      target.dataset.snapshotReady = 'true';
      if (interactionRef.current) setSnapshotVisible(true);
    } catch {
      // The vector remains authoritative if the browser cannot snapshot it.
    } finally {
      URL.revokeObjectURL(url);
      snapshotCapturing.current = false;
      if (snapshotRetry.current) {
        snapshotRetry.current = false;
        void captureSnapshot();
      }
    }
  }, [setSnapshotVisible]);
  const beginInteraction = useCallback((baseView: View) => {
    if (interactionRef.current) return;
    interactionRef.current = true;
    // A paused GPU surface is already a raster. Keep the last GPU camera as
    // the interaction base and transform that raster on the compositor. During
    // playback, however, defer to the worker camera immediately: a stale CSS
    // transform over an already-moving render can blank or duplicate the view.
    if (showGpu && !playing) {
      // A completed pan keeps its original base. Starting another pan must
      // extend that transform rather than replace it with a second origin.
      if (!gpuInteractionBase.current) {
        gpuInteractionBase.current = activeCamera.current.viewport;
        gpuInteractionBaseView.current = baseView;
      }
      return;
    }
    if (showGpu && playing) return;
    // Animated Canvas 2D surfaces already have their own camera path. The
    // snapshot is only for the settled, static vector preview.
    if (playing || showFrame) return;
    if (snapshotReady.current) setSnapshotVisible(true);
    else void captureSnapshot();
  }, [captureSnapshot, playing, showFrame, showGpu]);
  useLayoutEffect(() => {
    if (snapshotCanvas.current) snapshotCanvas.current.hidden = true;
  }, []);
  useEffect(() => {
    if (!playing) setCpuRevealActive(false);
    if (playing) setSnapshotVisible(false);
    else {
      renderSamples.current = [];
      slowFrames.current = 0;
      fastFrames.current = 0;
      setSceneQuality(1);
      setResolutionScale(1);
    }
  }, [playing]);
  // A preset load must not leave the previous GPU mesh visible while the new
  // recipe is building. Hide every old surface synchronously; the renderer
  // effect will reveal only geometry belonging to the loaded project.
  const seenProjectRevision = useRef(projectRevision);
  const appliedRestartRevision = useRef(0);
  useLayoutEffect(() => {
    if (seenProjectRevision.current === projectRevision) return;
    seenProjectRevision.current = projectRevision;
    // A new recipe can change the artwork dimensions and fit. Do not reuse a
    // composited pan from the old camera; rebuild the GPU viewport first.
    interactionRef.current = false;
    cameraGesture.current = null;
    gpuInteractionBase.current = null;
    gpuInteractionBaseView.current = null;
    snapshotVisibleRef.current = false;
    if (snapshotCanvas.current) snapshotCanvas.current.hidden = true;
    if (canvas.current) canvas.current.hidden = true;
    if (gpu) {
      gpu.canvas.hidden = true;
      gpu.canvas.style.transform = '';
      gpuPose.current = null;
      gpu.clear();
    }
    if (vectorSvg.current) vectorSvg.current.style.display = 'none';
    setScene(null);
    setShowFrame(false);
    setCpuRevealActive(false);
    setRendering(true);
    setProgress('Loading the selected preset…');
  }, [projectRevision, gpu]);
  // A fixed 5×5 lattice gives every region a nearby draggable control point.
  // Offsets are separate from the base positions so resizing keeps the network
  // proportional while preserving the user's deformation.
  const meshNodeOrigins = useMemo(() => {
    const fractions = [0.14, 0.32, 0.5, 0.68, 0.86];
    const nodes: Point[] = [];
    for (const row of fractions) for (const column of fractions) {
      nodes.push({
        x: frameX + artWidth * fit * column,
        y: frameY + artHeight * fit * row,
      });
    }
    return nodes;
  }, [frameX, frameY, artWidth, artHeight, fit]);
  const createMeshPose = useCallback((offsets: MeshOffset[] = meshOffsets.current,
    view: View = pendingView.current, influence = meshInfluence): MeshNetworkPose => {
    const origins = new Float32Array(meshNetworkNodeCount * 4);
    const offsetData = new Float32Array(meshNetworkNodeCount * 4);
    let activeCount = 0;
    for (let index = 0; index < meshNetworkNodeCount; index++) {
      const offset = offsets[index];
      if (offset.x === 0 && offset.y === 0) continue;
      const base = meshNodeOrigins[index], target = activeCount++;
      origins[target * 4] = view.x + (1 - view.zoom) * size[0] / 2 + view.zoom * base.x;
      origins[target * 4 + 1] = view.y + (1 - view.zoom) * size[1] / 2 + view.zoom * base.y;
      offsetData[target * 4] = view.zoom * offset.x;
      offsetData[target * 4 + 1] = view.zoom * offset.y;
    }
    // Compact active nodes so an untouched network performs no per-vertex loop
    // iterations, while dragging N points costs N rather than always 25.
    return { origins, offsets: offsetData, count: activeCount, radius: influence * view.zoom };
  }, [meshNodeOrigins, meshInfluence, size]);
  // The GPU worker keeps the camera at the start of a composited interaction.
  // Mesh and ripple coordinates must therefore be posed in that base view, not
  // in the currently panned CSS view. This mapping is used without flushing a
  // worker render, so a pure pan remains compositor-only.
  const renderView = useCallback(() => gpuInteractionBaseView.current ?? pendingView.current, []);
  const createRenderMeshPose = useCallback((offsets: MeshOffset[] = meshOffsets.current) =>
    createMeshPose(offsets, renderView()), [createMeshPose, renderView]);
  const applyCamera = useCallback((view: View) => {
    const [width, height] = size;
    const viewport: Camera = {
      width, height, artWidth, artHeight, scale: fit * view.zoom,
      x: frameX * view.zoom + (1 - view.zoom) * width / 2 + view.x,
      y: frameY * view.zoom + (1 - view.zoom) * height / 2 + view.y,
    };
    const ratio = view.zoom / (snapshotVisibleRef.current ? snapshotZoom.current : rasterZoomRef.current);
    const presentationTransform = `translate3d(${view.x + (1 - ratio) * width / 2}px, ${view.y + (1 - ratio) * height / 2}px, 0) scale(${ratio})`;
    if (artwork.current) artwork.current.style.transform = presentationTransform;
    // The network overlay lives in viewport coordinates and follows exactly the
    // same camera transform as the artwork without becoming a second surface.
    activeCamera.current = { viewport, zoom: view.zoom };
    if (gpu && (showGpu || meshNetworkEnabled)) {
      const base = gpuInteractionBase.current;
      // Camera space, not canvas space, owns network origins. Keep the CPU copy
      // in sync before a direct GPU camera update so pan and zoom move the
      // deformation with the artwork instead of leaving it behind. While a GPU
      // camera is composited, the pose already matches that worker camera.
      if (meshNetworkEnabled && !base) gpu.updateMesh(createMeshPose(undefined, view));
      if (base) {
        const ratio = viewport.scale / base.scale;
        gpu.canvas.style.transform =
          `translate3d(${viewport.x - base.x * ratio}px, ${viewport.y - base.y * ratio}px, 0) scale(${ratio})`;
      } else {
        gpu.canvas.style.transform = '';
        try { gpu.setCamera(viewport, resolutionScale); } catch { disableGpu.current(); }
      }
    } else if (gpu && playing) {
      try { gpu.setCamera(viewport, resolutionScale); } catch { disableGpu.current(); }
    }
    positionCanvas();
    requestCameraFrame.current?.();
  }, [size, artWidth, artHeight, fit, frameX, frameY, gpu, positionCanvas, playing, showGpu, meshNetworkEnabled, resolutionScale, createMeshPose]);
  const updateCamera = useRef(applyCamera);
  useLayoutEffect(() => {
    updateCamera.current = applyCamera;
    applyCamera(pendingView.current);
  }, [applyCamera]);
  // Playback owns the GPU camera. If an interaction started while paused and
  // playback begins before the 650 ms settle timer, abandon the compositor
  // base immediately so it cannot be applied to an animation frame.
  useEffect(() => {
    if (!playing) return;
    interactionRef.current = false;
    cameraGesture.current = null;
    gpuInteractionBase.current = null;
    gpuInteractionBaseView.current = null;
    if (gpu?.canvas.style.transform) gpu.canvas.style.transform = '';
    // Playback owns the actual GPU camera. Reapplying the pending view also
    // resets the parent transform when the vector/CPU path takes over.
    updateCamera.current(pendingView.current);
  }, [playing, gpu]);

  // Disabling the network must also remove its shader deformation. Otherwise a
  // hidden interaction could continue to affect animation or a later redraw.
  useEffect(() => {
    if (!gpu || meshNetworkEnabled) return;
    gpu.clearMesh();
  }, [gpu, meshNetworkEnabled]);

  useEffect(() => {
    meshOffsets.current = Array.from({ length: meshNetworkNodeCount }, () => ({ x: 0, y: 0 }));
    pointerRipple.current = null;
    if (gpu && meshNetworkEnabled) gpu.setMesh(createRenderMeshPose(meshOffsets.current));
    // Deliberately revision-only: resizing must not erase the user's drag pose.
  }, [projectRevision, meshResetRevision]);

  const { layers, seed, background, aspect, motion } = project;
  const twist = motion.twist && motion.amplitude > 0;
  const participates = useMemo(() => layers.filter(layer => layer.visible && layer.opacity > 0
    && layer.relations.some(relation => relation.kind === 'source' && relation.enabled)), [layers]);
  const containsAutomaton = participates.some(layer => hasAutomaton(layer.relations));
  const continuousMotion = participates.length > 0 && (twist || participates.some(layer => hasRelationAnimation(layer.relations)));
  const changesWithTime = continuousMotion || containsAutomaton;
  const relationAnimation = participates.some(layer => hasRelationAnimation(layer.relations));
  // Twist is part of procedural geometry, not a cached-sprite transform.
  const gpuStaticTransform = gpu !== null && playing && (speed !== 0 || twist)
    && !relationAnimation && !containsAutomaton;
  const gpuRevealMotion = gpuStaticTransform && twist;
  const motionRevealSeconds = Math.max(0.75, Math.min(4, 2.5 * (5 / Math.max(1, motion.speed))));
  const hasArtwork = participates.length > 0;
  const cpuPlaybackSurface = playing && !gpu && hasArtwork && changesWithTime && cpuCanvasAvailable && !cpuRevealActive;
  const presentationMode: 'empty' | 'gpu' | 'cpu' | 'vector' = !hasArtwork
    ? 'empty'
    : gpu && showGpu
      ? 'gpu'
      : cpuPlaybackSurface
        ? 'cpu'
        : 'vector';
  // One mode owns the visible artwork. Every other surface is hidden in the
  // same commit, so restarts cannot expose a stale static copy underneath the
  // moving GPU render.
  useLayoutEffect(() => {
    snapshotVisibleRef.current = false;
    if (snapshotCanvas.current) snapshotCanvas.current.hidden = true;
    // A project transition renders with every surface hidden. This prevents a
    // previous preset from appearing while its replacement is being built.
    if (rendering && !playing) {
      if (canvas.current) canvas.current.hidden = true;
      if (gpu) gpu.canvas.hidden = true;
      if (vectorSvg.current) vectorSvg.current.style.display = 'none';
      setShowFrame(false);
      return;
    }
    if (canvas.current) canvas.current.hidden = presentationMode !== 'cpu';
    if (gpu) gpu.canvas.hidden = presentationMode !== 'gpu';
    if (vectorSvg.current) vectorSvg.current.style.display = presentationMode === 'vector' ? 'block' : 'none';
    setShowGpu(presentationMode === 'gpu');
    setShowFrame(presentationMode === 'cpu');
  }, [presentationMode, gpu, showGpu, rendering, playing]);
  // The CPU fallback gets the same build-then-breathe contract as the GPU
  // path. During the reveal the vector is the only visible surface; the CPU
  // frame canvas takes over only after the build is complete.
  useEffect(() => {
    if (!playing || gpu || !hasArtwork || !changesWithTime || !scene) return;
    if (cpuRevealStartedRevision.current === playbackRevision) return;
    cpuRevealStartedRevision.current = playbackRevision;
    setCpuRevealActive(true);
    const timer = window.setTimeout(() => setCpuRevealActive(false), CREATION_ANIMATION_SECONDS * 1000);
    return () => clearTimeout(timer);
  }, [playing, playbackRevision, gpu, hasArtwork, changesWithTime, scene]);
  useEffect(() => {
    if (presentationMode !== 'empty' || !gpu) return;
    gpuPose.current = null;
    // Keep a real empty scene so the artboard can render its guidance message
    // instead of remaining in the transitional loading state.
    setScene({ layers: [], notices: {}, empty: true, seed: project.seed });
    gpu.clear();
  }, [presentationMode, gpu, project.seed]);
  // A restart must start from an actually empty GPU scene. Clear before the
  // render effect can draw the new reveal; worker messages remain ordered.
  useLayoutEffect(() => {
    if (playbackRevision === 0 || appliedRestartRevision.current === playbackRevision) return;
    if (!playing || !gpu || !hasArtwork || !showGpu) return;
    appliedRestartRevision.current = playbackRevision;
    gpuPose.current = null;
    gpu.clear();
  }, [playbackRevision, playing, gpu, hasArtwork, showGpu]);
  const discretePlayback = containsAutomaton && !continuousMotion && speed === 0;
  const discreteStart = useRef<{ time: number; now: number } | null>(null);
  const readDiscreteClock = useCallback(() => {
    const start = discreteStart.current;
    if (start) clock.current = Math.min(LAST_AUTOMATON_GENERATION / AUTOMATON_GENERATIONS_PER_SECOND,
      start.time + (performance.now() - start.now) / 1000);
    return clock.current;
  }, [clock]);

  const observeFrameTime = useCallback((elapsed: number) => {
    const samples = renderSamples.current;
    samples.push(elapsed);
    if (samples.length > 12) samples.shift();
    const median = samples.slice().sort((a, b) => a - b)[Math.floor(samples.length / 2)];
    if (median > 18) {
      slowFrames.current++; fastFrames.current = 0;
      if (slowFrames.current >= 10) {
        slowFrames.current = 0;
        setResolutionScale(previous => previous > 0.5 ? Math.max(0.5, previous * 0.75) : previous);
      }
    } else if (median < 16) {
      fastFrames.current++; slowFrames.current = 0;
      if (fastFrames.current >= 60) {
        fastFrames.current = 0;
        setResolutionScale(previous => previous < 1 ? Math.min(1, previous / 0.75) : previous);
      }
    }
  }, []);
  useLayoutEffect(() => {
    let active = true;
    // Rotation is common to all layers, so it only changes the artwork transform.
    const position = (present = false) => {
      const time = playing ? clock.current : project.motion.time;
      const rotation = 0;
      const amplitude = playing && motion.twist ? motion.amplitude : 0;
      const phase = playing ? time * Math.sqrt(motion.speed) * 0.8 : 0;
      const ripple = pointerRipple.current;
      let rippleData: { x: number; y: number; age: number; strength: number } | undefined;
      if (ripple) {
        const age = (performance.now() - ripple.start) / 1000;
        if (age >= 2.2) pointerRipple.current = null;
        else {
          const decay = 1 - age / 2.2;
          rippleData = { x: ripple.x, y: ripple.y, age, strength: 1.35 * decay * decay };
        }
      }
      if (gpuPlayback) {
        gpu.setBreath(amplitude, phase, rippleData, meshNetworkEnabled ? createRenderMeshPose() : undefined, present ? () => { if (active) presentedTime.current = time; } : undefined);
      }
      if (!gpuPlayback || !showGpu) {
        // The CPU fallback already animates geometry through its recipe. Do not
        // add a second DOM shear here.
        rotationGroup.current?.removeAttribute('transform');
        if (present) presentedTime.current = time;
      }
    };
    if (playing && gpuRevealMotion) gpu.setCreationProgress(0);
    position();
    if (!playing) return;
    if (discretePlayback) {
      const syncVisibility = () => {
        if (document.hidden) {
          readDiscreteClock();
          discreteStart.current = null;
        } else discreteStart.current = { time: clock.current, now: performance.now() };
      };
      syncVisibility();
      document.addEventListener('visibilitychange', syncVisibility);
      return () => {
        discreteStart.current = null;
        document.removeEventListener('visibilitychange', syncVisibility);
      };
    }
    let last = performance.now(), notified = last, frame = 0;
    const revealStart = performance.now();
    let revealFinished = false;
    let lastRotationFrame = -Infinity;
    const tick = (now: number) => {
      const elapsed = Math.max(0, now - last);
      clock.current += elapsed / 1000;
      last = now;
      if (gpuRevealMotion && !revealFinished) {
        const progress = Math.max(0, Math.min(1, (now - revealStart) / 1000 / motionRevealSeconds));
        gpu.setCreationProgress(progress);
        if (progress >= 1) revealFinished = true;
      } else if (gpuStaticTransform) {
        if (now - lastRotationFrame + 0.5 >= playbackInterval) {
          if (lastRotationFrame !== -Infinity) observeFrameTime(elapsed);
          position(true);
          lastRotationFrame = now;
        }
      } else if (speed && !changesWithTime && (!canvas.current || canvasUnavailable.current)
        && now - lastRotationFrame + 0.5 >= playbackInterval) {
        position(true);
        lastRotationFrame = now;
      }
      if (now - notified >= 250) { callbacks.current.onFrame(clock.current); notified = now; }
      requestDisplayFrame.current?.();
      frame = requestAnimationFrame(tick);
    };
    const resume = () => { last = performance.now(); };
    document.addEventListener('visibilitychange', resume);
    frame = requestAnimationFrame(tick);
    return () => { active = false; cancelAnimationFrame(frame); document.removeEventListener('visibilitychange', resume); };
  }, [playing, playbackRevision, speed, clock, presentedTime, artWidth, artHeight, project.motion.time, changesWithTime, discretePlayback, readDiscreteClock, gpu, gpuStaticTransform, gpuRevealMotion, motion.twist, motion.speed, motion.amplitude, observeFrameTime, meshNetworkEnabled, createRenderMeshPose]);

  // Clicks remain interactive while paused: the shader owns the ripple, so this
  // does not rebuild geometry or reveal a second surface.
  useEffect(() => {
    if (playing || !gpu || !pointerRipple.current) return;
    let stopped = false;
    const tick = () => {
      if (stopped) return;
      const ripple = pointerRipple.current;
      if (!ripple) {
        gpu.setBreath(0, 0, undefined, meshNetworkEnabled ? createRenderMeshPose() : undefined);
        return;
      }
      const age = (performance.now() - ripple.start) / 1000;
      if (age >= 2.2) {
        pointerRipple.current = null;
        gpu.setBreath(0, 0, undefined, meshNetworkEnabled ? createRenderMeshPose() : undefined);
        return;
      }
      const decay = 1 - age / 2.2;
      gpu.setBreath(0, 0, { x: ripple.x, y: ripple.y, age, strength: 1.35 * decay * decay }, meshNetworkEnabled ? createRenderMeshPose() : undefined);
      pausedRippleFrame.current = requestAnimationFrame(tick);
    };
    pausedRippleFrame.current = requestAnimationFrame(tick);
    return () => {
      stopped = true;
      cancelAnimationFrame(pausedRippleFrame.current);
    };
  }, [playing, gpu, meshNetworkEnabled, createRenderMeshPose, rippleRevision]);

  const gpuGeometryAnimation = changesWithTime && !gpuStaticTransform;
  const poseTime = gpuStaticTransform ? 0 : changesWithTime ? motion.time : 0;
  const twistSpeed = twist ? motion.speed : 0;
  const amplitude = twist ? motion.amplitude : 0;
  // Time and global rotation do not change the cached SVG geometry for a static recipe.
  const recipe = useMemo((): Project => ({
    version: 2, name: '', layers, seed, background, aspect,
    motion: { rotate: false, twist, speed: twistSpeed, amplitude, time: 0 },
  }), [layers, seed, background, aspect, twist, twistSpeed, amplitude]);
  const frameRecipe = useMemo((): Project => ({
    ...recipe, motion: { ...recipe.motion, rotate: false, speed: twistSpeed },
  }), [recipe, twistSpeed]);
  // A recipe change immediately invalidates the old preset's snapshot. Capture
  // is deferred until editing finishes so slider gestures cannot schedule a
  // snapshot for every intermediate project value.
  useEffect(() => {
    if (playing || showFrame || showGpu) return;
    snapshotVersion.current++;
    snapshotReady.current = false;
    if (snapshotCanvas.current) snapshotCanvas.current.dataset.snapshotReady = 'false';
    setSnapshotVisible(false);
  }, [recipe, playing, showFrame, showGpu, setSnapshotVisible]);
  // Rasterize the settled vector once while the user is idle. Pan and zoom can
  // then move a composited canvas instead of re-rendering complex SVG paths.
  useEffect(() => {
    if (playing || showFrame || showGpu || editing || !scene) return;
    const timer = window.setTimeout(() => void captureSnapshot(), 100);
    return () => clearTimeout(timer);
  }, [recipe, scene, playing, showFrame, showGpu, editing, size, captureSnapshot]);
  const rotating = playing && speed !== 0 && !changesWithTime;
  // At deep zoom, even rotating prebuilt SVG paths can trigger expensive
  // rasterization. The worker reuses the same paths and clips to the viewport.
  const rasterPlayback = !gpu && playing && hasArtwork && (changesWithTime || (rotating && activeCamera.current.zoom >= 2));
  const animatedPlayback = rasterPlayback || (gpu !== null && playing && (gpuGeometryAnimation || gpuStaticTransform));
  const meshNetworkActive = meshNetworkEnabled && gpu !== null && hasArtwork;
  const gpuPlayback = (playing || meshNetworkActive) && gpu !== null && hasArtwork;
  const sceneQualityRef = useRef(sceneQuality);
  const resolutionScaleRef = useRef(resolutionScale);
  sceneQualityRef.current = sceneQuality;
  resolutionScaleRef.current = resolutionScale;
  const observeRenderTime = useCallback((elapsed: number) => {
    const samples = renderSamples.current;
    samples.push(elapsed);
    if (samples.length > 8) samples.shift();
    const median = samples.slice().sort((a, b) => a - b)[Math.floor(samples.length / 2)];
    if (median > 18) {
      slowFrames.current++; fastFrames.current = 0;
      if (slowFrames.current >= 3) {
        slowFrames.current = 0;
        if (sceneQualityRef.current < 4) setSceneQuality(Math.min(4, sceneQualityRef.current * 1.5));
        else if (resolutionScaleRef.current > 0.5) setResolutionScale(Math.max(0.5, resolutionScaleRef.current * 0.75));
      }
    } else if (median < 14) {
      fastFrames.current++; slowFrames.current = 0;
      if (fastFrames.current >= 30) {
        fastFrames.current = 0;
        if (resolutionScaleRef.current < 1) setResolutionScale(Math.min(1, resolutionScaleRef.current / 0.75));
        else if (sceneQualityRef.current > 1) setSceneQuality(Math.max(1, sceneQualityRef.current / 1.25));
      }
    }
  }, []);
  // Preview playback may adapt; exports and the settled still always use full detail.
  // Dense twist-only presets animate a shader pose over a static mesh. Use a
  // coarser mesh during that motion, then restore the exact paused composition.
  const activeQuality = playing && gpuStaticTransform ? Math.max(sceneQuality, 2) : playing ? sceneQuality : 1;

  // Keep static GPU-network mode live without a continuous animation loop.
  // Pointer updates and camera changes are the only events that issue views.
  useEffect(() => {
    if (!gpu || !meshNetworkEnabled || !showGpu) return;
    gpu.setMesh(createRenderMeshPose());
  }, [gpu, meshNetworkEnabled, showGpu, meshInfluence, createRenderMeshPose]);

  useLayoutEffect(() => {
    const engine = renderer.current;

    if (!engine) return;
    let stopped = false;
    // A blank recipe intentionally has no renderable source. The project
    // transition above starts in the loading state so the previous artwork is
    // hidden immediately; finish that transition here instead of waiting for a
    // geometry request that has no work to do.
    if (!hasArtwork) {
      settled.current = null;
      gpuPose.current = null;
      setScene({ layers: [], notices: {}, empty: true, seed: project.seed });
      setFrameEmpty(true);
      setShowFrame(false);
      setShowGpu(false);
      setRendering(false);
      return;
    }
    const saved = settled.current?.recipe === recipe ? settled.current : null;
    if (!gpuPlayback && !rasterPlayback && saved?.time === poseTime && saved.quality === activeQuality) {
      setScene(saved.scene);
      setShowFrame(false);
      setRendering(false);
      callbacks.current.onNotices?.(saved.scene.notices);
      if (containsAutomaton) callbacks.current.onAutomatonFrame(poseTime, false);
      return;
    }
    let callback = 0, preview = 0, wake = 0, finished = false;
    let nextFrameAt = 0;
    let visibleSince = 0;
    let lastAutomatonFrame: number | undefined;
    let lastDrawnCamera: Camera | undefined;
    const publishAutomatonFrame = (time: number) => {
      if (!containsAutomaton) return;
      lastAutomatonFrame = time;
      const finalFrame = animatedPlayback && discretePlayback && automatonGeneration(time) === LAST_AUTOMATON_GENERATION;
      if (animatedPlayback && discretePlayback) callbacks.current.onFrame(time);
      callbacks.current.onAutomatonFrame(time, finalFrame);
    };
    const timer = animatedPlayback ? undefined : window.setTimeout(() => { if (!finished && !stopped) setRendering(true); }, 250);
    const renderVector = async (time: number) => {
      const result = await engine.render({ type: 'preview', project: recipe, width: artWidth, height: artHeight, time, quality: activeQuality },
        rasterPlayback ? undefined : message => { if (!stopped) setProgress(message); });
      if (stopped || !result.scene) return;
      if (!rasterPlayback) {
        settled.current = { recipe, time, quality: activeQuality, scene: result.scene };
      }
      else {
        rotationGroup.current?.removeAttribute('transform');
        presentedTime.current = time;
      }
      setScene(result.scene);
      setShowFrame(false);
      callbacks.current.onNotices?.(result.scene.notices);
      publishAutomatonFrame(time);
      finished = true; setRendering(false);
    };

    // Pausing after GPU playback must restore full detail on the visible GPU
    // surface. Otherwise the last lower-detail reveal frame would remain.
    const restoreFullGpu = async () => {
      const geometry = await engine.drawGeometry(recipe, poseTime, 1);
      if (stopped || !geometry) { if (!geometry) disableGpu.current(); return; }
      await gpu!.draw(geometry, artWidth, artHeight, background, 0, false, true);
      if (stopped) return;
      gpu!.canvas.hidden = false;
      setShowGpu(true);
      setShowFrame(false);
      setRendering(false);
      presentedTime.current = poseTime;
      callbacks.current.onNotices?.(geometry.notices);
      publishAutomatonFrame(poseTime);
      gpuPose.current = { recipe, time: poseTime, quality: 1, empty: geometry.empty, notices: geometry.notices };
      finished = true;
    };

    let previouslyEmpty: boolean | undefined;
    let previousNotices: Record<string, string> | undefined;

    const publish = (frame: Pick<VectorScene, 'empty' | 'notices'>, time: number) => {
      if (previouslyEmpty !== frame.empty) setFrameEmpty(frame.empty);
      previouslyEmpty = frame.empty;
      const noticeKeys = Object.keys(frame.notices);
      if (!previousNotices || noticeKeys.length !== Object.keys(previousNotices).length ||
          noticeKeys.some(key => previousNotices?.[key] !== frame.notices[key])) {
        previousNotices = frame.notices;
        callbacks.current.onNotices?.(frame.notices);
      }
      publishAutomatonFrame(time);
    };

    const draw = async () => {
      if (stopped || !hasArtwork) return;
      try {
        if (!gpuPlayback && !rasterPlayback) {
          if (gpu && (gpuPose.current || showGpu)) await restoreFullGpu();
          else await renderVector(poseTime);
          return;
        }
        if (animatedPlayback && document.hidden) return;
        const { viewport: requested, zoom } = activeCamera.current;
        const geometryTime = gpuStaticTransform ? 0 : !animatedPlayback ? poseTime
          : discretePlayback ? automatonGeneration(readDiscreteClock()) / AUTOMATON_GENERATIONS_PER_SECOND : clock.current;
        const rotation = 0;
        if (discretePlayback && geometryTime === lastAutomatonFrame && (gpu || requested === lastDrawnCamera)) return;
        if (gpuPlayback) {
          let pose = gpuPose.current;
          if (pose?.recipe !== recipe || pose.time !== geometryTime || pose.quality !== activeQuality) {
            // Zoom is camera-only. Rebuilding geometry at a zoom threshold made
            // animation frames disappear while cropped geometry was in flight.
            const geometry = await engine.drawGeometry(recipe, geometryTime, activeQuality);
            if (stopped || (animatedPlayback && document.hidden)) return;
            if (!geometry) { disableGpu.current(); return; }
            await gpu.draw(geometry, artWidth, artHeight, background, rotation, gpuRevealMotion, true);
            if (stopped) return;
            const empty = geometry.empty;
            pose = { recipe, time: geometryTime, quality: activeQuality, empty, notices: geometry.notices };
            gpuPose.current = pose;
          }
          if (animatedPlayback) presentedTime.current = gpuStaticTransform ? clock.current : geometryTime;
          if (!hasArtwork || stopped) return;
          gpu.canvas.hidden = false;
          if (!finished) {
            setShowGpu(true); setShowFrame(false); setRendering(false); finished = true;
          }
          publish(pose, geometryTime);
          return;
        }
        if (!canvasUnavailable.current) {
          // A little extra coverage lets the last bitmap follow a drag without exposing its edge.
          const margin = zoom >= 2 ? deepZoomMargin : 0;
          const frameCamera: Camera = {
            ...requested, width: requested.width + 2 * margin, height: requested.height + 2 * margin,
            x: requested.x + margin, y: requested.y + margin,
          };
          const density = window.devicePixelRatio || 1;
          const frame = await engine.drawFrame(frameRecipe, { ...frameCamera, density }, geometryTime, () => {
            const current = activeCamera.current.viewport;
            return current.width === requested.width && current.height === requested.height && current.scale === requested.scale;
          });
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
              const previous = paintedCamera.current;
              if (!finished || previous?.width !== frameCamera.width) target.style.width = `${frameCamera.width}px`;
              if (!finished || previous?.height !== frameCamera.height) target.style.height = `${frameCamera.height}px`;
              paintedCamera.current = frameCamera;
              lastDrawnCamera = requested;
              presentedTime.current = geometryTime;
              positionCanvas();
              if (!finished) { setShowFrame(true); setRendering(false); finished = true; }
              publish(frame, geometryTime);
              return;
            }
          }
          canvasUnavailable.current = true;
          setCpuCanvasAvailable(false);
        }
        await renderVector(geometryTime);
        lastDrawnCamera = requested;
      } catch (error) {
        if (!stopped && !(error instanceof Error && error.name === 'AbortError')) {
          if (gpu) { disableGpu.current(); return; }
          callbacks.current.onError(error instanceof Error ? error.message : 'Preview failed.');
          stop(); setRendering(false);
        }
      }
    };
    function stop() {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(preview);
      clearTimeout(wake);
      cancelAnimationFrame(callback);
      requestCameraFrame.current = null;
      requestDisplayFrame.current = null;
      document.removeEventListener('visibilitychange', resume);
      engine?.cancel();
    }
    function resume() {
      if (document.hidden) {
        clearTimeout(wake);
        cancelAnimationFrame(callback);
        return;
      }
      visibleSince = performance.now();
      // An in-flight frame will schedule its successor when it completes.
      if (!drawing && discretePlayback) scheduleGeneration();
    }
    function scheduleGeneration() {
      const time = readDiscreteClock();
      const generation = automatonGeneration(time);
      const displayedTime = generation / AUTOMATON_GENERATIONS_PER_SECOND;
      if (lastAutomatonFrame !== displayedTime || (!gpu && lastDrawnCamera !== activeCamera.current.viewport)) {
        callback = requestAnimationFrame(run);
      } else if (generation < LAST_AUTOMATON_GENERATION) {
        const nextTime = (generation + 1) / AUTOMATON_GENERATIONS_PER_SECOND;
        wake = window.setTimeout(run, Math.max(1, Math.ceil((nextTime - time) * 1000)));
      }
    }
    let drawing = false;
    const run = async () => {
      if (drawing) return;
      drawing = true;
      const start = performance.now();
      try { await draw(); if ((rasterPlayback || gpuGeometryAnimation) && !discretePlayback) observeRenderTime(performance.now() - start); } finally {
        drawing = false;
        if (animatedPlayback && !discretePlayback) {
          // Keep one latest-wins frame in flight. GPU playback targets the
          // display rate; the CPU fallback remains at its safer interval.
          if (!document.hidden) nextFrameAt = start + (gpu ? playbackInterval : cpuPlaybackInterval);
        } else if (!stopped && animatedPlayback && discretePlayback && !document.hidden) {
          scheduleGeneration();
        }
      }
    };
    if (animatedPlayback && !discretePlayback) requestDisplayFrame.current = () => {
      if (drawing || document.hidden || (rotating && canvasUnavailable.current && finished)) return;
      if (performance.now() + 0.5 < nextFrameAt) return;
      void run();
    };
    if (gpu && animatedPlayback && !discretePlayback) callback = requestAnimationFrame(run);
    if (rasterPlayback && discretePlayback) requestCameraFrame.current = () => {
      if (drawing || document.hidden) return;
      clearTimeout(wake);
      cancelAnimationFrame(callback);
      callback = requestAnimationFrame(run);
    };
    if (animatedPlayback) document.addEventListener('visibilitychange', resume);
    if (animatedPlayback && discretePlayback) void run();
    else if (!animatedPlayback) {
      // A slider emits many project updates. Coalesce obsolete full-detail
      // preview renders instead of cancelling and restarting the worker for
      // every pointer-move sample.
      if (editing) preview = window.setTimeout(run, editPreviewDelay);
      else callback = requestAnimationFrame(run);
    }
    return stop;
  }, [cameraRevision, playbackRevision, recipe, frameRecipe, poseTime, activeQuality, rotating, observeRenderTime, rasterPlayback, animatedPlayback, gpuPlayback, containsAutomaton, discretePlayback, artWidth, artHeight, background, clock, speed, presentedTime, readDiscreteClock, positionCanvas, gpu, editing]);

  // Finish an interaction without doing unnecessary GPU work. A pure GPU pan
  // already has the correct CSS transform and the worker camera is unchanged,
  // so settling it only needs to mark the gesture inactive. Zoom and vector
  // pans still take the established settle path because they must become sharp
  // again after the transient compositor transform.
  const settleInteraction = useCallback((force = false) => {
    const keepCompositedGpuPan = !force && showGpu && cameraGesture.current === 'pan' && gpuInteractionBase.current;
    interactionRef.current = false;
    cameraGesture.current = null;
    if (keepCompositedGpuPan) return;

    gpuInteractionBase.current = null;
    gpuInteractionBaseView.current = null;
    const zoom = pendingView.current.zoom;
    rasterZoomRef.current = zoom;
    const source = vectorSvg.current;
    if (source) {
      const [width, height] = size;
      source.setAttribute('viewBox', `${width / 2 - width / (2 * zoom)} ${height / 2 - height / (2 * zoom)} ${width / zoom} ${height / zoom}`);
    }
    // The snapshot is only a transient interaction accelerator. Once the
    // vector has its final viewBox, hide the bitmap and remove the parent's
    // zoom transform. Otherwise the low-resolution snapshot stays on top
    // and the settled artwork remains blurred.
    setSnapshotVisible(false, true);
    if (rotating) setCameraRevision(revision => revision + 1);
    // Render the settled camera once. Until then, the compositor moves the
    // existing GPU raster, so Firefox wheel gestures cannot stall the mesh.
    updateCamera.current(pendingView.current);
  }, [showGpu, size, setSnapshotVisible, rotating]);

  // A retained pan is valid only for the camera that produced its raster. If
  // the host size, fit, or GPU resolution changes, force one real camera update
  // instead of stretching an obsolete backing store across a new viewport.
  const cameraLayout = `${size[0]}x${size[1]}:${artWidth}x${artHeight}:${fit}:${frameX}:${frameY}:${resolutionScale}`;
  const seenCameraLayout = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (seenCameraLayout.current === null) {
      seenCameraLayout.current = cameraLayout;
      return;
    }
    if (seenCameraLayout.current !== cameraLayout) {
      seenCameraLayout.current = cameraLayout;
      if (gpuInteractionBase.current) settleInteraction(true);
    } else seenCameraLayout.current = cameraLayout;
  }, [cameraLayout, settleInteraction]);

  const moveView = useCallback((next: View) => {
    const previous = pendingView.current;
    if (previous.zoom === next.zoom && previous.x === next.x && previous.y === next.y) return;
    // Capture the pre-gesture camera before overwriting the pending view. The
    // GPU worker and its mesh pose remain in this coordinate space while CSS
    // translates and scales the already-rendered raster.
    beginInteraction(previous);
    pendingView.current = next;
    const gesture: CameraGesture = previous.zoom === next.zoom ? 'pan' : 'zoom';
    cameraGesture.current = cameraGesture.current === 'zoom' || gesture === 'zoom' ? 'zoom' : 'pan';
    // Wheel and trackpad events can arrive much faster than frames. Store the
    // latest view here and do all timer, DOM, and state work once per frame.
    if (!viewFrame.current) viewFrame.current = requestAnimationFrame(() => {
      viewFrame.current = 0;
      const current = pendingView.current;
      clearTimeout(zoomIdle.current);
      // Repaint the SVG once at the final scale. Until then, move a raster
      // snapshot on the compositor instead of re-rendering vector paths.
      zoomIdle.current = window.setTimeout(() => {
        zoomIdle.current = 0;
        settleInteraction();
      }, zoomSettleDelay);
      updateCamera.current(current);
      if (current.zoom !== reportedZoom.current) {
        reportedZoom.current = current.zoom;
        const label = zoomValue.current;
        if (label) label.textContent = `${Math.round(current.zoom * 100)}%`;
      }
    });
  }, [beginInteraction, settleInteraction]);
  useEffect(() => () => {
    cancelAnimationFrame(viewFrame.current);
    clearTimeout(zoomIdle.current);
  }, [beginInteraction]);
  const zoom = useCallback((factor: number) => {
    const current = pendingView.current;
    moveView({ ...current, zoom: clampZoom(current.zoom * factor) });
  }, [moveView]);
  useEffect(() => {
    const el = host.current!;
    const fromCenter = (x: number, y: number) => {
      const bounds = el.getBoundingClientRect();
      return { x: x - bounds.left - bounds.width / 2, y: y - bounds.top - bounds.height / 2 };
    };
    const wheel = (event: WheelEvent) => {
      if ((event.target as Element).closest('button') || !event.deltaY ||
        (!event.ctrlKey && !event.metaKey && Math.abs(event.deltaX) > Math.abs(event.deltaY))) return;
      event.preventDefault();
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? el.clientHeight : 1;
      const delta = Math.max(-240, Math.min(240, event.deltaY * unit));
      moveView(anchoredView(pendingView.current, Math.exp(-delta * 0.002), fromCenter(event.clientX, event.clientY)));
    };

    let pinch: { view: View; center: Point; distance: number } | null = null;
    const measurePinch = (event: TouchEvent) => {
      const [first, second] = Array.from(event.touches).filter(touch =>
        touch.target instanceof Element && el.contains(touch.target) && !touch.target.closest('button'));
      if (!first || !second) return null;
      return {
        center: fromCenter((first.clientX + second.clientX) / 2, (first.clientY + second.clientY) / 2),
        distance: Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY),
      };
    };
    const startPinch = (event: TouchEvent) => {
      const points = measurePinch(event);
      if (!points || !event.cancelable) return;
      event.preventDefault();
      pinch = { ...points, view: pendingView.current };
    };
    const movePinch = (event: TouchEvent) => {
      if (!pinch || !event.cancelable) return;
      const points = measurePinch(event);
      if (!points) return;
      event.preventDefault();
      moveView(anchoredView(pinch.view, points.distance / Math.max(1, pinch.distance), pinch.center, points.center));
    };
    const endPinch = (event: TouchEvent) => {
      const points = measurePinch(event);
      pinch = pinch && points ? { ...points, view: pendingView.current } : null;
    };
    const cancelPinch = () => { pinch = null; };

    el.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener('touchstart', startPinch, { passive: false });
    el.addEventListener('touchmove', movePinch, { passive: false });
    el.addEventListener('touchend', endPinch);
    el.addEventListener('touchcancel', cancelPinch);
    return () => {
      el.removeEventListener('wheel', wheel);
      el.removeEventListener('touchstart', startPinch);
      el.removeEventListener('touchmove', movePinch);
      el.removeEventListener('touchend', endPinch);
      el.removeEventListener('touchcancel', cancelPinch);
    };
  }, [moveView]);
  const reset = () => moveView(initialView);
  const [width, height] = size;
  /**
   * Convert a viewport pointer into artwork-local coordinates.
   *
   * The pending view stores pan and zoom in screen pixels. To undo that
   * transform, remove the pan, subtract the zoom-around-the-center offset,
   * then divide by the zoom factor. All hidden mesh control points live in
   * this stable local coordinate space, so their offsets remain correct while
   * the camera moves.
   */
  const localPointer = (event: React.PointerEvent<HTMLDivElement>): Point => {
    const bounds = host.current?.getBoundingClientRect();
    const view = pendingView.current;
    if (!bounds) return { x: 0, y: 0 };
    const x = event.clientX - bounds.left;
    const y = event.clientY - bounds.top;
    return {
      x: (x - view.x - (1 - view.zoom) * size[0] / 2) / view.zoom,
      y: (y - view.y - (1 - view.zoom) * size[1] / 2) / view.zoom,
    };
  };
  /**
   * Map a viewport point into the GPU worker's current coordinate space.
   *
   * A composited pan leaves the worker camera at its pre-pan position. Click
   * ripples are viewport coordinates, so this inverse-transforms through the
   * pending CSS view and then forward through the retained worker view.
   */
  const renderPointFromViewport = (point: Point): Point => {
    const current = pendingView.current, base = renderView();
    if (!gpuInteractionBase.current || base === current) return point;
    const logical = {
      x: (point.x - current.x - (1 - current.zoom) * size[0] / 2) / current.zoom,
      y: (point.y - current.y - (1 - current.zoom) * size[1] / 2) / current.zoom,
    };
    return {
      x: base.x + (1 - base.zoom) * size[0] / 2 + base.zoom * logical.x,
      y: base.y + (1 - base.zoom) * size[1] / 2 + base.zoom * logical.y,
    };
  };
  // Pointer capture guarantees that a drag that leaves the artwork still
  // receives pointer-up or pointer-cancel and cannot leave a stale drag.
  const stopMeshDrag = (pointerId: number) => {
    if (meshDrag.current?.id !== pointerId) return;
    meshDrag.current = null;
  };
  return <div className="artboard-shell">
    <div ref={host} className="artboard-host" onDoubleClick={e => { if (!(e.target as Element).closest('button')) reset(); }}
      onPointerDown={e => {
        const target = e.target as Element;
        const wantsRipple = !target.closest('button');
        // Ripples are clicks, not drags. Remember the candidate and decide on
        // pointer-up; otherwise every pan or mesh drag would start a 2.2 s
        // render loop after the movement had already finished.
        if (wantsRipple && e.button === 0) {
          pendingClick.current = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, wantsRipple };
        }
        if (e.button !== 0 || drag.current || target.closest('button')) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        if (meshNetworkEnabled && showGpu) {
          // The lattice is intentionally invisible. Dragging selects the
          // nearest hidden control point, so the artwork remains uncluttered.
          const point = localPointer(e);
          let nearest = 0, nearestDistance = Number.POSITIVE_INFINITY;
          for (let index = 0; index < meshNetworkNodeCount; index++) {
            const distance = Math.hypot(point.x - meshNodeOrigins[index].x, point.y - meshNodeOrigins[index].y);
            if (distance < nearestDistance) { nearestDistance = distance; nearest = index; }
          }
          meshDrag.current = { id: e.pointerId, node: nearest };
          return;
        }
        if (e.pointerType === 'touch') return;
        drag.current = { id: e.pointerId, view: pendingView.current, start: { x: e.clientX, y: e.clientY } };
      }}
      onPointerMove={e => {
        const candidate = pendingClick.current;
        if (candidate?.id === e.pointerId && Math.hypot(e.clientX - candidate.x, e.clientY - candidate.y) > 3) {
          candidate.moved = true;
        }
        const activeMeshDrag = meshDrag.current;
        if (activeMeshDrag?.id === e.pointerId) {
          // Store the offset in artwork-local coordinates. The shader pose is
          // rebuilt from these offsets, and camera updates convert it back to
          // screen coordinates without rebuilding any GPU geometry.
          const point = localPointer(e), base = meshNodeOrigins[activeMeshDrag.node];
          const offset = {
            x: Math.max(-180, Math.min(180, point.x - base.x)),
            y: Math.max(-180, Math.min(180, point.y - base.y)),
          };
          meshOffsets.current[activeMeshDrag.node] = offset;
          // Update the uniform pose directly. React state would only cause an
          // extra render and cannot improve what the shader already receives.
          gpu?.setMesh(createRenderMeshPose());
          return;
        }
        // When mesh interaction is disabled, the same pointer path pans the
        // view instead. This keeps the two interaction modes mutually exclusive.
        const active = drag.current;
        if (active?.id !== e.pointerId) return;
        moveView({ ...active.view, x: active.view.x + e.clientX - active.start.x, y: active.view.y + e.clientY - active.start.y });
      }}
      onPointerUp={e => {
        stopMeshDrag(e.pointerId);
        const candidate = pendingClick.current;
        if (candidate?.id !== e.pointerId) return;
        pendingClick.current = null;
        if (!candidate.wantsRipple || candidate.moved) return;
        const bounds = e.currentTarget.getBoundingClientRect();
        pointerRipple.current = {
          ...renderPointFromViewport({ x: e.clientX - bounds.left, y: e.clientY - bounds.top }),
          start: performance.now(),
        };
        setRippleRevision(revision => revision + 1);
      }}
      onPointerCancel={e => { pendingClick.current = null; stopMeshDrag(e.pointerId); }}
      onLostPointerCapture={e => {
        pendingClick.current = null;
        stopMeshDrag(e.pointerId);
        if (drag.current?.id === e.pointerId) drag.current = null;
      }}>
      {(rasterPlayback || showFrame) && <canvas ref={canvas} className="artwork-playback" aria-hidden="true" hidden={!showFrame} />}
      <div ref={artwork} className="artwork-surface" style={{ width, height }}>
        <canvas ref={snapshotCanvas} className="artwork-snapshot" aria-hidden="true" />
        <svg ref={vectorSvg} className="artwork" xmlns="http://www.w3.org/2000/svg" viewBox={`${width / 2 - width / (2 * rasterZoomRef.current)} ${height / 2 - height / (2 * rasterZoomRef.current)} ${width / rasterZoomRef.current} ${height / rasterZoomRef.current}`} role="img" aria-label={`${project.name}, a generative arithmetic composition`} style={{ width, height }}>
          <g transform={`translate(${frameX} ${frameY}) scale(${fit})`}>
            <g>
              <g ref={rotationGroup}><VectorArtwork key={cpuRevealActive ? `reveal-${playbackRevision}` : 'complete'} creation={cpuRevealActive ? { seed, token: playbackRevision } : null} scene={scene} width={artWidth} height={artHeight} /></g>
            </g>
          </g>
        </svg>
      </div>
      {rendering && <div className="render-status" role="status"><span>{progress}</span><button className="button secondary" onClick={() => { cancelPreview.current(); setRendering(false); }}>Cancel render</button></div>}
      {!rendering && (showFrame || showGpu ? frameEmpty : scene?.empty) && <span className="empty-artwork">{containsAutomaton
        ? 'No marks at this generation. Try another generation or lower the cutout threshold.'
        : 'Add an enabled source to start weaving.'}</span>}
    </div>
    <div className="canvas-tools"><IconButton label="Zoom out" onClick={() => zoom(1 / 1.2)}><Minus size={15} /></IconButton><button ref={zoomValue} className="zoom-value" onClick={reset} title="Reset view">{Math.round(reportedZoom.current * 100)}%</button><IconButton label="Zoom in" onClick={() => zoom(1.2)}><Plus size={15} /></IconButton><span className="tool-divider" /><IconButton label="Fit artwork" onClick={reset}><Focus size={17} /></IconButton><IconButton label="Toggle fullscreen" onClick={() => { if (document.fullscreenElement) void document.exitFullscreen().catch(() => onError('Fullscreen is unavailable.')); else void host.current?.parentElement?.requestFullscreen?.().catch(() => onError('Fullscreen is unavailable in this browser.')); }}><Expand size={16} /></IconButton></div>
  </div>;
}
