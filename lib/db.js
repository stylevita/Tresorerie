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
// Plusieurs écritures en une seule transaction : tout est enregistré, ou rien (erreur, appli fermée en cours).
// ops : [{ store, clear?: true, put?: [valeurs], del?: [ids] }]
export async function atomic(ops) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction([...new Set(ops.map(o => o.store))], 'readwrite');
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Enregistrement interrompu : rien n’a été modifié.'));
    try {
      for (const o of ops) {
        const s = t.objectStore(o.store);
        if (o.clear) s.clear();
        (o.put || []).forEach(v => s.put(v));
        (o.del || []).forEach(id => s.delete(id));
      }
    } catch (e) { try { t.abort(); } catch { /* déjà terminée */ } reject(e); }
  });
}
