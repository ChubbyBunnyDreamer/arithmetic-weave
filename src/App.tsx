import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { ArrowDown, ArrowUp, Check, ChevronDown, CircleHelp, Copy, Download, Eye, EyeOff, FileJson, FolderOpen, Grid2X2, Layers3, Leaf, LockKeyhole, Maximize2, Network, Palette, Plus, Redo2, Settings2, Shuffle, SlidersHorizontal, Sparkles, Square, Trash2, Undo2, UnlockKeyhole, Waves, X } from 'lucide-react';
import RelationEditor from './components/RelationEditor';
import PresetLibrary, { SavePresetDialog } from './components/PresetLibrary';
import { hasAutomaton } from './lib/relations';
import { projectFromFile } from './lib/svg';
import Artboard from './components/Artboard';
import PresetThumbnail from './components/PresetThumbnail';
import GuidedTutorial, { type GuidedTutorialStep } from './components/GuidedTutorial';
import { DraftInput, IconButton, Modal, Range, Section, Select, Toggle } from './components/Controls';
import { useProject } from './hooks/useProject';
import { createLayer, dimensions, PALETTES, serializeProject, type Layer, type Locks, type Project } from './lib/model';
import { freshPreset, PRESETS, varyProject } from './lib/presets';
import { Renderer } from './lib/worker-client';

function WeaveMark({ size = 32 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 40 40" fill="none" aria-hidden="true"><g stroke="currentColor" strokeWidth="1.25"><ellipse cx="20" cy="20" rx="8.5" ry="17" /><ellipse cx="20" cy="20" rx="8.5" ry="17" transform="rotate(60 20 20)" /><ellipse cx="20" cy="20" rx="8.5" ry="17" transform="rotate(120 20 20)" /><circle cx="20" cy="20" r="3" /></g></svg>;
}

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(url), 10000);
}
function fileName(name: string) { return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'arithmetic-weave'; }
function formatPlayhead(time: number) {
  return `${Math.floor(time / 60).toString().padStart(2, '0')}:${(time % 60).toFixed(1).padStart(4, '0')}`;
}

function nextSeed() { return crypto.getRandomValues(new Uint32Array(1))[0]; }

/**
 * The walkthrough is data-driven: each entry names a real control with
 * `data-tutorial-target` and describes one distinct capability. GuidedTutorial
 * measures that control and highlights it; this file does not need to know
 * anything about viewport geometry.
 */
