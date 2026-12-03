// Service de sauvegarde choisi : Google Drive ou OneDrive (un seul à la fois).
// Les deux modules ont la même interface ; celui-ci aiguille vers le service actif.
import * as gd from './gdrive.js';
import * as od from './onedrive.js';

const P = { gdrive: gd, onedrive: od };
const NOMS = { gdrive: 'Google Drive', onedrive: 'OneDrive' };
const KEY = 'cloud.provider';
export const SERVICES = Object.keys(P);

// Service actif. Avant l'arrivée de Google Drive, seul OneDrive existait : on le reprend s'il était connecté.
export function current() {
  let id = null; try { id = localStorage.getItem(KEY); } catch { /* */ }
  if (P[id]) return id;
  return od.account() ? 'onedrive' : null;
}
const setCurrent = id => { try { id ? localStorage.setItem(KEY, id) : localStorage.removeItem(KEY); } catch { /* */ } };
export const name = (id = current()) => NOMS[id] || 'le cloud';
export const isConfigured = (id = current()) => !!(P[id] && P[id].isConfigured());
export const account = () => { const id = current(); return id ? P[id].account() : null; };
// Connecté (le jeton peut avoir à être renouvelé, sans rien demander).
export const connected = () => { const id = current(); return !!(id && P[id].isConfigured() && P[id].connected()); };
export const login = (id = current(), opts) => P[id].login(opts);
export function logout() { const id = current(); if (id) P[id].logout(); setCurrent(null); }
export const getToken = () => { const id = current(); return id ? P[id].getToken() : Promise.resolve(null); };

// À appeler au démarrage. Renvoie null ou { tokens | silentFailed, silent, service, nom }.
// Une connexion réussie à un service déconnecte l'autre.
export async function handleRedirect() {
  for (const id of SERVICES) {
    let r;
    try { r = await P[id].handleRedirect(); }
    catch (e) { e.service = NOMS[id]; throw e; }
    if (!r) continue;
    if (r.tokens) { SERVICES.filter(x => x !== id).forEach(x => P[x].logout()); setCurrent(id); }
    return { ...r, service: id, nom: NOMS[id] };
  }
  return null;
}

// Fichiers, dans le service actif.
const p = () => { const id = current(); if (!id) throw new Error('Aucun service de sauvegarde connecté.'); return P[id]; };
export const readFile = n => p().readFile(n);
export const readBlob = n => p().readBlob(n);
export const writeFile = (n, c, t) => p().writeFile(n, c, t);
export const removeFile = n => p().removeFile(n);
export const list = f => p().list(f);
export const ensureFolder = f => p().ensureFolder(f);
