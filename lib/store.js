// Chargement et enregistrement des données dans IndexedDB.
// Les dates sont stockées en texte « AAAA-MM-JJ » et redeviennent des Date en mémoire.
import * as db from './db.js';
import { key, parseKey, DEFAULT_CATS } from './core.js';

const DATE_FIELDS = { effets: ['date', 'dateStatut'], recurrents: ['start', 'fin'], depenses: ['date'], dettes: ['date'], meta: ['recalage', 'recalageEsp', 'autoDepuis', 'retardDepuis'] };

const toDb = obj => { const o = {}; for (const [k, v] of Object.entries(obj)) o[k] = v instanceof Date ? key(v) : v; return o; };
const fromDb = (store, obj) => { if (!obj) return obj; const o = { ...obj }; (DATE_FIELDS[store] || []).forEach(f => { if (o[f]) o[f] = parseKey(o[f]); }); return o; };

export async function loadAll() {
  const [compte, effets, recs, occ, deps, cats, dettes] = await Promise.all([
    db.get('meta', 'compte'), db.all('effets'), db.all('recurrents'), db.all('occurrences'), db.all('depenses'), db.all('categories'), db.all('dettes')
  ]);
  const occMap = {}; occ.forEach(o => { occMap[o.id] = o; });
  let categories = cats.sort((a, b) => (a.ordre ?? 0) - (b.ordre ?? 0));
  if (!categories.length) { categories = DEFAULT_CATS.map(c => ({ ...c })); await Promise.all(categories.map(c => db.put('categories', c))); }
  return {
    compte: fromDb('meta', compte) || null,
    effets: effets.map(e => fromDb('effets', e)),
    recs: recs.map(r => fromDb('recurrents', r)),
    occ: occMap,
    deps: deps.map(d => fromDb('depenses', d)),
    dettes: dettes.map(d => fromDb('dettes', d)),
    cats: categories
  };
}

// Prévient la sauvegarde automatique après chaque modification.
let onChange = () => {};
export const setOnChange = fn => { onChange = fn; };
const notify = p => p.then(r => { onChange(); return r; });

export const save = (store, obj) => notify(db.put(store, toDb({ ...obj, modifieLe: Date.now() })));
export const remove = (store, id) => notify(db.del(store, id));
export const savePhoto = (id, blob) => notify(db.put('photos', { id, blob }));
export const getPhoto = id => db.get('photos', id).then(p => p && p.blob);
export const removePhoto = id => notify(db.del('photos', id));