const guidedTutorialStorageKey = 'arithmetic-weave:guided-tutorial:v1';
const guidedTutorialSteps: GuidedTutorialStep[] = [
  {
    target: 'canvas', title: 'Shape the still artwork',
    body: 'Drag anywhere on the artwork to bend its invisible mesh. Click it for a localized wave. The image stays static—there is no playback mode.',
    action: 'Try a drag or click the highlighted artwork.',
  },
  {
    target: 'open-controls', title: 'Open the controls', mobileOnly: true, prepareOnSkip: true,
    body: 'On a phone, the controls are tucked away so the artwork gets the full screen.',
    action: 'Tap the highlighted button.',
  },
  {
    target: 'preset', title: 'Try another composition',
    body: 'Presets replace the whole recipe instantly. Use them as starting points, then edit every layer and relation yourself.',
    action: 'Click this highlighted preset.',
  },
  {
    target: 'design', title: 'Open the design controls',
    body: 'Layers, relations, structure, color, and composition all live here. Select a layer to edit its full recipe.',
    action: 'Click the highlighted Design tab.',
  },
  {
    target: 'layer', title: 'Select a layer',
    body: 'Each layer has its own pattern, palette, opacity, blend mode, and relations. The eye button hides or shows it without deleting anything.',
    action: 'Click the highlighted layer.',
  },
  {
    target: 'relation', title: 'Explore the shape source',
    body: 'A layer draws nothing until it has at least one enabled source relation. Expand a relation to change its prime, source, and parameters.',
    action: 'Click the highlighted relation.',
  },
  {
    target: 'add-relation', title: 'Create a new shape', introduceOnly: true,
    body: 'To make a new shape, add a relation. Start with a source field, then add transforms to reshape it. Without a source relation, the layer remains blank.',
    action: 'After the walkthrough, click Add relation and choose a mathematical source.',
  },
  {
    target: 'interaction', title: 'Open interaction controls', prepareOnSkip: true,
    body: 'Mesh interaction is controlled separately from the artwork itself. It uses the GPU but keeps the presentation surface clean and invisible.',
    action: 'Click the highlighted Interaction tab.',
  },
  {
    target: 'mesh-network', title: 'Enable the invisible mesh',
    body: 'While this is on, dragging the artwork warps the nearest hidden mesh point. Dragging outside the artwork still pans the view when mesh interaction is off.',
    action: 'Click the highlighted switch.',
  },
  {
    target: 'mesh-influence', title: 'Set the reach',
    body: 'A smaller radius makes tight, local bends. A larger radius moves a broader neighborhood around your drag.',
    action: 'Click or drag the highlighted slider.',
  },
  {
    target: 'reset-mesh', title: 'Return to the original image',
    body: 'This clears every mesh deformation without changing the artwork recipe, seed, layers, or colors.',
    action: 'Click the highlighted reset button.',
  },
  {
    target: 'new-composition', title: 'Create a variation',
    body: 'New composition makes a broad change. Mutate makes a smaller one. Lock structure, geometry, or color to protect the parts you like.',
    action: 'Click the highlighted variation button.',
  },
  {
    target: 'close-controls', title: 'Close the controls', mobileOnly: true,
    body: 'Close the panel when you want a full-screen view again. The recipe and mesh stay exactly where you left them.',
    action: 'Tap the highlighted close button.',
  },
  {
    target: 'save-preset', title: 'Save a new preset', introduceOnly: true,
    body: 'When your relations make a composition worth reusing, save it as your own preset. It will appear beside the built-ins in the preset library.',
    action: 'After the walkthrough, click Save preset and give your recipe a name.',
  },
  {
    target: 'save-project', title: 'Save your recipe',
    body: 'Your latest project is also kept on this device. Save project downloads a portable .weave.json you can reopen later.',
    action: 'Click the highlighted save button.',
  },
  {
    target: 'export', title: 'Export your image', introduceOnly: true,
    body: 'Export SVG for editable vector paths, or PNG for a still image up to 4096 pixels. Preview pan and zoom are excluded.',
    action: 'Click the highlighted export button.',
  },
  {
    target: 'restart-tutorial', title: 'Replay the guide',
    body: 'You now know the still artwork, invisible mesh, presets, layers, relations, variations, saving, and export. The walkthrough stays one click away.',
    action: 'Click the highlighted help button whenever you want this guide again.',
  },
];

