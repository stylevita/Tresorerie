// Connexion Microsoft (OAuth 2.0 + PKCE, sans serveur) et accès au dossier de l'appli dans OneDrive.
// L'appli ne demande que Files.ReadWrite.AppFolder : elle ne voit que OneDrive/Applications/<nom de l'appli>.
import { CLIENT_ID } from '../config.js';

const AUTH = 'https://login.microsoftonline.com/consumers/oauth2/v2.0';
const GRAPH = 'https://graph.microsoft.com/v1.0';
const SCOPES = 'openid profile offline_access Files.ReadWrite.AppFolder';
const KEY_TOKENS = 'od.tokens';
const KEY_PKCE = 'od.pkce';

export const redirectUri = () => new URL('./', location.href).href;
export const isConfigured = () => !!CLIENT_ID;

const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randomString = n => b64url(crypto.getRandomValues(new Uint8Array(n)));
const read = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const write = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch { /* stockage indisponible */ } };

function decodeJwt(t) {
  try {
    const p = t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = decodeURIComponent(atob(p).split('').map(c => '%' + c.charCodeAt(0).toString(16).padStart(2, '0')).join(''));
    return JSON.parse(json);
  } catch { return {}; }
}

function saveTokens(r) {
  const prev = read(KEY_TOKENS) || {};
  const claims = r.id_token ? decodeJwt(r.id_token) : {};
  const t = {
    access: r.access_token,
    refresh: r.refresh_token || prev.refresh,
    expiresAt: Date.now() + (r.expires_in - 120) * 1000,
    name: claims.name || prev.name || '',
    email: claims.preferred_username || prev.email || '',
    connectedAt: prev.connectedAt || Date.now(),
    refreshedAt: Date.now()
  };
  write(KEY_TOKENS, t);
  return t;
}

async function tokenRequest(params) {
  const body = new URLSearchParams({ client_id: CLIENT_ID, scope: SCOPES, ...params });
  const res = await fetch(AUTH + '/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error_description || data.error || ('Erreur ' + res.status));
  return data;
}

// silent = true : aller-retour sans rien afficher si la session Microsoft est encore ouverte
// (sert quand le jeton de renouvellement, valable 24 h pour ce type d'appli, a expiré).
export async function login({ silent = false } = {}) {
  const verifier = randomString(48);
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const state = randomString(16);
  const prev = read(KEY_TOKENS);
  write(KEY_PKCE, { verifier, state, silent });
  const q = new URLSearchParams({
    client_id: CLIENT_ID, response_type: 'code', redirect_uri: redirectUri(), response_mode: 'query',
    scope: SCOPES, code_challenge: challenge, code_challenge_method: 'S256', state,
    prompt: silent ? 'none' : 'select_account'
  });
  if (silent && prev && prev.email) q.set('login_hint', prev.email);
  location.assign(AUTH + '/authorize?' + q);
}

// À appeler au démarrage : termine la connexion si on revient de la page Microsoft.
// Renvoie null (pas de retour de connexion), { tokens, silent } ou { silentFailed: true }.
export async function handleRedirect() {
  const p = new URLSearchParams(location.search);
  if (!p.has('code') && !p.has('error')) return null;
  history.replaceState(null, '', redirectUri());
  const pk = read(KEY_PKCE); write(KEY_PKCE, null);
  if (p.has('error')) {
    if (pk && pk.silent) return { silentFailed: true, reason: p.get('error') };
    throw new Error(p.get('error_description') || p.get('error'));
  }
  if (!pk || pk.state !== p.get('state')) throw new Error('La connexion a expiré. Recommencez.');
  const r = await tokenRequest({ grant_type: 'authorization_code', code: p.get('code'), redirect_uri: redirectUri(), code_verifier: pk.verifier });
  return { tokens: saveTokens(r), silent: !!pk.silent };
}

export const account = () => read(KEY_TOKENS);
export const connected = () => { const a = account(); return !!(a && (a.refresh || a.access)); };
export const logout = () => write(KEY_TOKENS, null);

// Renvoie un jeton valide, en le renouvelant si besoin. null = il faut se reconnecter.
export async function getToken({ forceRefresh = false } = {}) {
  const t = read(KEY_TOKENS);
  if (!t) return null;
  if (!forceRefresh && t.access && Date.now() < t.expiresAt) return t.access;
  if (!t.refresh) return null;
  try {
    return saveTokens(await tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh })).access;
  } catch (e) {
    // Jeton de renouvellement expiré ou révoqué : une reconnexion (silencieuse si possible) est nécessaire.
    if (/invalid_grant|AADSTS700084|AADSTS700082|AADSTS70008|expired/i.test(e.message)) { write(KEY_TOKENS, { ...t, access: null, refresh: null }); return null; }
    throw e;
  }
}

async function graph(path, opts = {}) {
  const token = await getToken();
  if (!token) throw new Error('Non connecté à OneDrive.');
  const res = await fetch(GRAPH + path, { ...opts, headers: { Authorization: 'Bearer ' + token, ...(opts.headers || {}) } });
  if (!res.ok) { const d = await res.json().catch(() => ({})); throw Object.assign(new Error((d.error && d.error.message) || ('Erreur OneDrive ' + res.status)), { status: res.status, code: d.error && d.error.code }); }
  return res;
}

const enc = name => name.split('/').map(encodeURIComponent).join('/');
const item = name => `/me/drive/special/approot:/${enc(name)}`;
export const writeFile = (name, content, type = 'application/json') =>
  graph(`${item(name)}:/content`, { method: 'PUT', headers: { 'Content-Type': type }, body: content }).then(r => r.json());
export const readFile = name => graph(`${item(name)}:/content`).then(r => r.text());
export const readBlob = name => graph(`${item(name)}:/content`).then(r => r.blob());
export const removeFile = name => graph(item(name), { method: 'DELETE' });
export const appFolder = () => graph('/me/drive/special/approot').then(r => r.json());
// Contenu d'un sous-dossier ([] s'il n'existe pas encore).
export const list = folder => graph(`${item(folder)}:/children`)
  .then(r => r.json()).then(d => d.value || []).catch(e => { if (e.status === 404) return []; throw e; });
// Crée un sous-dossier du dossier de l'appli s'il n'existe pas.
// On passe par l'identifiant réel du dossier : OneDrive personnel refuse la création via l'alias « special/approot ».
let approotId = null;
export async function ensureFolder(name) {
  try { await graph(item(name)); return; } catch (e) { if (e.status !== 404) throw e; }
  if (!approotId) approotId = (await appFolder()).id;
  try {
    await graph(`/me/drive/items/${encodeURIComponent(approotId)}/children`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, folder: {}, '@microsoft.graph.conflictBehavior': 'fail' }) });
  } catch (e) { if (e.status !== 409) throw e; }
}
