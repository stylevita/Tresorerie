// Étape 0 : écran de diagnostic. Vérifie sur l'iPhone ce dont l'appli aura besoin :
// installation, hors connexion, stockage local, stockage persistant, connexion OneDrive.
import { VERSION } from './config.js';
import * as db from './lib/db.js';
import * as od from './lib/onedrive.js';

const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fdt = ts => new Date(ts).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const ago = ts => { const m = Math.round((Date.now() - ts) / 60000); if (m < 1) return "à l'instant"; if (m < 60) return 'il y a ' + m + ' min'; const h = Math.round(m / 60); if (h < 48) return 'il y a ' + h + ' h'; return 'il y a ' + Math.round(h / 24) + ' jours'; };

const LOG_KEY = 'od.log';
const readLog = () => { try { return JSON.parse(localStorage.getItem(LOG_KEY)) || []; } catch { return []; } };
const log = (ok, msg) => { const l = readLog(); l.unshift({ t: Date.now(), ok, msg }); try { localStorage.setItem(LOG_KEY, JSON.stringify(l.slice(0, 25))); } catch { /* */ } };

const state = { install: null, sw: null, idb: null, persist: null, od: { status: 'idle', msg: '' } };

function pill(kind, text) { return `<span class="pill ${kind}">${esc(text)}</span>`; }

function render() {
  const s = state;
  const standalone = s.install;
  const acc = od.account();
  const cards = [];

  cards.push(card('Installation', standalone
    ? pill('ok', 'OK') : pill('todo', 'À faire'),
    standalone ? 'L’appli est ouverte depuis l’écran d’accueil, en plein écran.'
      : 'Vous êtes dans Safari. Touchez <b>Partager</b> puis <b>Sur l’écran d’accueil</b>, et rouvrez l’appli depuis son icône. Faites tous les tests depuis l’icône.'));

  cards.push(card('Hors connexion', s.sw === true ? pill('ok', 'OK') : s.sw === false ? pill('err', 'Indisponible') : pill('wait', 'En cours'),
    s.sw === true ? 'L’appli est gardée sur le téléphone et s’ouvre même sans réseau.' : s.sw === false ? 'Le mode hors connexion n’a pas pu s’activer.' : 'Activation…'));

  cards.push(card('Stockage local', s.idb ? pill('ok', 'OK') : s.idb === false ? pill('err', 'Erreur') : pill('wait', 'En cours'),
    s.idb ? `Ouverture n° <b>${s.idb.count}</b> depuis le ${esc(fdt(s.idb.first))}. Si ce compteur augmente à chaque ouverture, les données restent bien sur le téléphone.` : s.idb === false ? 'Impossible d’enregistrer des données sur ce téléphone.' : 'Test…'));

  cards.push(card('Stockage protégé', s.persist === true ? pill('ok', 'OK') : s.persist === false ? pill('todo', 'Non accordé') : pill('wait', 'En cours'),
    s.persist === true ? 'iOS ne supprimera pas les données si le téléphone manque de place.'
      : s.persist === false ? 'iOS n’a pas encore accordé la protection. C’est fréquent dans Safari ; ça s’accorde souvent une fois l’appli installée et utilisée.' : 'Demande…'));

  // OneDrive
  let odBody = '', odPill = '';
  if (!od.isConfigured()) {
    odPill = pill('wait', 'En attente');
    odBody = `L’appli doit d’abord être inscrite chez Microsoft. Adresse de retour à déclarer :<code class="sel">${esc(od.redirectUri())}</code>`;
  } else if (!acc || (!acc.refresh && !acc.access)) {
    odPill = acc ? pill('todo', 'À reconnecter') : pill('todo', 'Non connecté');
    odBody = `${acc ? 'La session a expiré et la reconnexion automatique n’a pas marché.' : 'Connectez votre compte Microsoft pour tester la sauvegarde.'} Cochez « Rester connecté » sur la page Microsoft.
      <button class="btn primary" id="btn-login">Se connecter à OneDrive</button>`;
  } else {
    odPill = s.od.status === 'ok' ? pill('ok', 'OK') : s.od.status === 'err' ? pill('err', 'Erreur') : s.od.status === 'busy' ? pill('wait', 'Test…') : pill('ok', 'Connecté');
    odBody = `Compte : <b>${esc(acc.name || acc.email)}</b>${acc.email ? ' · ' + esc(acc.email) : ''}<br>
      Connecté le ${esc(fdt(acc.connectedAt))} · jeton renouvelé ${esc(ago(acc.refreshedAt))}
      ${s.od.msg ? `<div class="msg ${s.od.status === 'err' ? 'err' : ''}">${s.od.msg}</div>` : ''}
      <div class="btns"><button class="btn primary" id="btn-write">Tester une sauvegarde</button><button class="btn" id="btn-refresh">Tester le renouvellement</button></div>
      <button class="link" id="btn-logout">Se déconnecter</button>`;
  }
  cards.push(card('Sauvegarde OneDrive', odPill, odBody));

  const L = readLog();
  $('#app').innerHTML = `
    <header class="head"><h1>Trésorerie Perso</h1><span class="ver">Étape 0 · v${esc(VERSION)}</span></header>
    <p class="intro">Cet écran vérifie que votre iPhone peut faire tourner l’appli. Ouvrez-le <b>depuis l’icône de l’écran d’accueil</b>, puis revenez-y demain : on saura si la reconnexion OneDrive se fait toute seule.</p>
    <div class="cards">${cards.join('')}</div>
    ${L.length ? `<section class="journal"><h2>Journal OneDrive</h2><ul>${L.map(e => `<li class="${e.ok ? 'ok' : 'err'}"><time>${esc(fdt(e.t))}</time><span>${esc(e.msg)}</span></li>`).join('')}</ul></section>` : ''}
    <p class="foot">Les tests n’enregistrent qu’un petit fichier <code>test-connexion.json</code> dans le dossier de l’appli sur OneDrive.</p>`;

  $('#btn-login')?.addEventListener('click', () => od.login());
  $('#btn-logout')?.addEventListener('click', () => { od.logout(); log(true, 'Déconnexion'); state.od = { status: 'idle', msg: '' }; render(); });
  $('#btn-write')?.addEventListener('click', testWrite);
  $('#btn-refresh')?.addEventListener('click', testRefresh);
}
function card(title, p, body) { return `<section class="card"><div class="ch"><h2>${esc(title)}</h2>${p}</div><div class="cb">${body}</div></section>`; }

