import type { Project } from './model';
export type History = { past: Project[]; present: Project; future: Project[] };
export function newHistory(project: Project): History { return { past: [], present: project, future: [] }; }
export function commit(history: History, project: Project): History {
  if (JSON.stringify(history.present) === JSON.stringify(project)) return history;
  return { past: [...history.past, history.present].slice(-100), present: project, future: [] };
}
export function undo(history: History): History {
  if (!history.past.length) return history;
  return { past: history.past.slice(0, -1), present: history.past.at(-1)!, future: [history.present, ...history.future] };
}
export function redo(history: History): History {
  if (!history.future.length) return history;
  return { past: [...history.past, history.present].slice(-100), present: history.future[0], future: history.future.slice(1) };
}
