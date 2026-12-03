// Sauvegarde automatique sur Google Drive ou OneDrive, restauration, et fichier de secours.
// Google Drive : dossier « Trésorerie Perso » · OneDrive : Applications/<appli>
//   donnees.json            dernière sauvegarde (écrasée à chaque fois)
//   historique/AAAA-MM-JJ.json   une copie par jour, 30 dernières conservées
//   photos/<id>.jpg         photos des chèques (envoyées une seule fois)
import * as db from './db.js';
import * as cloud from './cloud.js';
import { key } from './core.js';
import { VERSION } from '../config.js';

const STORES = ['effets', 'recurrents', 'occurrences', 'depenses', 'categories', 'dettes'];
const APP = 'tresorerie-perso';
const KEEP_DAYS = 30;

let timer = null, running = null, again = false, foldersOk = ''; // foldersOk : service dont les dossiers existent
const listeners = [];
export const onStatus = fn => listeners.push(fn);
const emit = () => listeners.forEach(f => { try { f(); } catch { /* */ } });

// provider : service de la sauvegarde (absent = OneDrive, le seul avant la v0.15).
const DEFAULT = { id: 'backup', provider: '', confirmed: false, uploaded: [], lastOk: 0, lastTry: 0, lastError: '', historyDay: '', conflict: null };
export async function state() { return { ...DEFAULT, ...((await db.get('meta', 'backup')) || {}) }; }
const saveState = s => db.put('meta', s);

export async function snapshot() {
  const data = {};
  for (const s of STORES) data[s] = await db.all(s);
  data.compte = (await db.get('meta', 'compte')) || null;
  return { app: APP, schema: 1, version: VERSION, exportedAt: new Date().toISOString(), data };
}

const canRun = () => !!cloud.current() && cloud.isConfigured() && !!cloud.account() && navigator.onLine;
export function schedule(delay = 4000) { clearTimeout(timer); timer = setTimeout(() => { timer = null; run(); }, delay); }
export function flush() { if (timer) { clearTimeout(timer); timer = null; run(); } }

// Lance une sauvegarde. replace = true : écraser une sauvegarde existante trouvée au premier envoi.
// Renvoie 'reconnexion' si le jeton a expiré (Google : toutes les heures) : l'appli refait alors l'aller-retour.
export function run({ replace = false } = {}) {
  if (running) { again = true; return running; }
  running = doRun(replace).finally(() => { running = null; emit(); if (again) { again = false; schedule(1000); } });
  return running;
}

async function doRun(replace) {
  if (!canRun()) return;
  const st = await state();
  const prov = cloud.current();
  // Changement de service : tout reprendre de zéro (recherche d'une sauvegarde existante, photos à renvoyer).
  if ((st.provider || 'onedrive') !== prov) { Object.assign(st, { provider: prov, confirmed: false, uploaded: [], historyDay: '', conflict: null, lastOk: 0, lastError: '' }); foldersOk = ''; }
  const snap = await snapshot();
  if (!snap.data.compte) return; // appli pas encore démarrée : rien à sauvegarder
  st.lastTry = Date.now(); emit();
  let step = 'connexion';
  try {
    if (!(await cloud.getToken())) return 'reconnexion';
    // Premier envoi depuis cette installation : ne jamais écraser une sauvegarde existante sans accord.
    if (!st.confirmed) {
      step = 'recherche d’une sauvegarde existante';
      let remote = null;
      try { remote = JSON.parse(await cloud.readFile('donnees.json')); } catch (e) { if (e.status !== 404) throw e; }
      if (remote && !replace) { st.conflict = remote.exportedAt || 'inconnue'; return; }
      st.confirmed = true; st.conflict = null;
    }
    const body = JSON.stringify(snap);
    step = 'envoi de donnees.json';
    await cloud.writeFile('donnees.json', body);
    if (foldersOk !== prov) { step = 'création des dossiers'; await cloud.ensureFolder('historique'); await cloud.ensureFolder('photos'); foldersOk = prov; }
    const day = key(new Date());
    step = 'copie du jour';
    await cloud.writeFile(`historique/${day}.json`, body);
    if (st.historyDay !== day) { step = 'nettoyage de l’historique'; await prune(); st.historyDay = day; }
    // Photos pas encore envoyées
    step = 'envoi des photos';
    const up = new Set(st.uploaded || []);
    for (const id of await db.keys('photos')) {
      if (up.has(id)) continue;
      const p = await db.get('photos', id);
      if (p && p.blob) { await cloud.writeFile(`photos/${id}.jpg`, p.blob, 'image/jpeg'); up.add(id); }
    }
    st.uploaded = [...up]; st.lastOk = Date.now(); st.lastError = '';
  } catch (e) {
    st.lastError = (e.message || 'Erreur inconnue') + ' (étape : ' + step + (e.status ? ', ' + e.status : '') + (e.code ? ' ' + e.code : '') + ')';
  } finally {
    await saveState(st);
  }
}

