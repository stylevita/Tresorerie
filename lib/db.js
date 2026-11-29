// Petit accès à IndexedDB (stockage local du téléphone).
const DB_NAME = 'tresorerie';
const DB_VERSION = 2; // 2 : ajout des dettes
const STORES = ['meta', 'effets', 'recurrents', 'occurrences', 'depenses', 'categories', 'photos', 'dettes'];

let dbp;
export function open() {
  if (!dbp) dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => { const db = req.result; STORES.forEach(s => { if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: 'id' }); }); };
    req.onsuccess = () => { const db = req.result; db.onversionchange = () => db.close(); resolve(db); };
    req.onerror = () => reject(req.error);
  });
  return dbp;
}
const tx = async (store, mode, fn) => {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode); const s = t.objectStore(store); const r = fn(s);
    t.oncomplete = () => resolve(r && 'result' in r ? r.result : undefined);
    t.onerror = () => reject(t.error);
  });
};
export const get = (store, id) => tx(store, 'readonly', s => s.get(id));
export const put = (store, value) => tx(store, 'readwrite', s => s.put(value));
export const all = (store) => tx(store, 'readonly', s => s.getAll());
export const del = (store, id) => tx(store, 'readwrite', s => s.delete(id));
export const keys = (store) => tx(store, 'readonly', s => s.getAllKeys());
export const clear = (store) => tx(store, 'readwrite', s => s.clear());
