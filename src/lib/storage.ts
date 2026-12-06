import { parseProject, type Project } from './model';
export const LEGACY_AUTOSAVE = 'arithmetic-weave.project.v1';
export const LEGACY_PRESETS = 'arithmetic-weave.presets.v1';
export type SavedPreset = { id: string; project: Project; updatedAt: number };
let database: Promise<IDBDatabase> | null = null, initialization: Promise<void> | null = null;
function db() {
  if (!database) database = new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('arithmetic-weave', 2);
    open.onupgradeneeded = () => {
      const d = open.result;
      if (!d.objectStoreNames.contains('state')) d.createObjectStore('state', { keyPath: 'key' });
      if (!d.objectStoreNames.contains('presets')) d.createObjectStore('presets', { keyPath: 'id' }).createIndex('recent', ['updatedAt', 'id']);
    };
    open.onsuccess = () => { open.result.onversionchange = () => { open.result.close(); database = null; initialization = null; }; resolve(open.result); };
    open.onerror = () => reject(open.error || new Error('Browser storage is unavailable.'));
    open.onblocked = () => reject(new Error('Close other Arithmetic Weave tabs to update browser storage.'));
  });
  return database;
}
function request<T>(r: IDBRequest<T>): Promise<T> { return new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); }); }
function done(tx: IDBTransaction) { return new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = tx.onabort = () => reject(tx.error || new Error('Browser storage is full or unavailable.')); }); }

/** Migration is atomic. Original localStorage data remains as a backup. */
export function initializeStorage(): Promise<void> {
  if (!initialization) initialization = (async () => {
    const d = await db();
    if (await request(d.transaction('state').objectStore('state').get('migrated-v1'))) return;
    let current: Project | null = null; const presets: Project[] = [];
    try { const raw = localStorage.getItem(LEGACY_AUTOSAVE); if (raw) current = parseProject(JSON.parse(raw)); } catch { /* Invalid legacy data stays in its original key. */ }
    try { const raw = JSON.parse(localStorage.getItem(LEGACY_PRESETS) || '[]'); if (Array.isArray(raw)) for (const p of raw) { try { presets.push(parseProject(p)); } catch { /* Preserve other valid legacy presets. */ } } } catch { /* Storage access can be denied independently of IndexedDB. */ }
    const tx = d.transaction(['state', 'presets'], 'readwrite'), completion = done(tx);
    if (current) tx.objectStore('state').put({ key: 'current', project: current });
    presets.forEach((p, i) => tx.objectStore('presets').put({ id: `legacy-${i}`, project: p, updatedAt: Date.now() + i }));
    tx.objectStore('state').put({ key: 'migrated-v1', value: true });
    await completion;
  })();
  return initialization;
}
export async function loadCurrent(): Promise<Project | null> {
  await initializeStorage(); const d = await db();
  const value = await request(d.transaction('state').objectStore('state').get('current'));
  return value?.project ? parseProject(value.project) : null;
}
export async function saveCurrent(project: Project) {
  await initializeStorage(); const d = await db(), tx = d.transaction('state', 'readwrite'), completion = done(tx);
  tx.objectStore('state').put({ key: 'current', project }); await completion;
}
export async function savePresetRecord(project: Project, id: string = crypto.randomUUID()): Promise<string> {
  await initializeStorage(); const d = await db(), tx = d.transaction('presets', 'readwrite'), completion = done(tx);
  tx.objectStore('presets').put({ id, project, updatedAt: Date.now() }); await completion; return id;
}
export async function deletePresetRecord(id: string) {
  await initializeStorage(); const d = await db(), tx = d.transaction('presets', 'readwrite'), completion = done(tx);
  tx.objectStore('presets').delete(id); await completion;
}
export async function listPresetRecords(before: [number, string] | null = null, pageSize = 24): Promise<{ records: SavedPreset[]; next: [number, string] | null; total: number }> {
  await initializeStorage(); const d = await db(), tx = d.transaction('presets');
  const store = tx.objectStore('presets'), totalRequest = request(store.count());
  const page = await new Promise<{ records: SavedPreset[]; next: [number, string] | null }>((resolve, reject) => {
    const records: SavedPreset[] = [], cursor = store.index('recent').openCursor(before ? IDBKeyRange.upperBound(before, true) : null, 'prev');
    cursor.onerror = () => reject(cursor.error);
    cursor.onsuccess = () => {
      const c = cursor.result;
      if (!c) { resolve({ records, next: null }); return; }
      if (records.length >= pageSize) { const last = records.at(-1)!; resolve({ records, next: [last.updatedAt, last.id] }); return; }
      const record = c.value as SavedPreset;
      try { records.push({ ...record, project: parseProject(record.project) }); } catch { /* One corrupt record must not hide the rest of the library. */ }
      c.continue();
    };
  });
  return { ...page, total: await totalRequest };
}