export default function App() {
  const { project, editing, getCurrent, edit, begin, end, goBack, goForward, canUndo, canRedo, saved, ready } = useProject();
  const [selected, setSelected] = useState(project.layers[0].id);
  const layer = project.layers.find(l => l.id === selected) ?? project.layers[0];
  // Mesh interaction is presentation-only state. It is deliberately not part
  // of the saved recipe: dragging an image should not mutate its mathematical
  // source data.
  const [meshNetworkEnabled, setMeshNetworkEnabled] = useState(false);
  const [meshInfluence, setMeshInfluence] = useState(180);
  // Incrementing this counter asks Artboard to clear all mesh offsets without
  // cloning the project or changing the selected preset.
  const [meshResetRevision, setMeshResetRevision] = useState(0);
  const presentedTime = useRef<number | null>(null);
  const clock = useRef(project.motion.time);
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const [editSession, resetDrafts] = useState(0);
  const undoProject = useCallback(() => {
    const previous = goBack();
    resetDrafts(count => count + 1);
    clock.current = previous.motion.time;
  }, [goBack]);
  const redoProject = useCallback(() => {
    const next = goForward();
    resetDrafts(count => count + 1);
    clock.current = next.motion.time;
  }, [goForward]);
  const [tab, setTab] = useState<'design' | 'interaction'>('design');
  const [mobilePanel, setMobilePanel] = useState(false);
  const controlsButton = useRef<HTMLButtonElement>(null);
  const inspector = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!mobilePanel) return;
    inspector.current?.querySelector<HTMLButtonElement>('.close-controls')?.focus();
    const viewport = window.matchMedia('(max-width:700px)');
    const resize = () => { if (!viewport.matches) setMobilePanel(false); };
    viewport.addEventListener('change', resize);
    return () => { viewport.removeEventListener('change', resize); controlsButton.current?.focus(); };
  }, [mobilePanel]);
  const [modal, setModal] = useState<'export' | 'gallery' | 'savePreset' | null>(null);
  const [toast, setToast] = useState('');
  const [locks, setLocks] = useState<Locks>({ structure: false, geometry: false, colors: false });
  const [exportSize, setExportSize] = useState(2048), [transparent, setTransparent] = useState(false), [exporting, setExporting] = useState(false);
  const [loadedPresetId, setLoadedPresetId] = useState<string>();
  const [projectRevision, setProjectRevision] = useState(0);
  const [notices, setNotices] = useState<Record<string, string>>({});
  const [layerPage, setLayerPage] = useState(0);
  const [exportFormat, setExportFormat] = useState<'svg' | 'export'>('svg');
  const [exportProgress, setExportProgress] = useState('');
  const exportEngine = useRef<Renderer | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const notify = useCallback((message: string) => setToast(message), []);
  const updateNotices = useCallback((next: Record<string, string>) => {
    setNotices(previous => Object.keys(previous).length === Object.keys(next).length &&
      Object.keys(next).every(key => previous[key] === next[key]) ? previous : next);
  }, []);

  useEffect(() => { clock.current = project.motion.time; }, [project.motion.time]);
  useEffect(() => { setLayerPage(page => Math.min(page, Math.max(0, Math.ceil(project.layers.length / 20) - 1))); }, [project.layers.length]);
  useEffect(() => { if (!toast) return; const id = setTimeout(() => setToast(''), 6000); return () => clearTimeout(id); }, [toast]);

  const patchLayer = (patch: Partial<Layer>) => edit(p => ({ ...p, layers: p.layers.map(l => l.id === layer.id ? { ...l, ...patch } : l) }));
  const snapshot = useCallback((): Project => ({ ...project, motion: { ...project.motion, time: clock.current } }), [project]);
  const save = useCallback(() => {
    const active = document.activeElement;
    // Blur commits a focused draft before the shortcut reads the history snapshot.
    if (active instanceof HTMLInputElement && active.hasAttribute('data-draft')) flushSync(() => active.blur());
    const invalid = document.querySelector<HTMLInputElement>('input[data-draft][aria-invalid="true"]');
    if (invalid) {
      if (invalid.closest('.inspector') && window.matchMedia('(max-width:700px)').matches) flushSync(() => setMobilePanel(true));
      for (let parent = invalid.parentElement; parent; parent = parent.parentElement) {
        if (parent instanceof HTMLDetailsElement) parent.open = true;
      }
      invalid.focus();
      notify(`Check ${invalid.getAttribute('aria-label')} before saving.`);
      return;
    }
    const current = getCurrent();
    const target = { ...current, motion: { ...current.motion, time: clock.current } };
    download(new Blob([serializeProject(target)], { type: 'application/json' }), `${fileName(current.name)}.weave.json`);
    notify('Project downloaded. Open this file to continue on any device.');
  }, [getCurrent, notify]);
  const finishTutorial = useCallback(() => {
    try { localStorage.setItem(guidedTutorialStorageKey, 'finished'); } catch { /* Private mode can still use the tutorial in this tab. */ }
    setTutorialOpen(false);
  }, []);
  useEffect(() => {
    if (!ready || navigator.webdriver) return;
    try { if (localStorage.getItem(guidedTutorialStorageKey) === null) setTutorialOpen(true); }
    catch { setTutorialOpen(true); }
  }, [ready]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable;
      if (e.ctrlKey || e.metaKey) {
        if (e.key.toLowerCase() === 's') { e.preventDefault(); if (!document.querySelector('dialog[open]')) save(); }
        if (e.key.toLowerCase() === 'z' && !typing && !document.querySelector('dialog[open]')) { e.preventDefault(); if (e.shiftKey) redoProject(); else undoProject(); }
      }
    };
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  }, [save, undoProject, redoProject]);

  const changeSeed = (seed: number) => {
    if (seed === project.seed) return;
    const resetGeneration = project.layers.some(l => hasAutomaton(l.relations));
    if (resetGeneration) clock.current = 0;
    edit(p => ({ ...p, seed, motion: { ...p.motion, rotate: false, ...(resetGeneration ? { time: 0 } : {}) }}));
  };
  const startTutorial = () => setTutorialOpen(true);
  const load = (p: Project, presetId?: string) => {
    resetDrafts(n => n + 1); setLoadedPresetId(presetId); setLayerPage(0); setProjectRevision(revision => revision + 1);
    clock.current = p.motion.time; edit(structuredClone(p)); setSelected(p.layers[0].id);
  };
  const importFile = async (file?: File) => {
    if (!file) return;
    try {
      const p = projectFromFile(await file.text()); load(p); notify(`Opened “${p.name}”.`);
    } catch (e) { notify(e instanceof SyntaxError ? 'This file is not a valid project. Choose .weave.json or a studio SVG.' : e instanceof Error ? e.message : 'Could not open the project.'); }
    if (input.current) input.current.value = '';
  };
  const addLayer = (duplicate = false) => {
    const next = duplicate ? { ...structuredClone(layer), relations: layer.relations.map(r => ({ ...structuredClone(r), id: crypto.randomUUID() })), id: crypto.randomUUID(), name: `${layer.name.slice(0, 53)} copy` } : { ...createLayer(), name: 'New weave' };
    edit(p => ({ ...p, layers: [...p.layers, next] })); setSelected(next.id); setLayerPage(Math.floor(project.layers.length / 20));
  };
  const moveLayer = (direction: number) => {
    const index = project.layers.findIndex(l => l.id === layer.id), next = index + direction;
    if (next < 0 || next >= project.layers.length) return;
    const layers = [...project.layers]; [layers[index], layers[next]] = [layers[next], layers[index]]; edit({ ...project, layers }); setLayerPage(Math.floor(next / 20));
  };
  const makeVariation = (gentle: boolean) => {
    if (Object.values(locks).every(Boolean)) { notify('Unlock a parameter group to create a variation.'); return; }
    clock.current = 0; edit(varyProject(snapshot(), nextSeed(), locks, gentle));
  };
  const savePreset = () => setModal('savePreset');
  const exportArtwork = async (format = exportFormat, target = snapshot(), close = true) => {
    setExporting(true); setExportProgress('Preparing vector geometry…'); const engine = new Renderer(); exportEngine.current = engine;
    try {
      const [width, height] = dimensions(target.aspect, exportSize);
      const result = await engine.render({ type: format, project: target, width, height, time: target.motion.time, quality: 1, transparent }, setExportProgress);
      if (!result.blob) throw new Error('Export failed. Please try again.');
      download(result.blob, `${fileName(target.name)}.${format === 'svg' ? 'svg' : 'png'}`);
      notify(format === 'svg' ? 'SVG downloaded with its editable recipe.' : `PNG downloaded at ${width} × ${height} pixels.`);
      if (close) setModal(null);
    } catch (e) { if (!(e instanceof Error && e.name === 'AbortError')) notify(e instanceof Error ? e.message : 'Export failed.'); }
    finally { engine.dispose(); exportEngine.current = null; setExporting(false); }
  };
  const range = (label: string, key: keyof Layer, min: number, max: number, step = 0.01, suffix?: string) => <Range label={label} value={layer[key] as number} min={min} max={max} step={step} suffix={suffix} begin={begin} end={end} onChange={v => patchLayer({ [key]: v })} />;
  const visiblePrimes = project.layers.filter(l => l.visible).flatMap(l => l.relations.filter(r => r.enabled && r.kind === 'source' && !['wave', 'noise'].includes(r.source)).map(r => r.kind === 'source' ? r.prime : '')).slice(0, 5);
  const activePreset = PRESETS.find(p => p.project.name === project.name)?.id;

  return <div className="app">
    <header className="app-header" inert={mobilePanel}>
      <a className="brand" href="./" onClick={e => e.preventDefault()} aria-label="Arithmetic Weave studio"><span className="brand-symbol"><WeaveMark /></span><span>arithmetic<span className="brand-light">weave</span><small>GENERATIVE ART STUDIO</small></span></a>
      <div className="header-note"><span className="little-line" /> An exploration of numbers & form</div>
      <div className="header-actions">
        <IconButton dataTutorialTarget="restart-tutorial" label="Open guided tutorial" onClick={startTutorial}><CircleHelp size={19} /></IconButton><span className="header-divider" />
        <button className="button subtle open-button" aria-label="Open project" onClick={() => input.current?.click()}><FolderOpen size={16} /><span>Open</span></button>
        <button className="button subtle preset-save-button" data-tutorial-target="save-preset" aria-label="Save preset" onClick={savePreset}><Plus size={16} /><span>Save preset</span></button>
        <button className="button subtle save-button" data-tutorial-target="save-project" aria-label="Save project" onClick={save}><FileJson size={16} /><span>Save project</span></button>
        <button className="button primary" data-tutorial-target="export" onClick={() => setModal('export')}><Download size={16} /><span>Export</span><span className="export-extension">SVG</span></button>
      </div>
      <input ref={input} className="visually-hidden" type="file" accept=".json,.svg,application/json,image/svg+xml" aria-label="Open project file" onChange={e => void importFile(e.target.files?.[0])} />
    </header>

    <main className="workspace">
      <section inert={mobilePanel} className="studio" aria-label="Artwork workspace">
        <div className="studio-topbar">
          <div className="project-heading"><div className="project-title-row"><DraftInput key={editSession} label="Project name" className="project-name" value={project.name} maxLength={80} onCommit={name => edit(p => ({ ...p, name }))} /><ChevronDown size={13} aria-hidden="true" /></div><span className="save-status">{saved === 'saved' ? <><Check size={11} /> Saved on this device</> : saved === 'saving' ? 'Saving locally…' : 'Local storage unavailable · download to save'}</span></div>
          <div className="studio-actions"><div className="history-buttons"><IconButton label="Undo" onClick={undoProject} disabled={!canUndo}><Undo2 size={17} /></IconButton><IconButton label="Redo" onClick={redoProject} disabled={!canRedo}><Redo2 size={17} /></IconButton></div><span className="tool-divider" /><button className="button text-button gallery-button" onClick={() => setModal('gallery')}><Grid2X2 size={15} /><span>Preset library</span></button></div>
        </div>

        <div className="stage" data-tutorial-target="canvas" style={{ '--art-background': project.background } as React.CSSProperties}>
          <div className="stage-caption"><span className="eyebrow">THE BEAUTY BETWEEN NUMBERS</span><span className="stage-subtitle">A little structure. Infinite possibility.</span></div>
          <div className="stage-format"><span>{project.aspect === 'square' ? '1:1' : project.aspect === 'portrait' ? '3:4' : '4:3'}</span><Square size={12} /></div>
          <Artboard key={ready ? 'ready' : 'restoring'} editing={editing} onNotices={updateNotices} project={project} playing={false} playbackRevision={0} clock={clock} presentedTime={presentedTime} onError={message => { notify(message); }} onFrame={() => {}} onAutomatonFrame={() => {}} projectRevision={projectRevision} meshNetworkEnabled={meshNetworkEnabled} meshInfluence={meshInfluence} meshResetRevision={meshResetRevision} />
          <div className="stage-footnote"><span className="formula-label">{visiblePrimes.length ? visiblePrimes.map(p => `p ${p}`).join(' / ') : project.layers.some(l => l.visible) ? 'Procedural field' : 'All layers hidden'}</span><span>{project.layers.filter(l => l.visible).length} {project.layers.filter(l => l.visible).length === 1 ? 'layer' : 'layers'} · seed {project.seed}</span></div>
        </div>

        <div className="preset-tray"><div className="tray-heading"><span className="eyebrow">A PLACE TO BEGIN</span><div className="tray-actions"><button onClick={startTutorial}>Tutorial <CircleHelp size={13} /></button><button onClick={() => setModal('gallery')}>Explore presets <Plus size={12} /></button></div></div><div className="preset-strip">{PRESETS.map((p, index) => <button key={p.id} className={`preset-card ${activePreset === p.id ? 'selected' : ''}`} data-tutorial-target={index === 0 ? 'preset' : undefined} onClick={() => load(freshPreset(index))} aria-label={`Load ${p.project.name} preset`}><div className="preset-image"><PresetThumbnail project={p.project} paused={editing || !ready} />{activePreset === p.id && <span className="preset-selected"><Check size={10} /></span>}</div><span>{p.project.name}</span><small>{p.category}</small></button>)}</div></div>
        <footer className="studio-footer"><span><WeaveMark size={14} /> Made of mathematics. Shaped by you.</span></footer>
      </section>

      {mobilePanel && <button className="panel-backdrop" tabIndex={-1} aria-hidden="true" onClick={() => setMobilePanel(false)} />}
      <aside ref={inspector} id="artwork-controls" role={mobilePanel ? 'dialog' : undefined} aria-modal={mobilePanel || undefined}
        onKeyDown={event => {
          if (mobilePanel && event.key === 'Escape' && !document.querySelector('dialog[open]')) {
            event.preventDefault(); setMobilePanel(false);
          }
        }} className={`inspector ${mobilePanel ? 'mobile-open' : ''}`} aria-label="Artwork controls">
        <div className="inspector-heading"><div className="inspector-tabs"><button data-tutorial-target="design" className={tab === 'design' ? 'selected' : ''} onClick={() => setTab('design')}><SlidersHorizontal size={15} /> Design</button><button data-tutorial-target="interaction" className={tab === 'interaction' ? 'selected' : ''} onClick={() => setTab('interaction')}><Network size={16} /> Interaction</button></div><IconButton className="close-controls" dataTutorialTarget="close-controls" label="Close controls" onClick={() => setMobilePanel(false)}><X size={19} /></IconButton><span className="inspector-heading-icon"><Settings2 size={16} /></span></div>
        <div className="inspector-scroll" key={`${editSession}-${layer.id}`}>
          {tab === 'design' ? <>
            <Section title="Layers" icon={<Layers3 size={15} />} badge={<span className="count-badge">{project.layers.length}</span>}>
              <div className="layer-list">{project.layers.slice(layerPage * 20, (layerPage + 1) * 20).map((l, localIndex) => <div className={`layer-row ${layer.id === l.id ? 'selected' : ''}`} key={l.id} data-tutorial-target={localIndex === 0 ? 'layer' : undefined}><button className="layer-select" onClick={() => setSelected(l.id)} aria-pressed={layer.id === l.id}><span className="layer-swatch" style={{ background: `linear-gradient(135deg, ${l.colors[1]}, ${l.colors[3]})` }}><WeaveMark size={22} /></span><span><strong>{l.name}</strong><small>{l.relations.length} relations <span>·</span> {l.style}</small></span></button><IconButton label={`${l.visible ? 'Hide' : 'Show'} layer ${layerPage * 20 + localIndex + 1}`} onClick={() => edit(p => ({ ...p, layers: p.layers.map(item => item.id === l.id ? { ...item, visible: !item.visible } : item) }))}>{l.visible ? <Eye size={14} /> : <EyeOff size={14} />}</IconButton></div>)}</div>
              {project.layers.length > 20 && <div className="list-pagination"><button disabled={!layerPage} onClick={() => setLayerPage(layerPage - 1)}>Previous</button><span>{layerPage * 20 + 1}–{Math.min(project.layers.length, (layerPage + 1) * 20)} / {project.layers.length}</span><button disabled={(layerPage + 1) * 20 >= project.layers.length} onClick={() => setLayerPage(layerPage + 1)}>Next</button></div>}
              <div className="layer-actions"><button className="add-layer" onClick={() => addLayer()}><Plus size={13} /> Add layer</button><div><IconButton label="Move layer up" disabled={project.layers[0].id === layer.id} onClick={() => moveLayer(-1)}><ArrowUp size={13} /></IconButton><IconButton label="Move layer down" disabled={project.layers.at(-1)!.id === layer.id} onClick={() => moveLayer(1)}><ArrowDown size={13} /></IconButton><IconButton label="Duplicate layer" onClick={() => addLayer(true)}><Copy size={13} /></IconButton><IconButton label="Delete layer" disabled={project.layers.length <= 1} onClick={() => { const layers = project.layers.filter(l => l.id !== layer.id); edit({ ...project, layers }); setSelected(layers[0].id); }}><Trash2 size={13} /></IconButton></div></div>
              <label className="layer-name-field"><span>Layer name</span><DraftInput label="Layer name" value={layer.name} maxLength={60} onCommit={name => patchLayer({ name })} /></label>
              <div className="two-fields"><Select label="Blend mode" value={layer.blend} onChange={blend => patchLayer({ blend })} options={[{ value: 'source-over', label: 'Normal' }, { value: 'screen', label: 'Screen' }, { value: 'multiply', label: 'Multiply' }, { value: 'difference', label: 'Difference' }]} /><div className="opacity-field">{range('Opacity', 'opacity', 0, 1, 0.01, '%')}</div></div>
            </Section>
            <Section title="Relations" icon={<Waves size={15} />} badge={<span className="count-badge">{layer.relations.length}</span>}>
              <RelationEditor key={layer.id} relations={layer.relations} onChange={relations => patchLayer({ relations })} notices={notices} detail={layer.detail} begin={begin} end={end} />
            </Section>
            <Section title="Form & structure" icon={<Leaf size={15} />}>
              <div className="field-label"><span>Drawing style</span></div><div className="segmented style-options" role="group" aria-label="Drawing style">{([['threads', <Waves size={17} />, 'Threads'], ['mosaic', <Grid2X2 size={17} />, 'Mosaic'], ['contours', <WeaveMark size={19} />, 'Contours']] as [Layer['style'], ReactNode, string][]).map(([value, icon, text]) => <button key={value} aria-pressed={layer.style === value} className={layer.style === value ? 'selected' : ''} onClick={() => patchLayer({ style: value })}>{icon}<span>{text}</span></button>)}</div>
              <Select label="Projection" value={layer.projection} onChange={projection => patchLayer({ projection })} options={[{ value: 'rosette', label: 'Rosette' }, { value: 'plane', label: 'Plane' }, { value: 'spiral', label: 'Spiral' }]} />
              {range('Pattern detail', 'detail', 32, 256, 16)}
              {layer.projection === 'rosette' && range('Petal symmetry', 'symmetry', 1, 24, 1)}
              {layer.projection === 'spiral' && <>{range('Spiral turns', 'turns', 0.5, 6, 0.1)}{range('Ripple symmetry', 'symmetry', 1, 24, 1)}</>}
              {layer.style === 'contours' && range('Contour levels', 'contours', 2, 16, 1)}
              {range('Field displacement', 'displacement', 0, 0.5, 0.01)}
              {range('Scale', 'scale', 0.3, 1.5, 0.01, '%')}
              <Toggle label="Mirror pattern" checked={layer.mirror} onChange={mirror => patchLayer({ mirror })} />
            </Section>
            <Section title="Color & texture" icon={<Palette size={15} />}>
              <div className="field-label"><span>Palette</span><span className="tiny-note">{PALETTES.find(p => p.id === layer.palette)?.name ?? 'Custom palette'}</span></div><div className="palette-picker" role="group" aria-label="Color palette">{PALETTES.map(p => <button key={p.id} title={p.name} aria-label={p.name} aria-pressed={layer.palette === p.id} className={layer.palette === p.id ? 'selected' : ''} onClick={() => patchLayer({ palette: p.id, colors: [...p.colors] })}>{p.colors.map((color, i) => <span key={i} style={{ background: color }} />)}</button>)}</div>
              <div className="custom-colors">{layer.colors.map((color, index) => <label key={index} title={`Palette color ${index + 1}`}><input type="color" aria-label={`Palette color ${index + 1}`} value={color} onChange={e => { const colors = [...layer.colors]; colors[index] = e.target.value; patchLayer({ colors, palette: 'custom' }); }} /><span>{index + 1}</span></label>)}<span>Make it your own</span></div>
              {layer.style !== 'mosaic' && range('Line weight', 'lineWidth', 0.15, 3, 0.05)}
              {range('Contrast', 'contrast', 0.25, 3, 0.05)}
              {range('Cutout threshold', 'threshold', 0, 0.95, 0.01, '%')}
              {range('Grain', 'jitter', 0, 1, 0.01, '%')}
            </Section>
            <Section title="Deformation" icon={<Waves size={15} />} open={false}>
              {range('Rotation', 'rotation', -180, 180, 1, '°')}{range('Twist', 'twist', -6, 6, 0.05)}{range('Organic warp', 'warp', 0, 2, 0.01)}
            </Section>
            <Section title="Composition" icon={<Maximize2 size={15} />} open={false}>
              <Select label="Artboard format" value={project.aspect} onChange={aspect => edit({ ...project, aspect })} options={[{ value: 'square', label: 'Square · 1:1' }, { value: 'portrait', label: 'Portrait · 3:4' }, { value: 'landscape', label: 'Landscape · 4:3' }]} />
              <label className="background-field"><span>Background</span><span className="background-value">{project.background}<input aria-label="Background color" type="color" value={project.background} onChange={e => edit({ ...project, background: e.target.value })} /></span></label>
              <label className="seed-field"><span>Random seed</span><DraftInput label="Random seed" value={String(project.seed)} inputMode="numeric" validate={raw => {
                if (!/^\d+$/.test(raw) || Number(raw) > 4294967295) throw new Error('Enter a whole number from 0 to 4294967295.');
                return String(Number(raw));
              }} onCommit={raw => changeSeed(Number(raw))} /></label>
              <button className="button full secondary" onClick={savePreset}><Plus size={15} /> Save to preset library</button>
            </Section>
          </> : <div className="motion-panel">
            <div className="motion-intro"><span className="motion-symbol"><Network size={30} /></span><p className="eyebrow">SHAPE WITHOUT PLAYBACK</p><h2>Mold the still image.</h2><p>The mesh is invisible. Drag the artwork to bend it and click it for a local wave.</p></div>
            <div data-tutorial-target="mesh-network"><Toggle label="Mesh network" hint="Keep the artwork still, drag it to shape the invisible mesh, and click for a local wave" checked={meshNetworkEnabled} onChange={setMeshNetworkEnabled} /></div>
            <div data-tutorial-target="mesh-influence"><Range label="Mesh influence" value={meshInfluence} min={80} max={320} step={10} suffix=" px" begin={begin} end={end} onChange={setMeshInfluence} /></div>
            <button className="button secondary full" data-tutorial-target="reset-mesh" onClick={() => setMeshResetRevision(revision => revision + 1)}><Network size={15} /> Reset mesh network</button>
            <p className="panel-hint">The mesh is intentionally invisible. While it is enabled, dragging the artwork warps the nearest hidden control point; clicking sends a localized wave. Disable it to drag the view normally. No playback or animation button is included.</p>
          </div>}
        </div>
        <div className="variation-panel"><div className="variation-label"><span className="eyebrow">LEAVE ROOM FOR CHANCE</span><Sparkles size={13} /></div><div className="variation-buttons"><button className="button primary" data-tutorial-target="new-composition" onClick={() => makeVariation(false)}><Shuffle size={15} /> New composition</button><button className="button secondary" onClick={() => makeVariation(true)} title="Make a gentle variation"><Sparkles size={15} /> Mutate</button></div><div className="locks"><span>Keep</span>{(['structure', 'geometry', 'colors'] as const).map(key => <button key={key} className={locks[key] ? 'locked' : ''} aria-pressed={locks[key]} title={`${locks[key] ? 'Unlock' : 'Lock'} ${key} during randomization`} onClick={() => setLocks(v => ({ ...v, [key]: !v[key] }))}>{locks[key] ? <LockKeyhole size={10} /> : <UnlockKeyhole size={10} />}{key === 'colors' ? 'color' : key}</button>)}</div></div>
      </aside>
    </main>
    {!ready && <div className="restore-indicator" role="status">Restoring your local studio…</div>}
    <button ref={controlsButton} inert={mobilePanel} data-tutorial-target="open-controls" aria-controls="artwork-controls" aria-expanded={mobilePanel} className="mobile-controls-button button primary" onClick={() => setMobilePanel(true)}><SlidersHorizontal size={16} /> Open controls</button>
    {toast && <div className="toast" role="status"><span>{toast}</span><IconButton label="Dismiss notification" onClick={() => setToast('')}><X size={15} /></IconButton></div>}

    {modal === 'export' && <Modal title="Take your weave with you." subtitle="True vector paths, or a full-resolution PNG." onClose={() => { if (!exporting) setModal(null); }}><div className="export-preview"><PresetThumbnail project={project} /><div><strong>{project.name}</strong><span>{project.layers.length} layers · editable recipe</span></div></div><Select label="Export format" value={exportFormat} onChange={setExportFormat} options={[{ value: 'svg', label: 'SVG · Vector + editable recipe' }, { value: 'export', label: 'PNG · Raster image' }]} /><Select label="Resolution · longest side" value={String(exportSize)} onChange={v => setExportSize(Number(v))} options={[{ value: '1024', label: '1024 px · Small' }, { value: '2048', label: '2048 px · Recommended' }, { value: '4096', label: '4096 px · Large' }]} /><Toggle label="Transparent background" checked={transparent} onChange={setTransparent} /><p className="panel-hint">{exportFormat === 'svg' ? 'SVG keeps its paths sharp at any zoom. Open it here to recover every editable relation.' : `${dimensions(project.aspect, exportSize).join(' × ')} pixels.`} Preview pan and zoom are excluded.</p><button className="button primary full export-submit" disabled={exporting} onClick={() => void exportArtwork()}>{exporting ? <span className="spinner" /> : <Download size={16} />}{exporting ? 'Rendering…' : `Download ${exportFormat === 'svg' ? 'SVG' : 'PNG'}`}</button>{exporting && <div className="export-work"><p role="status">{exportProgress}</p><button className="button secondary full" onClick={() => exportEngine.current?.cancel()}>Cancel export</button></div>}</Modal>}
    {modal === 'savePreset' && <SavePresetDialog project={snapshot()} existingId={loadedPresetId} onClose={() => setModal(null)} onSaved={id => { setLoadedPresetId(id); setModal(null); }} notify={notify} />}
    {modal === 'gallery' && <PresetLibrary current={snapshot()} onLoad={load} onClose={() => setModal(null)} onSave={savePreset} onDownload={p => { void exportArtwork('svg', p, false); }} notify={notify} />}

    {tutorialOpen && <GuidedTutorial steps={guidedTutorialSteps} onFinish={finishTutorial} />}
  </div>;
}
