// Sauvegarde automatique sur OneDrive, restauration, et fichier de secours.
// OneDrive/Applications/<appli>/
//   donnees.json            dernière sauvegarde (écrasée à chaque fois)
//   historique/AAAA-MM-JJ.json   une copie par jour, 30 dernières conservées
//   photos/<id>.jpg         photos des chèques (envoyées une seule fois)
import * as db from './db.js';
import * as od from './onedrive.js';
import { key } from './core.js';
import { VERSION } from '../config.js';

const STORES = ['effets', 'recurrents', 'occurrences', 'depenses', 'categories', 'dettes'];
const APP = 'tresorerie-perso';
const KEEP_DAYS = 30;

let timer = null, running = null, again = false, foldersOk = false;
const listeners = [];
export const onStatus = fn => listeners.push(fn);
const emit = () => listeners.forEach(f => { try { f(); } catch { /* */ } });

const DEFAULT = { id: 'backup', confirmed: false, uploaded: [], lastOk: 0, lastTry: 0, lastError: '', historyDay: '', conflict: null };
export async function state() { return { ...DEFAULT, ...((await db.get('meta', 'backup')) || {}) }; }
const saveState = s => db.put('meta', s);

export async function snapshot() {
  const data = {};
  for (const s of STORES) data[s] = await db.all(s);
  data.compte = (await db.get('meta', 'compte')) || null;
  return { app: APP, schema: 1, version: VERSION, exportedAt: new Date().toISOString(), data };
}

const canRun = () => od.isConfigured() && !!od.account() && navigator.onLine;
export function schedule(delay = 4000) { clearTimeout(timer); timer = setTimeout(() => { timer = null; run(); }, delay); }
export function flush() { if (timer) { clearTimeout(timer); timer = null; run(); } }

// Lance une sauvegarde. replace = true : écraser une sauvegarde existante trouvée au premier envoi.
export function run({ replace = false } = {}) {
  if (running) { again = true; return running; }
  running = doRun(replace).finally(() => { running = null; emit(); if (again) { again = false; schedule(1000); } });
  return running;
}

async function doRun(replace) {
  if (!canRun()) return;
  const st = await state();
  const snap = await snapshot();
  if (!snap.data.compte) return; // appli pas encore démarrée : rien à sauvegarder
  st.lastTry = Date.now(); emit();
  let step = 'connexion';
  try {
    // Premier envoi depuis cette installation : ne jamais écraser une sauvegarde existante sans accord.
    if (!st.confirmed) {
      step = 'recherche d’une sauvegarde existante';
      let remote = null;
      try { remote = JSON.parse(await od.readFile('donnees.json')); } catch (e) { if (e.status !== 404) throw e; }
      if (remote && !replace) { st.conflict = remote.exportedAt || 'inconnue'; return; }
      st.confirmed = true; st.conflict = null;
    }
    const body = JSON.stringify(snap);
    step = 'envoi de donnees.json';
    await od.writeFile('donnees.json', body);
    if (!foldersOk) { step = 'création des dossiers'; await od.ensureFolder('historique'); await od.ensureFolder('photos'); foldersOk = true; }
    const day = key(new Date());
    step = 'copie du jour';
    await od.writeFile(`historique/${day}.json`, body);
    if (st.historyDay !== day) { step = 'nettoyage de l’historique'; await prune(); st.historyDay = day; }
    // Photos pas encore envoyées
    step = 'envoi des photos';
    const up = new Set(st.uploaded || []);
    for (const id of await db.keys('photos')) {
      if (up.has(id)) continue;
      const p = await db.get('photos', id);
      if (p && p.blob) { await od.writeFile(`photos/${id}.jpg`, p.blob, 'image/jpeg'); up.add(id); }
    }
    st.uploaded = [...up]; st.lastOk = Date.now(); st.lastError = '';
  } catch (e) {
    st.lastError = (e.message || 'Erreur inconnue') + ' (étape : ' + step + (e.status ? ', ' + e.status : '') + (e.code ? ' ' + e.code : '') + ')';
  } finally {
    await saveState(st);
  }
}

async function prune() {
  const names = (await od.list('historique')).map(i => i.name).filter(n => /^\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort();
  for (const n of names.slice(0, Math.max(0, names.length - KEEP_DAYS))) await od.removeFile(`historique/${n}`).catch(() => {});
}

// Versions disponibles sur OneDrive, de la plus récente à la plus ancienne.
export async function versions() {
  const hist = (await od.list('historique')).filter(i => /^\d{4}-\d{2}-\d{2}\.json$/.test(i.name))
    .sort((a, b) => b.name.localeCompare(a.name)).map(i => ({ file: 'historique/' + i.name, date: i.lastModifiedDateTime, day: i.name.slice(0, 10) }));
  return hist;
}
export const latest = async () => { try { return JSON.parse(await od.readFile('donnees.json')); } catch (e) { if (e.status === 404) return null; throw e; } };

function validate(snap) {
  if (!snap || snap.app !== APP || !snap.data) throw new Error('Ce fichier n’est pas une sauvegarde de Trésorerie Perso.');
}
async function importData(snap) {
  validate(snap);
  for (const s of STORES) { await db.clear(s); for (const rec of snap.data[s] || []) await db.put(s, rec); }
  if (snap.data.compte) await db.put('meta', snap.data.compte); else await db.del('meta', 'compte');
}
const photoIds = snap => (snap.data.effets || []).map(e => e.photoId).filter(Boolean);

// Restaure depuis OneDrive (file = 'donnees.json' ou 'historique/AAAA-MM-JJ.json').
export async function restore(file) {
  const snap = JSON.parse(await od.readFile(file));
  await importData(snap);
  let missing = 0;
  for (const id of photoIds(snap)) {
    if (await db.get('photos', id)) continue;
    try { await db.put('photos', { id, blob: await od.readBlob(`photos/${id}.jpg`) }); } catch { missing++; }
  }
  const st = await state();
  Object.assign(st, { confirmed: true, conflict: null, uploaded: photoIds(snap), lastError: '' });
  await saveState(st); emit();
  return { snap, missing };
}

// Fichier de secours (données + photos), à enregistrer où l'on veut (Fichiers → OneDrive).
export async function exportFile() {
  const snap = await snapshot();
  const photos = {};
  for (const id of await db.keys('photos')) {
    const p = await db.get('photos', id);
    if (p && p.blob) photos[id] = await new Promise(res => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => res(null); fr.readAsDataURL(p.blob); });
  }
  snap.photos = photos;
  const name = `tresorerie-sauvegarde-${key(new Date())}.json`;
  return new File([JSON.stringify(snap)], name, { type: 'application/json' });
}
export async function importFile(file) {
  const snap = JSON.parse(await file.text());
  await importData(snap);
  for (const [id, dataUrl] of Object.entries(snap.photos || {})) {
    if (dataUrl) { try { await db.put('photos', { id, blob: await (await fetch(dataUrl)).blob() }); } catch { /* photo ignorée */ } }
  }
  // Les données importées deviendront la sauvegarde OneDrive au prochain envoi.
  const st = await state(); Object.assign(st, { confirmed: true, conflict: null, uploaded: [] }); await saveState(st); emit();
  return snap;
}
