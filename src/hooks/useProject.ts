import { useCallback, useEffect, useRef, useState } from 'react';
import { commit, newHistory, redo, undo, type History } from '../lib/history';
import { parseProject, type Project } from '../lib/model';
import { freshPreset } from '../lib/presets';
import { initializeStorage, loadCurrent, saveCurrent } from '../lib/storage';

export const AUTOSAVE_KEY = 'arithmetic-weave.project.v1';
export const PRESETS_KEY = 'arithmetic-weave.presets.v1';

function restore() {
  try { const saved = localStorage.getItem(AUTOSAVE_KEY); if (saved) return parseProject(JSON.parse(saved)); } catch { /* An invalid or unavailable local save must not prevent starting the editor. */ }
  return freshPreset();
}

export function useProject() {
  const [history, setHistory] = useState<History>(() => newHistory(restore()));
  const current = useRef(history), gesture = useRef<Project | null>(null);
  const [editing, setEditing] = useState(false);
  const [ready, setReady] = useState(false);
  const changed = useRef(false);
  const [saved, setSaved] = useState<'saving' | 'saved' | 'unavailable'>('saving');
  const update = useCallback((next: History) => { current.current = next; setHistory(next); }, []);
  const edit = useCallback((change: Project | ((p: Project) => Project)) => {
    changed.current = true;
    const h = current.current;
    const next = typeof change === 'function' ? change(h.present) : change;
    update(gesture.current ? { ...h, present: next, future: [] } : commit(h, next));
  }, [update]);
  // A slider previews many values, but its starting project is the single undo checkpoint.
  const getCurrent = useCallback(() => current.current.present, []);
  const begin = useCallback(() => { if (!gesture.current) { gesture.current = current.current.present; setEditing(true); } }, []);
  const end = useCallback(() => {
    if (!gesture.current) return;
    const h = current.current, base = gesture.current; gesture.current = null; setEditing(false);
    update(commit({ ...h, present: base }, h.present));
  }, [update]);
  const goBack = useCallback(() => { end(); const next = undo(current.current); update(next); return next.present; }, [end, update]);
  const goForward = useCallback(() => { end(); const next = redo(current.current); update(next); return next.present; }, [end, update]);
  useEffect(() => {
    let cancelled = false;
    void initializeStorage().then(loadCurrent).then(project => {
      if (!cancelled && project && !changed.current) update(newHistory(project));
      if (!cancelled) setReady(true);
    }).catch(() => { if (!cancelled) { setSaved('unavailable'); setReady(true); } });
    return () => { cancelled = true; };
  }, [update]);
  useEffect(() => {
    if (!ready) return;
    setSaved('saving'); let cancelled = false;
    const timer = setTimeout(() => {
      void saveCurrent(history.present).then(() => { if (!cancelled) setSaved('saved'); }).catch(() => { if (!cancelled) setSaved('unavailable'); });
    }, 450);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [history.present, ready]);
  useEffect(() => {
    const persist = () => { if (ready) void saveCurrent(current.current.present).catch(() => {}); };
    window.addEventListener('pagehide', persist);
    return () => window.removeEventListener('pagehide', persist);
  }, [ready]);
  return { project: history.present, editing, getCurrent, edit, begin, end, goBack, goForward, canUndo: history.past.length > 0, canRedo: history.future.length > 0, saved, ready };
}