async function testWrite() {
  state.od = { status: 'busy', msg: '' }; render();
  try {
    const payload = JSON.stringify({ test: 'Trésorerie Perso', date: new Date().toISOString(), ouvertures: state.idb && state.idb.count }, null, 2);
    await od.writeFile('test-connexion.json', payload);
    const back = await od.readFile('test-connexion.json');
    if (back.trim() !== payload.trim()) throw new Error('Le fichier relu ne correspond pas.');
    const folder = await od.appFolder().catch(() => null);
    const where = folder && folder.name ? `OneDrive › Applications › ${esc(folder.name)}` : 'le dossier de l’appli sur OneDrive';
    state.od = { status: 'ok', msg: `Fichier écrit puis relu dans <b>${where}</b>.` };
    log(true, 'Sauvegarde test réussie');
  } catch (e) {
    state.od = { status: 'err', msg: esc(e.message) };
    log(false, 'Sauvegarde test : ' + e.message);
  }
  render();
}
async function testRefresh() {
  state.od = { status: 'busy', msg: '' }; render();
  try {
    const t = await od.getToken({ forceRefresh: true });
    if (!t) { log(false, 'Renouvellement impossible : jeton expiré'); return autoReconnect(true); }
    state.od = { status: 'ok', msg: 'Jeton renouvelé sans vous redemander de mot de passe.' };
    log(true, 'Renouvellement du jeton réussi');
  } catch (e) {
    state.od = { status: 'err', msg: esc(e.message) };
    log(false, 'Renouvellement : ' + e.message);
  }
  render();
}

// Si le jeton de renouvellement a expiré (24 h), tente un aller-retour silencieux chez Microsoft.
// Une seule tentative toutes les 10 minutes pour éviter une boucle.
function autoReconnect(force) {
  const k = 'od.silentAt'; let last = 0;
  try { last = Number(sessionStorage.getItem(k) || localStorage.getItem(k) || 0); } catch { /* */ }
  if (!force && Date.now() - last < 10 * 60000) return false;
  try { localStorage.setItem(k, String(Date.now())); } catch { /* */ }
  od.login({ silent: true });
  return true;
}

async function start() {
  state.install = !!(navigator.standalone || matchMedia('(display-mode: standalone)').matches);
  render();

  // Retour de la page de connexion Microsoft
  try {
    const r = await od.handleRedirect();
    if (r && r.tokens) { log(true, r.silent ? 'Reconnexion automatique réussie' : 'Connexion à OneDrive'); state.od = { status: 'idle', msg: r.silent ? 'Reconnecté automatiquement, sans saisie.' : 'Connecté. Lancez « Tester une sauvegarde ».' }; }
    if (r && r.silentFailed) { log(false, 'Reconnexion automatique impossible (' + r.reason + ')'); }
  } catch (e) { log(false, 'Connexion : ' + e.message); state.od = { status: 'err', msg: esc(e.message) }; }

  // Hors connexion
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').then(() => navigator.serviceWorker.ready).then(() => { state.sw = true; render(); }).catch(() => { state.sw = false; render(); });
  } else state.sw = false;

  // Stockage local
  try {
    const m = (await db.get('meta', 'ouvertures')) || { id: 'ouvertures', count: 0, first: Date.now() };
    m.count += 1; await db.put('meta', m); state.idb = m;
  } catch { state.idb = false; }

  // Stockage protégé
  try { state.persist = navigator.storage && navigator.storage.persist ? ((await navigator.storage.persisted()) || (await navigator.storage.persist())) : false; } catch { state.persist = false; }
  render();

  // OneDrive : renouvellement automatique au démarrage
  const acc = od.account();
  if (od.isConfigured() && acc) {
    try {
      const t = await od.getToken();
      if (!t && navigator.onLine && autoReconnect(false)) return;
    } catch (e) { log(false, 'Renouvellement au démarrage : ' + e.message); }
    render();
  }
}
start();
