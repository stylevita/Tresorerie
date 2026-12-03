// Connexion Google (OAuth 2.0, sans serveur) et accès au dossier « Trésorerie Perso » dans Google Drive.
// L'appli ne demande que drive.file : elle ne voit que les fichiers qu'elle a créés elle-même, rien d'autre du Drive.
// Google ne donne pas de jeton de renouvellement à une appli sans serveur : le jeton dure 1 h, puis l'appli
// refait un aller-retour silencieux chez Google (sans rien demander si la session Google est encore ouverte).
// Même interface que onedrive.js.
import { GOOGLE_CLIENT_ID } from '../config.js';

const AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const FOLDER = 'application/vnd.google-apps.folder';
const ROOT_NAME = 'Trésorerie Perso';
const KEY_TOKENS = 'gd.tokens';
const KEY_STATE = 'gd.state';

export const redirectUri = () => new URL('./', location.href).href;
export const isConfigured = () => !!GOOGLE_CLIENT_ID;

const randomString = n => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(n)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const read = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const write = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch { /* stockage indisponible */ } };

// silent = true : aller-retour sans rien afficher si la session Google est encore ouverte.
export function login({ silent = false } = {}) {
  const state = randomString(16);
  const prev = read(KEY_TOKENS);
  write(KEY_STATE, { state, silent });
  const q = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID, redirect_uri: redirectUri(), response_type: 'token',
    scope: SCOPE, include_granted_scopes: 'true', state,
    prompt: silent ? 'none' : 'select_account'
  });
  if (prev && prev.email) q.set('login_hint', prev.email);
  location.assign(AUTH + '?' + q);
}

// À appeler au démarrage : termine la connexion si on revient de la page Google (réponse dans le « # » de l'adresse).
// Renvoie null (pas de retour de connexion), { tokens, silent } ou { silentFailed: true, reason }.
export async function handleRedirect() {
  const h = new URLSearchParams(location.hash.replace(/^#/, ''));
  if (!h.has('access_token') && !h.has('error')) return null;
  const pk = read(KEY_STATE);
  if (!pk) return null; // pas une connexion lancée par cette appli
  history.replaceState(null, '', redirectUri());
  write(KEY_STATE, null);
  if (pk.state !== h.get('state')) throw new Error('La connexion à Google a expiré. Recommencez.');
  if (h.has('error')) {
    if (pk.silent) { const t = read(KEY_TOKENS); if (t) write(KEY_TOKENS, { ...t, access: null, lost: true }); return { silentFailed: true, reason: h.get('error') }; }
    throw new Error(h.get('error') === 'access_denied' ? 'Connexion à Google annulée.' : 'Connexion à Google impossible (' + h.get('error') + ').');
  }
  // Google laisse décocher l'accès au Drive sur sa page : sans lui, la sauvegarde ne peut pas marcher.
  if (!(h.get('scope') || '').split(' ').includes(SCOPE)) throw new Error('Google Drive n’a pas été autorisé. Recommencez et cochez la case « Voir, modifier, créer et supprimer les fichiers Google Drive que vous utilisez avec cette appli ».');
  const prev = read(KEY_TOKENS) || {};
  const t = {
    access: h.get('access_token'),
    expiresAt: Date.now() + (Number(h.get('expires_in') || 3600) - 120) * 1000,
    name: prev.name || '', email: prev.email || '',
    connectedAt: prev.connectedAt || Date.now(), refreshedAt: Date.now(), lost: false
  };
  write(KEY_TOKENS, t);
  if (!t.email) {
    try {
      const me = await (await api(API + '/about?fields=user(displayName,emailAddress)')).json();
      t.name = (me.user && me.user.displayName) || ''; t.email = (me.user && me.user.emailAddress) || '';
      write(KEY_TOKENS, t);
    } catch { /* nom du compte affiché plus tard */ }
  }
  return { tokens: t, silent: !!pk.silent };
}

export const account = () => read(KEY_TOKENS);
export const connected = () => { const a = account(); return !!(a && !a.lost); };
export const logout = () => { write(KEY_TOKENS, null); ids.clear(); };

// Jeton valide, ou null s'il faut refaire l'aller-retour chez Google.
export async function getToken() {
  const t = read(KEY_TOKENS);
  return t && t.access && Date.now() < t.expiresAt ? t.access : null;
}

async function api(url, opts = {}) {
  const token = await getToken();
  if (!token) throw Object.assign(new Error('Connexion à Google Drive expirée.'), { status: 401 });
  const res = await fetch(url, { ...opts, headers: { Authorization: 'Bearer ' + token, ...(opts.headers || {}) } });
  if (!res.ok) {
    const d = await res.json().catch(() => ({}));
    const err = d.error || {};
    if (res.status === 401) { const t = read(KEY_TOKENS); if (t) write(KEY_TOKENS, { ...t, access: null }); }
    throw Object.assign(new Error(err.message || ('Erreur Google Drive ' + res.status)), { status: res.status, code: (err.errors && err.errors[0] && err.errors[0].reason) || err.status });
  }
  return res;
}
const json = (url, opts) => api(url, opts).then(r => r.json());

// Identifiants Drive déjà trouvés : chemin (« », « historique », « historique/2026-01-31.json »…) → id.
const ids = new Map();
const esc = s => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
const search = (q, fields = 'files(id,name,modifiedTime)') =>
  json(API + '/files?' + new URLSearchParams({ q: q + ' and trashed=false', fields, spaces: 'drive', pageSize: '1000', orderBy: 'createdTime' })).then(d => d.files || []);
const split = path => { const i = path.lastIndexOf('/'); return i < 0 ? ['', path] : [path.slice(0, i), path.slice(i + 1)]; };

// Dossier principal « Trésorerie Perso » (retrouvé même s'il a été renommé ou déplacé).
async function rootId(create) {
  if (ids.has('')) return ids.get('');
  const [f] = await search("appProperties has { key='tresorerie' and value='racine' }");
  if (f) { ids.set('', f.id); return f.id; }
  if (!create) return null;
  const d = await json(API + '/files?fields=id', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: ROOT_NAME, mimeType: FOLDER, appProperties: { tresorerie: 'racine' } }) });
  ids.set('', d.id); return d.id;
}
async function dirId(dir, create) {
  if (!dir) return rootId(create);
  if (ids.has(dir)) return ids.get(dir);
  const parent = await rootId(create); if (!parent) return null;
  const [f] = await search(`name='${esc(dir)}' and mimeType='${FOLDER}' and '${parent}' in parents`);
  if (f) { ids.set(dir, f.id); return f.id; }
  if (!create) return null;
  const d = await json(API + '/files?fields=id', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: dir, mimeType: FOLDER, parents: [parent] }) });
  ids.set(dir, d.id); return d.id;
}
async function fileId(path) {
  if (ids.has(path)) return ids.get(path);
  const [dir, name] = split(path);
  const parent = await dirId(dir, false); if (!parent) return null;
  const [f] = await search(`name='${esc(name)}' and '${parent}' in parents and mimeType!='${FOLDER}'`);
  if (f) ids.set(path, f.id);
  return f ? f.id : null;
}
const notFound = path => Object.assign(new Error('Fichier introuvable sur Google Drive : ' + path), { status: 404 });
// Réessaie une fois si un identifiant gardé en mémoire n'existe plus (fichier supprimé à la main).
async function withId(path, fn) {
  const cached = ids.has(path);
  const id = await fileId(path); if (!id) throw notFound(path);
  try { return await fn(id); }
  catch (e) { if (e.status !== 404 || !cached) throw e; ids.delete(path); const again = await fileId(path); if (!again) throw notFound(path); return fn(again); }
}

