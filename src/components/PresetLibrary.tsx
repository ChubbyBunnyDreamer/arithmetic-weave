import { useEffect, useState } from 'react';
import { Check, Copy, Download, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { Modal, IconButton } from './Controls';
import PresetThumbnail from './PresetThumbnail';
import { PRESETS, freshPreset } from '../lib/presets';
import { createLayer, type Project } from '../lib/model';
import { deletePresetRecord, listPresetRecords, savePresetRecord, type SavedPreset } from '../lib/storage';

export function SavePresetDialog({ project, existingId, onClose, onSaved, notify }: { project: Project; existingId?: string; onClose: () => void; onSaved: (id: string) => void; notify: (message: string) => void }) {
  const [name, setName] = useState(project.name), [saving, setSaving] = useState(false), [error, setError] = useState('');
  const save = async (update: boolean) => {
    if (!name.trim()) { setError('Give your preset a name.'); return; }
    setSaving(true); setError('');
    try { const id = await savePresetRecord({ ...project, name: name.trim() }, update ? existingId : undefined); onSaved(id); notify(update ? 'Preset updated.' : 'Your recipe is saved in the local library.'); }
    catch (e) { setError(`Could not save: ${(e as Error).message} Download a project file to keep your work.`); }
    finally { setSaving(false); }
  };
  return <Modal title="Keep this recipe." subtitle="Every relation, layer, color, and animation stays editable." onClose={() => { if (!saving) onClose(); }}><div className="export-preview"><PresetThumbnail project={project} /><div><strong>{project.name}</strong><span>{project.layers.length} layers · {project.layers.reduce((n, l) => n + l.relations.length, 0)} relations</span></div></div><label className="preset-name-label">Preset name<input autoFocus value={name} maxLength={80} onChange={e => setName(e.target.value)} /></label>{error && <p className="inline-error" role="alert">{error}</p>}<div className="preset-save-actions">{existingId && <button className="button secondary full" disabled={saving} onClick={() => void save(true)}><RefreshCw size={15} /> Update loaded preset</button>}<button className="button primary full" disabled={saving} onClick={() => void save(false)}><Plus size={15} />{saving ? 'Saving…' : 'Save as new preset'}</button></div><p className="panel-hint">Saved on this device. Use Save project or Download SVG for a portable copy.</p></Modal>;
}

export default function PresetLibrary({ current, onLoad, onClose, onSave, onDownload, notify }: { current: Project; onLoad: (p: Project, id?: string) => void; onClose: () => void; onSave: () => void; onDownload: (project: Project) => void; notify: (message: string) => void }) {
  const [records, setRecords] = useState<SavedPreset[]>([]), [next, setNext] = useState<[number, string] | null>(null), [total, setTotal] = useState(0), [loading, setLoading] = useState(false), [error, setError] = useState('');
  const [renaming, setRenaming] = useState<SavedPreset | null>(null), [name, setName] = useState('');
  const refresh = async (append = false) => {
    setLoading(true);
    try { const page = await listPresetRecords(append ? next : null); setRecords(previous => append ? [...previous, ...page.records] : page.records); setNext(page.next); setTotal(page.total); setError(''); }
    catch (e) { setError(`Local library is unavailable: ${(e as Error).message}`); }
    finally { setLoading(false); }
  };
  useEffect(() => { void refresh(); }, []);
  const action = async (operation: () => Promise<unknown>, message: string) => { try { await operation(); await refresh(); notify(message); } catch (e) { notify(`Could not update the library: ${(e as Error).message}`); } };
  return <Modal title="A starting point. Or your own." subtitle="Load a study, open a saved recipe, or begin with an empty chain." onClose={onClose} wide>
    <div className="library-top-actions"><button className="button primary" onClick={onSave}><Plus size={15} /> Save current as preset</button><button className="button secondary" onClick={() => { onLoad({ ...current, name: 'Untitled recipe', motion: { ...current.motion, time: 0 }, layers: [{ ...createLayer(), relations: [] }] }); onClose(); }}><Plus size={15} /> Blank recipe</button></div>
    <div className="gallery-grid">{PRESETS.map((p, index) => <button className="gallery-card" key={p.id} onClick={() => { onLoad(freshPreset(index)); onClose(); }}><PresetThumbnail project={p.project} /><span className="eyebrow">{p.category}</span><h3>{p.project.name}</h3><p>{p.description}</p></button>)}</div>
    <div className="library-heading"><h3>Your local library <span className="count-badge">{total}</span></h3><span className="tiny-note">No preset-count limit</span></div>
    {error && <p className="inline-error" role="alert">{error}</p>}
    {!records.length && !loading && !error && <p className="empty-library">Your own recipes belong here. Save the current composition to keep all its editable steps.</p>}
    <div className="gallery-grid saved-grid">{records.map(record => <div className="saved-card" key={record.id}><button className="gallery-card" onClick={() => { onLoad(record.project, record.id); onClose(); }}><PresetThumbnail project={record.project} /><h3>{record.project.name}</h3><p>{record.project.layers.reduce((n, l) => n + l.relations.length, 0)} relations · {record.project.layers.length} layers</p></button><div className="saved-preset-tools"><IconButton label={`Rename ${record.project.name}`} onClick={() => { setRenaming(record); setName(record.project.name); }}><Pencil size={13} /></IconButton><IconButton label={`Duplicate preset ${record.project.name}`} onClick={() => void action(() => savePresetRecord({ ...record.project, name: `${record.project.name.slice(0, 74)} copy` }), 'Preset duplicated.')}><Copy size={13} /></IconButton><IconButton label={`Update ${record.project.name} from current`} onClick={() => void action(() => savePresetRecord({ ...current, name: record.project.name }, record.id), 'Preset updated from the current composition.')}><RefreshCw size={13} /></IconButton><IconButton label={`Download SVG preset ${record.project.name}`} onClick={() => onDownload(record.project)}><Download size={13} /></IconButton><IconButton label={`Delete saved preset ${record.project.name}`} onClick={() => void action(() => deletePresetRecord(record.id), 'Preset removed from the local library.')}><Trash2 size={13} /></IconButton></div></div>)}</div>
    {(next || loading) && <button className="button secondary full library-load-more" disabled={loading} onClick={() => void refresh(true)}>{loading ? 'Loading presets…' : 'Load more saved presets'}</button>}
    {renaming && <Modal title="Name your recipe." onClose={() => setRenaming(null)}><label className="preset-name-label">Preset name<input autoFocus value={name} maxLength={80} onChange={e => setName(e.target.value)} /></label><button className="button primary full" disabled={!name.trim()} onClick={() => { const record = renaming; setRenaming(null); void action(() => savePresetRecord({ ...record.project, name: name.trim() }, record.id), 'Preset renamed.'); }}><Check size={15} /> Save name</button></Modal>}
  </Modal>;
}