async function prune() {
  const names = (await cloud.list('historique')).map(i => i.name).filter(n => /^\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort();
  for (const n of names.slice(0, Math.max(0, names.length - KEEP_DAYS))) await cloud.removeFile(`historique/${n}`).catch(() => {});
}

// Versions disponibles dans le cloud, de la plus récente à la plus ancienne.
export async function versions() {
  const hist = (await cloud.list('historique')).filter(i => /^\d{4}-\d{2}-\d{2}\.json$/.test(i.name))
    .sort((a, b) => b.name.localeCompare(a.name)).map(i => ({ file: 'historique/' + i.name, date: i.lastModifiedDateTime, day: i.name.slice(0, 10) }));
  return hist;
}
export const latest = async () => { try { return JSON.parse(await cloud.readFile('donnees.json')); } catch (e) { if (e.status === 404) return null; throw e; } };

function validate(snap) {
  if (!snap || snap.app !== APP || !snap.data || typeof snap.data !== 'object') throw new Error('Ce fichier n’est pas une sauvegarde de Trésorerie Perso.');
  for (const s of STORES) {
    const L = snap.data[s];
    if (L != null && (!Array.isArray(L) || L.some(x => !x || typeof x !== 'object' || x.id == null))) throw new Error('Sauvegarde abîmée (' + s + ') : rien n’a été modifié.');
  }
  if (snap.data.compte && snap.data.compte.id !== 'compte') throw new Error('Sauvegarde abîmée (compte) : rien n’a été modifié.');
}
// Remplace les données en une seule transaction (tout ou rien), en gardant une copie de celles d'avant
// pour pouvoir revenir en arrière (« avantImport », hors sauvegarde en ligne). Les photos ne sont jamais effacées.
const AVANT = 'avantImport';
async function importData(snap, source) {
  validate(snap);
  const avant = await snapshot();
  const ops = STORES.map(s => ({ store: s, clear: true, put: snap.data[s] || [] }));
  const meta = { store: 'meta', put: [{ id: AVANT, at: Date.now(), source, snap: avant }] };
  if (snap.data.compte) meta.put.push(snap.data.compte); else meta.del = ['compte'];
  if (!avant.data.compte) meta.put.shift(); // rien à garder (appli neuve)
  ops.push(meta);
  try { await db.atomic(ops); }
  catch (e) { throw new Error('Sauvegarde abîmée ou mémoire pleine : rien n’a été modifié sur ce téléphone (' + (e && e.name || 'erreur') + ').'); }
}
// Données d'avant la dernière restauration ou importation, s'il y en a.
export async function avantImport() {
  const a = await db.get('meta', AVANT); if (!a || !a.snap) return null;
  const d = a.snap.data, n = k => (d[k] || []).length;
  return { at: a.at, source: a.source, effets: n('effets'), recurrents: n('recurrents'), depenses: n('depenses'), dettes: n('dettes') };
}
// Revenir aux données d'avant (les données actuelles deviennent à leur tour la copie « d'avant »).
export async function undoImport() {
  const a = await db.get('meta', AVANT); if (!a || !a.snap) throw new Error('Aucune copie à rétablir.');
  await importData(a.snap, 'retour');
  const st = await state(); Object.assign(st, { confirmed: true, conflict: null, uploaded: [], provider: cloud.current() || st.provider }); await saveState(st); emit();
}
const photoIds = snap => (snap.data.effets || []).map(e => e.photoId).filter(Boolean);

// Restaure depuis le cloud (file = 'donnees.json' ou 'historique/AAAA-MM-JJ.json').
export async function restore(file) {
  const snap = JSON.parse(await cloud.readFile(file));
  await importData(snap, 'restauration');
  let missing = 0;
  for (const id of photoIds(snap)) {
    if (await db.get('photos', id)) continue;
    try { await db.put('photos', { id, blob: await cloud.readBlob(`photos/${id}.jpg`) }); } catch { missing++; }
  }
  const st = await state();
  Object.assign(st, { provider: cloud.current(), confirmed: true, conflict: null, uploaded: photoIds(snap), lastError: '' });
  await saveState(st); emit();
  return { snap, missing };
}

// Fichier de secours (données + photos), à enregistrer où l'on veut (Drive, OneDrive, e-mail…).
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
  let snap; try { snap = JSON.parse(await file.text()); } catch { throw new Error('Fichier illisible : ce n’est pas une sauvegarde de Trésorerie Perso.'); }
  await importData(snap, 'fichier');
  for (const [id, dataUrl] of Object.entries(snap.photos || {})) {
    if (dataUrl) { try { await db.put('photos', { id, blob: await (await fetch(dataUrl)).blob() }); } catch { /* photo ignorée */ } }
  }
  // Les données importées deviendront la sauvegarde en ligne au prochain envoi.
  const st = await state(); Object.assign(st, { confirmed: true, conflict: null, uploaded: [], provider: cloud.current() || st.provider }); await saveState(st); emit();
  return snap;
}