export async function writeFile(path, content, type = 'application/json') {
  let id = null;
  try { id = await fileId(path); } catch (e) { if (e.status !== 404) throw e; }
  if (id) {
    try { return await json(`${UPLOAD}/files/${id}?uploadType=media&fields=id`, { method: 'PATCH', headers: { 'Content-Type': type }, body: content }); }
    catch (e) { if (e.status !== 404) throw e; ids.delete(path); }
  }
  const [dir, name] = split(path);
  const parent = await dirId(dir, true);
  const b = 'tresorerie' + randomString(12);
  const meta = JSON.stringify({ name, parents: [parent], mimeType: type });
  const body = new Blob([`--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${b}\r\nContent-Type: ${type}\r\n\r\n`, content, `\r\n--${b}--`]);
  const d = await json(`${UPLOAD}/files?uploadType=multipart&fields=id`, { method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + b }, body });
  ids.set(path, d.id); return d;
}
export const readFile = path => withId(path, id => api(`${API}/files/${id}?alt=media`).then(r => r.text()));
export const readBlob = path => withId(path, id => api(`${API}/files/${id}?alt=media`).then(r => r.blob()));
export async function removeFile(path) {
  const id = await fileId(path); if (!id) return;
  await api(`${API}/files/${id}`, { method: 'DELETE' }).catch(e => { if (e.status !== 404) throw e; });
  ids.delete(path);
}
// Contenu d'un sous-dossier ([] s'il n'existe pas encore), au format de onedrive.js.
export async function list(folder) {
  const parent = await dirId(folder, false); if (!parent) return [];
  const files = await search(`'${parent}' in parents and mimeType!='${FOLDER}'`);
  files.forEach(f => ids.set(folder + '/' + f.name, f.id));
  return files.map(f => ({ id: f.id, name: f.name, lastModifiedDateTime: f.modifiedTime }));
}
export async function ensureFolder(name) { await dirId(name, true); }
