// Trésorerie Perso — interface (étape 1 : chèques, LCN, récurrents, solde, dépenses).
import { VERSION } from './config.js';
import * as cloud from './lib/cloud.js';
import { BIO, RANGER, ANDROID } from './lib/platform.js';
import * as store from './lib/store.js';
import { compress } from './lib/photo.js';
import * as ocr from './lib/ocr.js';
import * as backup from './lib/backup.js';
import { buildXlsx } from './lib/xlsx.js';
import { buildIcs, rruleFor } from './lib/ics.js';
import * as lock from './lib/lock.js';
import {
  nf, money, esc, uid, toNumber, TODAY, refreshToday, D, key, parseKey, diff, fDate, fShort, fMonthShort, fMonth, fRel,
  typeL, freqL, isOpen, occurrences, occKey, upcoming, series, alerts, monthStats, monthPlan, dueAuto, addDays, finInfo, fLong, detteInfo, banks, bankId, scoped,
  lateRecs, enRetard, occDone, nextOcc, monthBilan, firstMonth, occPaye
} from './lib/core.js';

/* ---------- État ---------- */
const S = { compte: null, effets: [], recs: [], occ: {}, deps: [], dettes: [], cats: [], ui: { tab: 'accueil', period: 'semaine', filtre: 'tous', mois: -1, moisView: 'un' } };
let BS = { lastOk: 0, lastError: '', conflict: null }; // état de la sauvegarde en ligne (Google Drive ou OneDrive)
let pendingImport = null;
let AV = null; // données d'avant la dernière restauration ou importation (pour revenir en arrière)
// Alertes de trésorerie + alertes de sauvegarde
function allAlerts() {
  if (!S.compte) return [];
  const X = full();
  const A = alerts(X).concat(budgetAlerts(X));
  const hasData = X.effets.length || X.recs.length || X.deps.length || S.dettes.length;
  const sansCompte = multi() ? X.recs.filter(r => r.actif && !r.espece && !r.banque) : [];
  if (sansCompte.length) A.push({ lvl: 'info', ic: '?', t: 'Sur quel compte sont vos prélèvements ?', s: `${sansCompte.length} récurrent(s) sans compte choisi, comptés pour l’instant sur ${B()[0].nom}. Touchez pour les répartir.`, act: 'rec-banks' });
  if (!hasData) return A;
  if (!cloudOk()) A.push({ lvl: 'warn', ic: '↑', t: cloud.account() ? 'Reconnectez ' + cloud.name() : 'Sauvegarde non activée', s: cloud.account() ? 'La connexion a expiré : vos dernières modifications ne sont pas sauvegardées.' : 'Vos données ne sont que sur ce téléphone. Connectez ' + servicesTxt() + ' pour les protéger.', act: 'backup' });
  else if (BS.conflict) A.push({ lvl: 'warn', ic: '↑', t: 'Une sauvegarde ' + cloud.name() + ' existe déjà', s: 'Choisissez de la restaurer ou de la remplacer.', act: 'backup' });
  else if (BS.lastError && (!BS.lastOk || Date.now() - BS.lastOk > 86400000)) A.push({ lvl: 'warn', ic: '↑', t: 'Sauvegarde en échec', s: BS.lastError, act: 'backup' });
  else if (BS.lastOk && Date.now() - BS.lastOk > 3 * 86400000) A.push({ lvl: 'info', ic: '↑', t: 'Dernière sauvegarde ' + ago(BS.lastOk), s: 'Ouvrez l’appli avec internet pour sauvegarder.', act: 'backup' });
  return A;
}
const esp = () => (S.compte && S.compte.especes) || 0; // espèces (0 pour les données d'avant cette fonction)
const cat = id => S.cats.find(c => c.id === id) || S.cats.find(c => c.id === 'div') || { id: 'div', nom: 'Divers', c: '#718096' };
const $ = s => document.querySelector(s);
const persist = p => p.catch(e => toast('Erreur d’enregistrement : ' + e.message));
const saveCompte = () => persist(store.save('meta', { id: 'compte', ...S.compte }));

/* ---------- Banques ---------- */
const B = () => banks(S);
const bank = id => B().find(b => b.id === id);
const multi = () => B().length > 1;
const bankName = x => { const b = bank(bankId(S, x)); return b ? b.nom : ''; };
const ribShort = r => r ? '…' + String(r).replace(/\s/g, '').slice(-4) : '';
const bankRec = b => b.recalage ? parseKey(b.recalage) : S.compte.recalage;
function syncSolde() { if (S.compte && S.compte.banques) S.compte.solde = S.compte.banques.reduce((t, b) => t + b.solde, 0); }
function addBank(bid, amt) { const b = bank(bid) || B()[0]; if (b) { b.solde += amt; syncSolde(); } else S.compte.solde += amt; }
// Données d'avant le multi-banque : le solde devient la « Banque principale ».
function ensureBanques() {
  if (!S.compte || Array.isArray(S.compte.banques)) return;
  S.compte.banques = [{ id: uid(), nom: 'Banque principale', rib: '', solde: S.compte.solde || 0, recalage: key(S.compte.recalage || TODAY) }];
  saveCompte();
}
// Banque utilisée la dernière fois pour ce genre d'élément.
const lastBank = L => bankId(S, L.filter(i => i.banque).sort((a, b) => (b.creeLe || 0) - (a.creeLe || 0))[0]);
const formBank = fd => bankId(S, { banque: fd.get('banque') });
const curBank = f => bankId(S, { banque: ((f && f.querySelector('[name=banque]')) || {}).value });
function bankSelect(sel, label = 'Banque') {
  if (!multi()) return '';
  return `<label class="field"><span>${label}</span><select name="banque">${B().map(b => `<option value="${esc(b.id)}" ${b.id === sel ? 'selected' : ''}>${esc(b.nom)}</option>`).join('')}</select></label>`;
}
// Filtre par banque : les vues sont calculées sur la banque choisie (les alertes restent globales).
const filterBank = () => multi() && S.ui.banque ? bank(S.ui.banque) || null : null;
let RAW = null;
function withBank(fn) {
  const fb = filterBank(); if (!fb) return fn();
  const saved = { compte: S.compte, effets: S.effets, recs: S.recs, deps: S.deps }, v = scoped(S, fb.id);
  RAW = saved; Object.assign(S, { compte: v.compte, effets: v.effets, recs: v.recs, deps: v.deps });
  try { return fn(); } finally { Object.assign(S, saved); RAW = null; }
}
const full = () => RAW ? { ...S, ...RAW } : S;
function bankChips() {
  if (!multi()) return '';
  const cur = (filterBank() || {}).id || 'all';
  return `<div class="chips bankchips" role="group" aria-label="Banque">${[['all', 'Toutes les banques'], ...B().map(b => [b.id, b.nom])].map(([id, l]) => `<button class="chip" data-act="banque:${esc(id)}" aria-pressed="${cur === id}">${esc(l)}</button>`).join('')}</div>`;
}
const photoUrls = {};
async function photoUrl(id) { if (!id) return null; if (photoUrls[id]) return photoUrls[id]; const b = await store.getPhoto(id).catch(() => null); if (!b) return null; return (photoUrls[id] = URL.createObjectURL(b)); }

/* ---------- Journal de connexion au cloud (diagnostic) ---------- */
const LOG_KEY = 'od.log';
const readLog = () => { try { return JSON.parse(localStorage.getItem(LOG_KEY)) || []; } catch { return []; } };
const log = (ok, msg) => { const l = readLog(); l.unshift({ t: Date.now(), ok, msg }); try { localStorage.setItem(LOG_KEY, JSON.stringify(l.slice(0, 25))); } catch { /* */ } };
const fdt = ts => { const d = new Date(ts); return isNaN(d) ? 'date inconnue' : d.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); };
const ago = ts => { const m = Math.round((Date.now() - ts) / 60000); if (m < 1) return "à l'instant"; if (m < 60) return 'il y a ' + m + ' min'; const h = Math.round(m / 60); if (h < 48) return 'il y a ' + h + ' h'; return 'il y a ' + Math.round(h / 24) + ' jours'; };

/* ---------- Composants ---------- */
const icAlert = a => esc(a.ic);
const alertHtml = a => `<button class="alert ${a.lvl}" data-act="${esc(a.act)}"><span class="ic">${icAlert(a)}</span><div><b>${esc(a.t)}</b><span>${esc(a.s)}</span></div></button>`;
const tagFor = x => x.kind === 'rec' ? `<span class="tag rec">Récurrent</span>` : `<span class="tag ${x.e.type === 'lcn' ? 'lcn' : 'chq'}">${typeL(x.e)}</span>`;
function rowHtml(x) {
  const d = x.orig || x.date;
  let sub = tagFor(x);
  if (x.late) sub += `<span class="tag late">En retard</span>`;
  if (x.kind === 'effet' && x.e.statut === 'debite') sub += `<span class="tag ok">${x.e.sens === 'recu' ? 'Encaissé' : 'Débité'}</span>`;
  if (x.kind === 'effet' && x.e.statut === 'rejete') sub += `<span class="tag rej">Rejeté</span>`;
  if (x.kind === 'effet' && !x.inDette && getDette(x.e.detteId)) sub += `<span class="tag">Dette</span>`;
  const ro = x.kind === 'rec' ? S.occ[x.id] : null;
  if (ro && ro.statut === 'debite') sub += `<span class="tag ok">${x.r.sens === 'entree' ? 'Reçu' : ro.auto ? 'Prélevé' : 'Payé'}${ro.espece ? ' · espèces' : ''}</span>`;
  else if (x.passe) sub += `<span class="tag">Passé</span>`;
  if (x.kind === 'effet') { if (x.e.statut === 'reporte') sub += `<span class="tag">Reporté</span>`; sub += `<span>${x.e.sens === 'recu' ? 'Reçu' : 'Émis'}${x.e.numero ? ' · n° ' + esc(x.e.numero) : ''}${multi() && !filterBank() ? ' · ' + esc(bankName(x.e)) : ''}</span>`; }
  else { const f = x.r.actif ? finInfo(x.r, S) : null; if (f && f.last && key(f.last) === key(d)) sub += `<span class="tag ok">Dernière</span>`; sub += `<span>${esc(freqL(x.r))}${x.r.estime ? ' · estimé' : ''}${f && !f.termine ? ' · jusqu’au ' + esc(fLong(f.last || f.fin)) : ''}${x.r.espece ? ' · espèces' : multi() && !filterBank() ? ' · ' + esc(bankName(x.r)) : ''}</span>`; }
  if (x.ajuste) sub += `<span class="tag">Montant ajusté</span>`;
  // ✓ rapide : effet proche, ou échéance de récurrent à régler soi-même (en retard ou dans les 3 jours). Montant estimé : passer par la fiche.
  const quick = x.kind === 'effet' ? isOpen(x.e) && diff(x.e.date, TODAY) <= 3
    : !x.passe && !occDone(ro) && !x.r.estime && (x.late || (x.r.auto === false && diff(d, TODAY) <= 3));
  const row = `<button class="item" data-act="${x.kind === 'effet' ? 'effet:' + x.id : 'rec:' + esc(x.id)}">
    <span class="dblock ${x.late ? 'late' : ''}"><b>${d.getDate()}</b><small>${fMonthShort(d)}</small></span>
    <span class="imain"><span class="ilabel">${esc(x.label)}</span><span class="isub">${sub}</span></span>
    <span class="iamt num ${x.amt < 0 ? 'out' : 'in'}">${money(x.amt, true)}</span></button>`;
  if (!quick) return row;
  const ql = x.kind === 'rec' ? (x.r.sens === 'entree' ? ['regle', 'Marquer reçu', 'Reçu'] : ['regle', 'Marquer payé', 'Payé']) : x.e.sens === 'recu' ? ['debite', 'Marquer encaissé', 'Encaissé'] : ['debite', 'Marquer débité', 'Débité'];
  return `<div class="itemwrap">${row}<button class="quick" data-act="${ql[0]}:${esc(x.id)}" aria-label="${ql[1]}" title="${ql[2]}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg></button></div>`;
}
function chartSvg(pts) {
  const W = 340, H = 180, pl = 4, pr = 4, pt = 24, pb = 28;
  const vals = pts.map(p => p.bal);
  let mn = Math.min(0, ...vals), mx = Math.max(0, ...vals);
  const span = (mx - mn) || 1000; mx += span * 0.1; if (mn < 0) mn -= span * 0.12;
  const x = i => pl + (W - pl - pr) * i / (pts.length - 1);
  const y = v => pt + (H - pt - pb) * (mx - v) / (mx - mn);
  let d = `M${x(0).toFixed(1)},${y(vals[0]).toFixed(1)}`;
  for (let i = 1; i < vals.length; i++) d += ` H${x(i).toFixed(1)} V${y(vals[i]).toFixed(1)}`;
  const y0 = y(0);
  const area = d + ` V${y0.toFixed(1)} H${x(0).toFixed(1)} Z`;
  let iMin = 0, iMax = 0; vals.forEach((v, i) => { if (v < vals[iMin]) iMin = i; if (v > vals[iMax]) iMax = i; });
  const anchor = xx => xx < 50 ? 'start' : xx > W - 50 ? 'end' : 'middle';
  const lab = (i, cls, dy) => { const xx = x(i); return `<text class="${cls}" x="${xx.toFixed(1)}" y="${(y(vals[i]) + dy).toFixed(1)}" text-anchor="${anchor(xx)}">${money(vals[i])}</text>`; };
  const ticks = [0, 10, 20, 30].map(i => { const xx = x(i); return `<line x1="${xx}" x2="${xx}" y1="${H - pb + 2}" y2="${H - pb + 6}" stroke="var(--line)"/><text x="${xx.toFixed(1)}" y="${H - 8}" text-anchor="${anchor(xx)}">${i === 0 ? 'Auj.' : fShort(pts[i].d)}</text>`; }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Solde prévu sur 30 jours">
    <defs><clipPath id="cpUp"><rect x="0" y="0" width="${W}" height="${y0.toFixed(1)}"/></clipPath><clipPath id="cpDn"><rect x="0" y="${y0.toFixed(1)}" width="${W}" height="${(H - y0).toFixed(1)}"/></clipPath></defs>
    <path d="${area}" fill="var(--accent-soft)" clip-path="url(#cpUp)"/>
    <path d="${area}" fill="var(--danger-soft)" clip-path="url(#cpDn)"/>
    <line x1="${pl}" x2="${W - pr}" y1="${y0.toFixed(1)}" y2="${y0.toFixed(1)}" stroke="var(--muted)" stroke-width="1" stroke-dasharray="4 3"/>
    <text x="${W - pr}" y="${(y0 - 4).toFixed(1)}" text-anchor="end">0 DH</text>
    <path d="${d}" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linejoin="round" clip-path="url(#cpUp)"/>
    <path d="${d}" fill="none" stroke="var(--danger)" stroke-width="2" stroke-linejoin="round" clip-path="url(#cpDn)"/>
    <line x1="${pl}" x2="${W - pr}" y1="${H - pb}" y2="${H - pb}" stroke="var(--line)"/>
    ${ticks}
    <circle cx="${x(iMax).toFixed(1)}" cy="${y(vals[iMax]).toFixed(1)}" r="3.5" fill="var(--accent)"/>${lab(iMax, 'v', -8)}
    ${vals[iMin] < 0 ? `<circle cx="${x(iMin).toFixed(1)}" cy="${y(vals[iMin]).toFixed(1)}" r="3.5" fill="var(--danger)"/>${lab(iMin, 'vneg', 16)}` : ''}
    <circle cx="${x(vals.length - 1).toFixed(1)}" cy="${y(vals[vals.length - 1]).toFixed(1)}" r="3" fill="var(--surface)" stroke="var(--accent)" stroke-width="2"/>
  </svg>`;
}

/* ---------- Vues ---------- */
function vBienvenue() {
  return `<section class="card welcome">
    <h2 class="h2">Bienvenue</h2>
    <p>Pour commencer, saisissez le solde actuel de votre compte bancaire, tel qu’il apparaît dans votre appli bancaire. Toutes les prévisions partiront de ce montant.</p>
    <form data-form="recaler">
      <label class="field"><span>Nom de la banque</span><input id="s-nom" name="nom" placeholder="Ex. BMCE, CIH, Attijariwafa…"></label>
      ${soldeField('Solde bancaire (DH)', 'id="s-solde" name="solde" placeholder="0" required')}
      <label class="field amount"><span>Espèces disponibles (DH)</span><input id="s-esp" name="especes" type="text" inputmode="decimal" placeholder="0"></label>
      <button class="btn primary" type="submit">Commencer</button>
    </form>
    <p>Ensuite, ajoutez vos chèques et LCN à venir avec le bouton <b>+</b>, puis vos charges fixes (crédit, abonnements, factures). Vous pourrez ajouter d’autres banques dans Réglages.</p>
  </section>
  <section class="card welcome">
    <h2 class="h2">Vous avez déjà utilisé l’appli ?</h2>
    <p>Récupérez vos données depuis votre sauvegarde en ligne (${esc(servicesTxt())}) ou depuis un fichier de sauvegarde.</p>
    <button class="btn" data-act="${cloudOk() ? 'restore' : 'cloud-pick'}">Restaurer depuis ${esc(cloudOk() ? cloud.name() : servicesTxt())}</button>
    <label class="btn" for="imp-file">Importer un fichier de sauvegarde</label>
    <input id="imp-file" type="file" accept="application/json,.json" hidden>
    <div id="confirm"></div>
  </section>`;
}
const bigNum = v => (v < 0 ? '−' : '') + nf.format(Math.abs(v)); // vrai signe moins (découvert)
function heroTop() {
  const fb = filterBank();
  if (fb) return `<div class="label">Solde ${esc(fb.nom)}</div>
    <div class="big num">${bigNum(S.compte.solde)}<small>DH</small></div>
    <div class="pots"><span>Toutes banques <b class="num">${money(full().compte.solde)}</b></span>${fb.rib ? `<span>RIB <b class="mono">${esc(ribShort(fb.rib))}</b></span>` : ''}</div>`;
  return `<div class="label">Solde total</div>
    <div class="big num">${bigNum(S.compte.solde + esp())}<small>DH</small></div>
    <div class="pots"><span>${multi() ? 'Banques' : 'Banque'} <b class="num">${money(S.compte.solde)}</b></span><span>Espèces <b class="num">${money(esp())}</b></span></div>`;
}
function vAccueil() {
  let eom = new Date(TODAY.getFullYear(), TODAY.getMonth() + 1, 0);
  if (diff(eom, TODAY) < 1) eom = new Date(TODAY.getFullYear(), TODAY.getMonth() + 2, 0);
  const iE = diff(eom, TODAY), all = series(S, Math.max(30, iE)), pts = all.slice(0, 31), A = allAlerts();
  const pE = all[iE].bal, dmin = all.slice(0, iE + 1).reduce((a, x) => x.bal < a.bal ? x : a, all[0]);
  const eomM = eom.toLocaleDateString('fr-FR', { month: 'long' });
  const P = TODAY.getDate() <= 10 ? bilan(-1) : null, P2 = P ? bilan(-2) : null;
  const bref = P && (P.t.sorties || P.t.ent) ? `<section class="card"><div class="sechead"><h2 class="h2">${esc(monthName(P.s).split(' ')[0])} en bref</h2><button class="more" data-act="mois-go:-1">Voir le bilan</button></div>
    <p class="note" style="margin:0">${money(P.t.sorties)} de sorties${P2 && P2.t.sorties ? ` (${P.t.sorties >= P2.t.sorties ? '+' : '−'}${Math.abs(Math.round((P.t.sorties - P2.t.sorties) / P2.t.sorties * 100))} % par rapport à ${esc(P2.s.toLocaleDateString('fr-FR', { month: 'long' }))})` : ''} et ${money(P.t.ent)} d’entrées.</p></section>` : '';
  const per = S.ui.period, to = per === 'jour' ? TODAY : per === 'semaine' ? D(6) : D(29);
  const L = upcoming(S, to);
  const out = L.filter(x => x.amt < 0).reduce((s, x) => s - x.amt, 0), inn = L.filter(x => x.amt > 0).reduce((s, x) => s + x.amt, 0);
  const pLabel = { jour: "aujourd'hui", semaine: 'sur 7 jours', mois: 'sur 30 jours' }[per];
  const empty = !S.effets.length && !S.recs.length;
  return `
  <section class="hero">
    ${heroTop()}
    <div class="meta"><span>Solde mis à jour ${fRel(filterBank() ? bankRec(filterBank()) : S.compte.recalage)}</span>·<button data-act="recaler">Mettre à jour</button>·<button data-act="mouvement">Dépôt / retrait</button></div>
    <button class="simbtn" data-act="simul">Puis-je signer un chèque ou une LCN ?</button>
    <div class="dispo ${dmin.bal < 0 ? 'neg' : ''}"><span>Disponible jusqu’au ${esc(eom.getDate() + ' ' + eomM)}</span><b class="num">${money(dmin.bal)}</b>
      <small>${dmin.bal < 0 ? `Le solde passe sous zéro le ${esc(fShort(dmin.d).replace(/\.$/, ''))} : provision à prévoir.` : dmin.bal < pE - 0.5 ? `Le plus bas prévu, le ${esc(fShort(dmin.d).replace(/\.$/, ''))}. Fin ${esc(eomM)} : ${money(pE)}.` : 'Ce qui reste une fois payé tout ce qui est déjà prévu d’ici là.'}</small></div>
  </section>
  ${empty ? `<section class="card welcome"><h2 class="h2">Ajoutez vos premières échéances</h2><p>Touchez <b>+</b> pour saisir un chèque, une LCN ou une charge récurrente. Elles apparaîtront ici avec le total à prévoir.</p><button class="btn primary" data-act="ajouter">Ajouter</button></section>` : ''}
  ${A.length ? `<section id="alertes"><div class="sechead"><h2 class="h2">À surveiller</h2>${A.length > 3 ? `<button class="more" data-act="alertes">Voir les ${A.length} alertes</button>` : `<span class="note">${A.length} alerte${A.length > 1 ? 's' : ''}</span>`}</div><div class="alerts">${A.slice(0, 3).map(alertHtml).join('')}</div></section>`
    : (empty ? '' : `<section class="alerts"><div class="alert ok"><span class="ic">✓</span><div><b>Rien à signaler</b><span>Aucune échéance en retard ni manque de provision.</span></div></div></section>`)}
  ${bref}
  ${empty ? '' : `<section class="card">
    <div class="seg" role="group" aria-label="Période">
      <button data-act="period:jour" aria-pressed="${per === 'jour'}">Aujourd'hui</button>
      <button data-act="period:semaine" aria-pressed="${per === 'semaine'}">7 jours</button>
      <button data-act="period:mois" aria-pressed="${per === 'mois'}">30 jours</button>
    </div>
    <div class="totals">
      <div class="out"><span>À sortir ${pLabel}</span><b class="num">${money(out)}</b></div>
      <div class="in"><span>À recevoir ${pLabel}</span><b class="num">${money(inn)}</b></div>
    </div>
    <div class="list">${L.length ? L.map(rowHtml).join('') : `<div class="empty">Aucune échéance ${pLabel}.</div>`}</div>
  </section>
  <section class="card chart" id="chart">
    <div class="sechead"><h2 class="h2">Solde bancaire prévu sur 30 jours</h2></div>
    ${chartSvg(pts)}
    <div class="legend"><span><i style="background:var(--accent)"></i>Solde prévu</span><span><i style="background:var(--danger)"></i>Sous zéro : provision à prévoir</span></div>
  </section>`}`;
}
const fD = d => fDate(d).replace(/\.$/, ''); // date en fin de phrase (évite « déc.. »)
// Récurrents à durée limitée
const finTxt = r => { const f = finInfo(r, S); return f && !f.termine ? `<span>Jusqu’au ${esc(fLong(f.last || f.fin))} · reste ${f.n}</span>` : ''; };
const finDl = r => { const f = finInfo(r, S); if (!f) return '<dt>Dernière échéance</dt><dd>Sans date de fin</dd>';
  return `<dt>Dernière échéance</dt><dd>${f.last ? esc(fLong(f.last)) : esc(fLong(f.fin))}</dd>` + (f.termine ? '<dt>Reste</dt><dd>Terminé</dd>' : `<dt>Reste à ${r.sens === 'sortie' ? 'payer' : 'recevoir'}</dt><dd class="num">${f.n} × ${money(r.montant)} = ${money(f.total)}</dd>`); };
function finHint() {
  const f = $('form[data-form=recurrent]'); if (!f) return 'Pour un crédit ou un abonnement qui s’arrête. Laissez vide s’il n’a pas de fin.';
  const g = n => f.querySelector(`[name=${n}]`), sel = n => f.querySelector(`[name=${n}]:checked`);
  const fin = g('fin').value, date = g('date').value, m = toNumber(g('montant').value);
  if (!fin) return 'Pour un crédit ou un abonnement qui s’arrête. Laissez vide s’il n’a pas de fin.';
  if (!date) return '';
  const start = parseKey(date), end = parseKey(fin);
  if (end < start) return 'La dernière échéance doit être après la prochaine date.';
  const r = { freq: g('freq').value, start, jour: start.getDate(), fin: end };
  const n = occurrences(r, start, end).length;
  return `${n} ${sel('sens') && sel('sens').value === 'entree' ? 'versement' : 'prélèvement'}${n > 1 ? 's' : ''} restant${n > 1 ? 's' : ''}` + (m ? ` · total ${money(n * m)}` : '') + '.';
}
// Dépenses rapides : celles refaites au moins 2 fois ces 4 derniers mois, enregistrées en un tap.
const favAct = x => 'qdep:' + [x.cat, x.montant, x.espece ? 1 : 0, x.detteId || '', x.espece ? '' : (x.banque || ''), encodeURIComponent(x.note || '')].join('|');
function favorites() {
  const G = {}, from = D(-120);
  S.deps.filter(d => d.date >= from && (!d.detteId || detteOuverte(d.detteId))).forEach(d => { const k = favAct(d); const g = G[k] = G[k] || { x: d, n: 0, last: 0 }; g.n++; if (d.date > g.last) { g.last = d.date; g.x = d; } });
  return Object.values(G).filter(g => g.n >= 2).sort((a, b) => (b.n - a.n) || (b.last - a.last)).slice(0, 6).map(g => g.x);
}
function favHtml(card) {
  const F = favorites(); if (!F.length) return '';
  const chips = `<div class="favs">${F.map(x => `<button class="fav" data-act="${esc(favAct(x))}"><i style="background:${esc(cat(x.cat).c)}"></i><span>${esc(depLabel(x))}</span><b class="num">${money(x.montant)}</b>${x.espece ? '<small>espèces</small>' : ''}</button>`).join('')}</div>`;
  return card ? `<section class="card"><div class="sechead"><h2 class="h2">Dépenses rapides</h2><span class="note">un tap = aujourd’hui</span></div>${chips}</section>`
    : `<div class="label">Dépenses rapides · un tap pour enregistrer aujourd’hui</div>${chips}`;
}
const effetItem = e => ({ kind: 'effet', id: e.id, date: e.date, orig: e.date, late: isOpen(e) && e.date < TODAY, amt: e.sens === 'emis' ? -e.montant : e.montant, label: e.tiers, e });
const monthName = d => { const s = d.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }); return s.charAt(0).toUpperCase() + s.slice(1); };
const plur = (n, s, p = s + 's') => n + ' ' + (n > 1 ? p : s);

/* ---------- Échéances : ce qui est à venir ---------- */
function vEcheances() {
  const f = ['tous', 'cheque', 'lcn', 'rec'].includes(S.ui.filtre) ? S.ui.filtre : 'tous';
  const chips = [['tous', 'Tout'], ['cheque', 'Chèques'], ['lcn', 'LCN'], ['rec', 'Récurrents']]
    .map(([k, l]) => `<button class="chip" data-act="filtre:${k}" aria-pressed="${f === k}">${l}</button>`).join('');
  let body = '';
  if (f === 'rec') body = mesRecurrents();
  else {
    let L = upcoming(S, D(90));
    if (f !== 'tous') L = L.filter(x => x.kind === 'effet' && x.e.type === f);
    // Effets au-delà de 90 jours (LCN lointaines) : affichés aussi
    S.effets.filter(e => isOpen(e) && e.date > D(90) && (f === 'tous' || e.type === f)).sort((a, b) => a.date - b.date).forEach(e => L.push(effetItem(e)));
    const G = [['late', 'En retard'], ['t0', "Aujourd'hui"], ['t1', '7 prochains jours'], ['t2', 'Semaine suivante'], ['t3', 'Dans le mois'], ['t4', 'Plus tard']];
    const bucket = x => { if (x.late) return 'late'; const n = diff(x.date, TODAY); return n === 0 ? 't0' : n < 7 ? 't1' : n < 14 ? 't2' : n <= 30 ? 't3' : 't4'; };
    body = G.map(([k, l]) => {
      const items = L.filter(x => bucket(x) === k); if (!items.length) return '';
      const tot = items.reduce((s, x) => s + x.amt, 0);
      return `<section class="card group ${k === 'late' ? 'late' : ''}"><div class="ghead"><b>${l}</b><span class="num">${money(tot, true)}</span></div><div class="list">${items.map(rowHtml).join('')}</div></section>`;
    }).join('') || `<section class="card"><div class="empty">Aucune échéance à venir. Touchez + pour en ajouter.</div></section>`;
    body += `<p class="note" style="margin:0;text-align:center">Les mois passés, avec leurs totaux et leur détail, sont dans l’onglet <button class="lnk" data-act="mois-go:-1">Mois</button>.</p>`;
  }
  return `<div class="search"><input id="q" type="search" placeholder="Rechercher : chèques, récurrents, dépenses, dettes" value="${esc(S.ui.q || '')}" autocomplete="off" aria-label="Rechercher"></div><div id="qres"></div><div id="echbody"><div class="chips" role="group" aria-label="Filtrer">${chips}</div>${body}</div>`;
}
// Mes récurrents : les charges et revenus eux-mêmes, du plus cher au moins cher sur un an.
const PAR_AN = { hebdo: 52, mensuel: 12, trimestriel: 4, annuel: 1 };
function mesRecurrents() {
  const A = S.recs.filter(r => r.actif).map(r => ({ r, an: r.montant * PAR_AN[r.freq] })).sort((a, b) => b.an - a.an);
  const out = A.filter(x => x.r.sens === 'sortie'), inn = A.filter(x => x.r.sens === 'entree');
  const tot = out.reduce((t, x) => t + x.an, 0);
  const item = x => { const r = x.r, nx = nextOcc(S, r);
    return `<button class="item" data-act="rec:${esc(r.id)}|${nx ? key(nx) : ''}"><span class="catsq" style="background:${esc(cat(r.cat).c)}">${esc(r.libelle.charAt(0))}</span><span class="imain"><span class="ilabel">${esc(r.libelle)}</span><span class="isub"><span>${esc(freqL(r))}${r.estime ? ' · estimé' : ''}${r.espece ? ' · espèces' : multi() ? ' · ' + esc(bankName(r)) : ''}${r.auto === false || r.espece ? ' · à payer soi-même' : ' · prélevé auto'}</span>${finTxt(r)}</span></span><span class="iamt num ${r.sens === 'sortie' ? 'out' : 'in'}">${money(r.sens === 'sortie' ? -r.montant : r.montant, true)}<small>${money(x.an)} / an</small></span></button>`; };
  return `<section class="card"><div class="sechead"><h2 class="h2">Mes récurrents</h2><span>${multi() && S.recs.some(r => r.actif) ? '<button class="more" data-act="rec-banks">Comptes</button> · ' : ''}<button class="more" data-act="form:recurrent">Ajouter</button></span></div>
    ${out.length ? `<div style="display:flex;align-items:baseline;gap:10px;flex-wrap:wrap"><span class="kpi num">${money(Math.round(tot / 12))}</span><span class="note">de charges par mois en moyenne, soit ${money(tot)} par an</span></div>` : ''}
    <div class="list" style="margin-top:6px">${out.map(item).join('') || '<div class="empty">Aucune charge récurrente. Ajoutez crédit, loyer, abonnements, factures…</div>'}</div>
    ${inn.length ? `<div class="label" style="margin-top:12px">Revenus</div><div class="list">${inn.map(item).join('')}</div>` : ''}
    <p class="note" style="margin:10px 0 0">Touchez un récurrent pour le modifier, l’arrêter ou voir son historique. Un abonnement de 100 DH par mois coûte 1 200 DH par an.</p>
  </section>`;
}

/* ---------- Mois : bilan des mois passés, mois en cours, mois à venir ---------- */
const VIA = v => v === 'esp' ? 'Espèces' : (bank(v) || {}).nom || '';
const moisBid = () => (filterBank() || {}).id || null;
const bilan = mo => monthBilan(full(), mo, moisBid());
const ST_REC = { paye: ['ok', 'Payé'], preleve: ['ok', 'Prélevé'], sanssuivi: ['', 'Sans suivi'], retard: ['late', 'En retard'], avenir: ['', 'À venir'], ignore: ['', 'Ignorée'] };
const ST_EFF = { debite: ['ok', 'Débité'], rejete: ['rej', 'Rejeté'], retard: ['late', 'En retard'], avenir: ['', 'À venir'] };
function tlines(Bl, mo) {
  const T = Bl.t, R = Bl.recOut, E = Bl.effOut, n = (L, st) => L.filter(x => st.includes(x.st)).length;
  const subRec = [n(R, ['paye', 'preleve', 'sanssuivi']) ? plur(n(R, ['paye', 'preleve', 'sanssuivi']), 'payé') : 'aucun payé', n(R, ['retard']) ? n(R, ['retard']) + ' en retard' : '', n(R, ['avenir']) ? n(R, ['avenir']) + ' à venir' : ''].filter(Boolean).join(' · ');
  const subEff = [n(E, ['debite']) ? plur(n(E, ['debite']), 'débité') : 'aucun débité', n(E, ['retard']) ? n(E, ['retard']) + ' en retard' : '', n(E, ['avenir']) ? n(E, ['avenir']) + ' à venir' : '', n(E, ['rejete']) ? plur(n(E, ['rejete']), 'rejeté') : ''].filter(Boolean).join(' · ');
  const subDep = (Bl.deps.length ? plur(Bl.deps.length, 'dépense') : 'aucune dépense') + (T.espDep && T.espDep < T.dep ? ` · dont ${money(T.espDep)} en espèces` : T.espDep ? ' · en espèces' : '');
  const L = [['rec', 'var(--accent)', 'Récurrents', T.rec, subRec, R.length], ['eff', 'var(--info)', 'Chèques et LCN', T.eff, subEff, E.length], ['dep', 'var(--warn)', 'Dépenses', T.dep, subDep, Bl.deps.length]];
  const ent = Bl.recIn.concat(Bl.effIn);
  return `<div class="tlines">${L.map(([k, c, l, v, sub, any]) => `<button class="tline" data-act="mdet:${mo}:${k}" ${any ? '' : 'disabled'}><i style="background:${c}"></i><span>${l}<small>${esc(sub)}</small></span><b class="num">${money(v)}</b><span class="go">›</span></button>`).join('')}
    <button class="tline in" data-act="mdet:${mo}:ent" ${ent.length ? '' : 'disabled'}><i style="background:var(--ok)"></i><span>Entrées<small>${ent.length ? esc(entSub(ent)) : 'aucune'}</small></span><b class="num">${money(T.ent, true)}</b><span class="go">›</span></button></div>`;
}
// Sous-titre de la ligne Entrées : qui a versé, et ce qui est encore attendu ce mois-là.
function entSub(ent) {
  const ok = ent.filter(x => ['paye', 'preleve', 'sanssuivi', 'debite'].includes(x.st)), att = ent.filter(x => x.st === 'avenir' || x.st === 'retard');
  const noms = [...new Set(ok.map(x => x.r ? x.r.libelle : x.e.tiers))].slice(0, 3).join(', ');
  return [noms, att.length ? money(att.reduce((a, x) => a + x.m, 0)) + ' encore attendus' : ''].filter(Boolean).join(' · ');
}
const stackbar = T => { const tot = T.sorties || 1; return `<div class="stackbar" aria-hidden="true"><i style="width:${T.rec / tot * 100}%;background:var(--accent)"></i><i style="width:${T.eff / tot * 100}%;background:var(--info)"></i><i style="width:${T.dep / tot * 100}%;background:var(--warn)"></i></div>`; };
const soldeMois = T => `<div class="mfin ${T.ent - T.sorties < 0 ? 'neg' : ''}">Solde du mois (entrées − sorties) : <b class="num">${money(T.ent - T.sorties, true)}</b></div>`;
// Dépenses par catégorie, avec budgets et poste en forte hausse (repris de l'ancien onglet Dépenses).
function catsHtml(Bl, P) {
  const cs = Object.entries(Bl.byCat).sort((a, b) => b[1] - a[1]), max = cs.length ? cs[0][1] : 1, cur = Bl.mo === 0;
  let ins = null;
  if (P) cs.forEach(([c, v]) => { const pv = P.byCat[c] || 0; if (pv >= 100) { const pc = Math.round((v - pv) / pv * 100); if (pc >= 30 && (!ins || pc > ins.pc)) ins = { c, pc, v, pv }; } });
  const prevName = P ? P.s.toLocaleDateString('fr-FR', { month: 'long' }) : '';
  const budgets = cur ? S.cats.filter(c => c.budget && !Bl.byCat[c.id]) : [];
  if (!cs.length && !budgets.length) return '';
  return `${ins ? `<div class="insight"><div><b>${esc(cat(ins.c).nom)} : +${ins.pc} %</b> par rapport à ${prevName} (${money(ins.v)} contre ${money(ins.pv)}). C’est le poste qui a le plus augmenté.</div></div>` : ''}
  <section class="card">
    <div class="sechead"><h2 class="h2">Dépenses par catégorie</h2><span class="note">${cur ? 'budgets du mois' : ''}</span></div>
    <div class="bars">${cs.map(([c, v]) => { const b = cat(c).budget; return b
      ? `<div class="bar"><span class="n">${esc(cat(c).nom)}</span><span class="a num ${v > b ? 'over' : ''}">${money(v)}<small>/ ${money(b)}</small></span><span class="t"><i style="width:${Math.min(100, v / b * 100)}%;background:${v > b ? 'var(--danger)' : esc(cat(c).c)}"></i></span></div>`
      : `<div class="bar"><span class="n">${esc(cat(c).nom)}</span><span class="a num">${money(v)}<small>${Math.round(v / (Bl.t.dep || 1) * 100)} %</small></span><span class="t"><i style="width:${v / max * 100}%;background:${esc(cat(c).c)}"></i></span></div>`; }).join('')}
      ${budgets.map(c => `<div class="bar"><span class="n">${esc(c.nom)}</span><span class="a num">0 DH<small>/ ${money(c.budget)}</small></span><span class="t"><i style="width:0"></i></span></div>`).join('')}</div>
    ${cur ? '<p class="note" style="margin:10px 0 0">Fixez un budget mensuel par catégorie dans Gérer → Catégories.</p>' : ''}
  </section>`;
}
function vMois() {
  const min = firstMonth(full()), mo = Math.max(min, Math.min(11, S.ui.mois));
  const seg = `<div class="seg" role="group" aria-label="Affichage"><button data-act="moisview:un" aria-pressed="${S.ui.moisView !== 'tous'}">Un mois</button><button data-act="moisview:tous" aria-pressed="${S.ui.moisView === 'tous'}">Tous les mois</button></div>`;
  if (S.ui.moisView === 'tous') return seg + tousLesMois(min);
  const s = new Date(TODAY.getFullYear(), TODAY.getMonth() + mo, 1);
  const nav = `<div class="monthnav"><button data-act="mois:-1" aria-label="Mois précédent" ${mo <= min ? 'disabled' : ''}>‹</button><b>${monthName(s)}</b><button data-act="mois:1" aria-label="Mois suivant" ${mo >= 11 ? 'disabled' : ''}>›</button></div>`;
  return seg + nav + (mo < 0 ? moisPasse(mo, min) : mo === 0 ? moisEnCours() : moisFutur(mo));
}
function moisPasse(mo, min) {
  const Bl = bilan(mo), P = mo > min ? bilan(mo - 1) : null, T = Bl.t;
  const dv = P && P.t.sorties ? Math.round((T.sorties - P.t.sorties) / P.t.sorties * 100) : null;
  const prevName = P ? P.s.toLocaleDateString('fr-FR', { month: 'long' }) : '';
  const nonC = Bl.recOut.filter(x => x.st === 'retard').length + Bl.effOut.filter(x => x.st === 'retard').length;
  return `<section class="card">
    <div class="label">Bilan réel · sorties</div>
    <div style="display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;margin-top:4px"><span class="kpi num">${money(T.sorties)}</span>${dv === null ? '' : `<span class="delta ${dv > 0 ? 'up' : 'down'} num">${dv > 0 ? '+' : ''}${dv} % vs ${prevName}</span>`}</div>
    ${stackbar(T)}${tlines(Bl, mo)}${soldeMois(T)}
    ${nonC ? `<p class="note" style="margin:8px 0 0">${plur(nonC, 'échéance')} de ce mois ${nonC > 1 ? 'sont' : 'est'} encore en retard : ${nonC > 1 ? 'elles ne sont pas comptées' : 'elle n’est pas comptée'} tant qu’${nonC > 1 ? 'elles ne sont pas payées' : 'elle n’est pas payée'}.</p>` : ''}
  </section>
  ${catsHtml(Bl, P)}`;
}
function moisEnCours() {
  const Bl = bilan(0), T = Bl.t, e = new Date(TODAY.getFullYear(), TODAY.getMonth() + 1, 0);
  const L = upcoming(S, e);
  return `<section class="card">
    <div class="label">En cours · au ${esc(fDate(TODAY))}</div>
    <div class="totals"><div class="out"><span>Déjà sorti</span><b class="num">${money(T.sorties)}</b></div><div><span>Reste prévu</span><b class="num">${money(T.reste)}</b></div></div>
    ${tlines(Bl, 0)}
  </section>
  ${L.length ? `<section class="card"><div class="sechead"><h2 class="h2">Encore à venir ce mois-ci</h2><span class="note num">${money(L.reduce((t, x) => t + x.amt, 0), true)}</span></div><div class="list">${L.map(rowHtml).join('')}</div></section>` : ''}
  ${favHtml(true)}
  <button class="btn primary" data-act="form:depense">Ajouter une dépense</button>
  ${catsHtml(Bl, bilan(-1))}`;
}
// Mois à venir : ce qui est déjà engagé (chèques, LCN, récurrents) et le solde bancaire prévu.
function moisFutur(mo) {
  const p = monthPlan(S, mo), pts = series(S, diff(p.e, TODAY));
  const i0 = Math.max(0, diff(p.s, TODAY)), seg = pts.slice(i0, diff(p.e, TODAY) + 1), fin = pts[pts.length - 1].bal, min = seg.reduce((a, x) => x.bal < a.bal ? x : a, seg[0]);
  const recRow = x => rowHtml({ kind: 'rec', id: x.k, date: x.d, orig: x.d, late: x.late, amt: x.r.sens === 'sortie' ? -x.montant : x.montant, label: x.r.libelle, r: x.r, passe: x.passe });
  const sec = (title, total, items) => items.length ? `<div class="label" style="margin-top:14px">${title} · <span class="num">${money(total)}</span></div><div class="list">${items.join('')}</div>` : '';
  const last = new Date(p.s.getFullYear(), p.s.getMonth() + 1, 0).getDate();
  const def = new Date(p.s.getFullYear(), p.s.getMonth(), Math.min(TODAY.getDate(), last));
  return `<section class="card">
    <div class="label">Prévu · déjà engagé</div>
    <div style="display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;margin-top:4px"><span class="kpi num">${money(p.totalSorties)}</span><span class="note">de sorties${p.totalEntrees ? ' · ' + money(p.totalEntrees) + ' d’entrées prévues' : ''}</span></div>
    <div class="mbar" aria-hidden="true" style="margin-top:10px"><i style="width:${p.totalEmis / (p.totalSorties || 1) * 100}%;background:var(--info)"></i><i style="width:${p.totalRecSorties / (p.totalSorties || 1) * 100}%;background:var(--accent)"></i></div>
    ${p.emis.length ? '' : '<p class="note" style="margin:8px 0 0">Aucun chèque ni LCN à payer ce mois-là.</p>'}
    ${sec('Chèques et LCN à payer', p.totalEmis, p.emis.map(x => rowHtml(effetItem(x))))}
    ${sec('Charges récurrentes', p.totalRecSorties, p.recSorties.map(recRow))}
    ${sec('Chèques et LCN à encaisser', p.totalRecus, p.recus.map(x => rowHtml(effetItem(x))))}
    ${sec('Revenus récurrents', p.totalRecEntrees, p.recEntrees.map(recRow))}
    <div class="mfin ${min.bal < 0 ? 'neg' : ''}" style="margin-top:12px">Banque fin ${esc(p.s.toLocaleDateString('fr-FR', { month: 'long' }))} (prévu) : <b class="num">${money(fin)}</b>${min.bal < 0 ? ` · passe sous zéro le ${fShort(min.d)} (${money(min.bal)})` : ''}</div>
  </section>
  <button class="btn primary" data-act="new-effet:${key(def)}">Ajouter un chèque ou une LCN ce mois-là</button>`;
}
// Toutes les cartes : ce mois-ci, les mois passés (du plus récent au plus ancien), puis les 11 mois à venir.
function tousLesMois(min) {
  const card = (mo, inner, tag, cls = '') => { const s = new Date(TODAY.getFullYear(), TODAY.getMonth() + mo, 1);
    return `<button class="mcard ${cls}" data-act="mois-go:${mo}">${inner(s, tag)}</button>`; };
  const passeCard = mo => { const Bl = bilan(mo), T = Bl.t;
    return card(mo, s => `<div class="mtop"><b>${monthName(s)}</b><span class="tag">Réel</span><span class="num mtot">${money(T.sorties)}</span></div>
      <div class="mbar" aria-hidden="true"><i style="width:${T.rec / (T.sorties || 1) * 100}%;background:var(--accent)"></i><i style="width:${T.eff / (T.sorties || 1) * 100}%;background:var(--info)"></i><i style="width:${T.dep / (T.sorties || 1) * 100}%;background:var(--warn)"></i></div>
      <div class="mlines"><span><i style="background:var(--accent)"></i>Récurrents <b class="num">${money(T.rec)}</b></span><span><i style="background:var(--info)"></i>Chèques et LCN <b class="num">${money(T.eff)}</b>${Bl.effOut.length ? ' (' + Bl.effOut.filter(x => x.st === 'debite').length + ')' : ''}</span><span><i style="background:var(--warn)"></i>Dépenses <b class="num">${money(T.dep)}</b> (${Bl.deps.length})</span></div>
      <div class="mfin ${T.ent - T.sorties < 0 ? 'neg' : ''}">Entrées ${money(T.ent)} · solde du mois <b class="num">${money(T.ent - T.sorties, true)}</b></div>`); };
  const C = bilan(0).t;
  const cur = card(0, s => `<div class="mtop"><b>${monthName(s)}</b><span class="tag ok">En cours</span><span class="num mtot">${money(C.sorties + C.reste)}</span></div>
    <div class="mlines"><span>Déjà sorti <b class="num">${money(C.sorties)}</b> · reste prévu <b class="num">${money(C.reste)}</b></span></div>`);
  const passes = []; for (let mo = -1; mo >= min; mo--) passes.push(passeCard(mo));
  const plans = []; for (let mo = 1; mo <= 11; mo++) plans.push(monthPlan(S, mo));
  const pts = series(S, diff(plans[plans.length - 1].e, TODAY));
  const futurs = plans.map(p => { const i0 = diff(p.s, TODAY), i1 = diff(p.e, TODAY), seg = pts.slice(i0, i1 + 1), min2 = seg.reduce((a, x) => x.bal < a.bal ? x : a, seg[0]), fin = pts[i1].bal;
    return card(p.mo, s => `<div class="mtop"><b>${monthName(s)}</b><span class="tag">Prévu</span><span class="num mtot">${money(p.totalSorties)}</span></div>
      <div class="mlines"><span><i style="background:var(--info)"></i>Chèques et LCN : ${p.emis.length ? `<b class="num">${money(p.totalEmis)}</b> (${p.emis.length})` : 'aucun'}</span><span><i style="background:var(--accent)"></i>Charges récurrentes : <b class="num">${money(p.totalRecSorties)}</b></span></div>
      <div class="mfin ${min2.bal < 0 ? 'neg' : ''}">Banque fin de mois : <b class="num">${money(fin)}</b>${min2.bal < 0 ? ` · passe sous zéro le ${fShort(min2.d)}` : ''}</div>`, '', min2.bal < 0 ? 'neg' : ''); });
  return `<div class="label">Ce mois-ci</div><div class="months">${cur}</div>
    ${passes.length ? `<div class="label">Mois passés · bilan réel</div><div class="months">${passes.join('')}</div>` : ''}
    <div class="label">Mois à venir · déjà engagé</div><div class="months">${futurs.join('')}</div>`;
}
// Détail d'un total du mois : chaque échéance, chèque, dépense ou entrée, avec le moyen de paiement.
function sheetMoisDetail(mo, type) {
  const Bl = bilan(mo), s = Bl.s;
  const dateB = d => `<span class="dblock"><b>${d.getDate()}</b><small>${fMonthShort(d)}</small></span>`;
  const recLi = x => { const [c, l] = ST_REC[x.st]; return `<button class="item" data-act="rec:${esc(x.k)}">${dateB(x.d)}<span class="imain"><span class="ilabel">${esc(x.r.libelle)}</span><span class="isub"><span class="tag ${c}">${l}</span><span>${esc(VIA(x.via))}</span></span></span><span class="iamt num ${occPaye(x) ? '' : 'muted'}">${money(sensAmt(x.r.sens, x.m), true)}</span></button>`; };
  const effLi = x => { const [c, l] = ST_EFF[x.st]; return `<button class="item" data-act="effet:${esc(x.e.id)}">${dateB(x.d)}<span class="imain"><span class="ilabel">${esc(x.e.tiers)}</span><span class="isub"><span class="tag ${x.e.type === 'lcn' ? 'lcn' : 'chq'}">${typeL(x.e)}</span><span class="tag ${c}">${x.st === 'debite' && x.e.sens === 'recu' ? 'Encaissé' : l}</span><span>${x.e.numero ? 'n° ' + esc(x.e.numero) + ' · ' : ''}${esc(VIA(x.via))}</span></span></span><span class="iamt num ${x.st === 'debite' ? '' : 'muted'}">${money(sensAmt(x.e.sens, x.m), true)}</span></button>`; };
  const depLi = x => `<button class="item" data-act="dep:${esc(x.id)}"><span class="catsq" style="background:${esc(cat(x.cat).c)}">${esc(cat(x.cat).nom.charAt(0))}</span><span class="imain"><span class="ilabel">${esc(depLabel(x))}</span><span class="isub"><span>${esc(fDate(x.date))}</span>${x.espece ? '<span class="tag">Espèces</span>' : `<span>${esc(bankName(x))}</span>`}${getDette(x.detteId) ? '<span class="tag">Dette</span>' : ''}</span></span><span class="iamt num">${money(-x.montant, true)}</span></button>`;
  let titre, items, counted, all;
  if (type === 'rec') { titre = 'Récurrents'; all = Bl.recOut; counted = all.filter(occPaye); items = all.map(recLi); }
  else if (type === 'eff') { titre = 'Chèques et LCN'; all = Bl.effOut; counted = all.filter(x => x.st === 'debite'); items = all.map(effLi); }
  else if (type === 'dep') { titre = 'Dépenses'; all = Bl.deps.map(x => ({ ...x, m: x.montant, via: x.espece ? 'esp' : bankId(S, x) })); counted = all; items = Bl.deps.map(depLi); }
  else { titre = 'Entrées'; all = Bl.recIn.concat(Bl.effIn).sort((a, b) => a.d - b.d); counted = all.filter(x => x.e ? x.st === 'debite' : occPaye(x)); items = all.map(x => x.e ? effLi(x) : recLi(x)); }
  const tot = counted.reduce((t, x) => t + x.m, 0), parVia = {};
  counted.forEach(x => { parVia[x.via] = (parVia[x.via] || 0) + x.m; });
  const vias = Object.keys(parVia).sort((a, b) => (a === 'esp') - (b === 'esp'));
  const nonC = all.length - counted.length;
  openSheet(titre + ' · ' + monthName(s), `
    <dl class="kv"><dt><b>Total ${type === 'ent' ? 'reçu' : 'payé'}</b></dt><dd class="num"><b>${money(tot)}</b></dd>
      ${vias.length > 1 || (vias[0] === 'esp') ? vias.map(v => `<dt>${v === 'esp' ? 'En espèces' : 'Par ' + esc(VIA(v))}</dt><dd class="num">${money(parVia[v])}</dd>`).join('') : vias.length ? `<dt>Compte</dt><dd>${esc(VIA(vias[0]))}</dd>` : ''}</dl>
    ${nonC ? `<p class="note" style="margin:8px 0 0">Les lignes en gris (${type === 'eff' || type === 'ent' ? 'en retard, à venir ou rejetées' : 'en retard, à venir ou ignorées'}) ne sont pas comptées dans le total.</p>` : ''}
    <div class="list" style="margin-top:8px">${items.join('') || '<div class="empty">Rien ce mois-ci.</div>'}</div>`);
}

/* ---------- Gérer (anciens Réglages) ---------- */
function vReglages() {
  return `
  <section class="card"><div class="label" style="margin-bottom:4px">Comptes</div><div class="rows">
    ${B().map(b => `<button class="row" data-act="bank:${esc(b.id)}"><div><b>${esc(b.nom)}</b><span>${b.rib ? 'RIB ' + esc(ribShort(b.rib)) + ' · ' : ''}Solde mis à jour ${fRel(bankRec(b))}</span></div><span class="val num">${money(b.solde)}</span><span class="go">›</span></button>`).join('')}
    <button class="row" data-act="recaler"><div><b>Espèces</b><span>Mis à jour ${fRel(S.compte.recalageEsp || S.compte.recalage)}. Comptez votre liquide de temps en temps.</span></div><span class="val num">${money(esp())}</span><span class="go">›</span></button>
    <button class="row" data-act="recaler"><div><b>Mettre à jour les soldes</b><span>Recopiez le solde de votre appli bancaire</span></div><span class="go">›</span></button>
    <button class="row" data-act="mouvement"><div><b>Dépôt / retrait</b><span>Déposer des espèces à la banque ou retirer au guichet</span></div><span class="go">›</span></button>
    <button class="row" data-act="bank:new"><div><b>Ajouter une banque</b><span>Intitulé du compte, RIB et solde</span></div><span class="go">›</span></button>
  </div></section>
  <section class="card"><div class="sechead"><h2 class="h2">Catégories et budgets</h2><button class="more" data-act="cat:new">Ajouter</button></div>
    <div class="catgrid">${S.cats.map(c => `<button class="catchip" data-act="cat:${esc(c.id)}"><i style="background:${esc(c.c)}"></i>${esc(c.nom)}${c.budget ? ` <small class="num">${money(c.budget)}</small>` : ''}</button>`).join('')}</div>
  </section>
  <section class="card"><div class="label" style="margin-bottom:4px">Export</div><div class="rows">
    <button class="row" data-act="xlsx"><div><b>Exporter en Excel</b><span>Échéances, prévisions, récurrents, dépenses, dettes et synthèse mensuelle</span></div><span class="go">›</span></button>
    <button class="row" data-act="cal-all"><div><b>Ajouter les échéances ${ANDROID ? 'à l’agenda' : 'au Calendrier'}</b><span>${ANDROID ? 'Chèques et LCN à venir, dans Google Agenda' : 'Chèques et LCN à venir, avec un rappel la veille'}</span></div><span class="go">›</span></button>
  </div></section>
  <section class="card"><div class="label" style="margin-bottom:4px">Sécurité et sauvegarde</div><div class="rows">
    <button class="row" data-act="backup"><div><b>Sauvegarde ${cloud.account() ? esc(cloud.name()) : 'automatique'}</b><span class="${cloudOk() && !BS.conflict && !BS.lastError ? '' : 'warnt'}">${esc(backupLine())}</span></div><span class="go">›</span></button>
    <button class="row" data-act="lock"><div><b>Verrouillage</b><span>${lock.enabled() ? (lock.hasBiometric() ? 'Actif · ' + BIO.etCode : 'Actif · code') : 'Désactivé · protéger l’appli par ' + BIO.nom}</span></div><span class="go">›</span></button>
    <button class="row" data-act="ocr"><div><b>Lecture des photos (chèques, tickets)</b><span>${ocr.hasKey() ? (ocr.autoRead() ? 'Active : lecture dès la photo' : 'Active : au choix, photo par photo') : 'Désactivée · ajouter une clé API'}</span></div><span class="go">›</span></button>
  </div></section>
  <p class="note">Vos récurrents sont dans Échéances → Récurrents. Trésorerie Perso · version ${esc(VERSION)}. Les données sont enregistrées sur ce téléphone.</p>`;
}

/* ---------- Dettes ---------- */
const getDette = id => (id ? S.dettes.find(d => d.id === id) : null) || null;
const detteOuverte = id => { const d = getDette(id); return !!d && !detteInfo(S, d).solde; };
// Libellé d'une dépense : sa note, sinon « Remboursement · créancier » si elle paie une dette, sinon la catégorie.
const depLabel = x => { const d = getDette(x.detteId); return x.note || (d ? 'Remboursement · ' + d.creancier : cat(x.cat).nom); };
const PAL = ['#2F855A', '#2B6CB0', '#6B46C1', '#C05621', '#C53030', '#B7791F', '#C2407E', '#00838F', '#3949AB', '#546E7A'];
const tint = s => { let h = 0; for (const ch of norm(s)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return PAL[h % PAL.length]; };
const pct = (v, t) => t > 0 ? Math.max(0, Math.min(100, v / t * 100)) : 0;
// Barre : payé (vert) puis chèques/LCN à venir (bleu), sur le montant initial.
const detteBar = (d, I) => { const p1 = pct(I.paye, d.montant), p2 = Math.min(100 - p1, pct(I.avenir, d.montant));
  return `<span class="mbar" aria-hidden="true"><i style="width:${p1}%;background:var(--ok)"></i><i style="width:${p2}%;background:var(--info)"></i></span>`; };
const resteTxt = I => I.reste < 0 ? 'Payé en trop : ' + money(-I.reste) : money(I.reste);
function detteItem({ d, I }) {
  const tag = I.solde ? '<span class="tag ok">Soldée</span>' : I.couverte ? '<span class="tag ok">Couverte</span>' : '';
  return `<button class="item" data-act="dette:${esc(d.id)}">
    <span class="catsq" style="background:${tint(d.creancier)}">${esc(d.creancier.trim().charAt(0).toUpperCase())}</span>
    <span class="imain"><span class="ilabel">${esc(d.creancier)}</span>${d.note ? `<span class="inote">${esc(d.note)}</span>` : ''}
      <span class="isub">${tag}<span>${I.n ? I.n + ' paiement' + (I.n > 1 ? 's' : '') : 'Aucun paiement'}</span>${I.avenir && !I.solde ? `<span>${money(I.avenir)} à débiter</span>` : ''}</span>
      ${I.solde ? '' : detteBar(d, I)}</span>
    <span class="iamt num">${money(I.solde ? d.montant : Math.max(0, I.reste))}<small>${I.solde ? 'remboursé' : 'reste sur ' + money(d.montant)}</small></span>
  </button>`;
}
function vDettes() {
  const L = S.dettes.map(d => ({ d, I: detteInfo(S, d) }));
  const open = L.filter(x => !x.I.solde).sort((a, b) => (b.I.reste - a.I.reste) || (b.d.date - a.d.date));
  const done = L.filter(x => x.I.solde).sort((a, b) => b.d.date - a.d.date);
  if (!L.length) return `<section class="card welcome">
    <h2 class="h2">Suivez vos dettes</h2>
    <p>Notez ce que vous devez à une personne ou à un organisme : le montant de départ, envers qui, et un commentaire.</p>
    <p>Ensuite, à chaque chèque, LCN ou dépense qui rembourse cette dette, choisissez-la dans la liste « Lier à une dette ». Le reste à payer se calcule tout seul.</p>
    <button class="btn primary" data-act="form:dette">Ajouter une dette</button>
  </section>`;
  const sum = f => open.reduce((t, x) => t + f(x), 0);
  const tot = sum(x => x.d.montant), paye = sum(x => x.I.paye), av = sum(x => x.I.avenir), reste = sum(x => Math.max(0, x.I.reste));
  return `
  <section class="card">
    <div class="label">Reste à payer</div>
    <div style="display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;margin-top:4px"><span class="kpi num">${money(reste)}</span>
    <span class="note">${open.length ? `sur ${money(tot)} · ${open.length} dette${open.length > 1 ? 's' : ''} en cours` : 'Aucune dette en cours'}</span></div>
    ${open.length ? `<div class="stackbar" aria-hidden="true"><i style="width:${pct(paye, tot)}%;background:var(--ok)"></i><i style="width:${Math.min(100 - pct(paye, tot), pct(av, tot))}%;background:var(--info)"></i></div>
    <div class="legend"><span><i style="background:var(--ok)"></i>Déjà payé ${money(paye)}</span>${av ? `<span><i style="background:var(--info)"></i>Chèques et LCN à venir ${money(av)}</span>` : ''}<span><i style="background:var(--surface-2);box-shadow:inset 0 0 0 1px var(--line)"></i>Reste ${money(reste)}</span></div>` : ''}
  </section>
  <button class="btn primary" data-act="form:dette">Ajouter une dette</button>
  ${open.length ? `<section class="card"><div class="sechead"><h2 class="h2">En cours</h2><span class="note">${open.length}</span></div><div class="list">${open.map(detteItem).join('')}</div></section>` : ''}
  ${done.length ? `<section class="card"><details${open.length ? '' : ' open'}><summary class="label" style="cursor:pointer">Dettes soldées (${done.length})</summary><div class="list" style="margin-top:6px">${done.map(detteItem).join('')}</div></details></section>` : ''}
  <p class="note" style="margin:0">Les chèques et LCN comptent dès qu’ils sont émis : « à venir » tant qu’ils ne sont pas débités. Un chèque rejeté ne compte plus. Les échéances d’un récurrent comptent une fois payées.</p>`;
}
// Dépense dans la fiche d'une dette (le créancier est déjà le titre de la fiche).
// Échéance réglée d'un récurrent, dans la fiche d'une dette.
const occRow = x => `<button class="item" data-act="rec:${esc(x.o.id)}">
  <span class="dblock"><b>${x.d.getDate()}</b><small>${fMonthShort(x.d)}</small></span>
  <span class="imain"><span class="ilabel">${esc(x.r ? x.r.libelle : 'Récurrent supprimé')}</span><span class="isub"><span class="tag rec">Récurrent</span><span class="tag ok">${x.o.auto ? 'Prélevé' : 'Payé'}</span>${x.o.espece ? '<span class="tag">Espèces</span>' : ''}</span></span>
  <span class="iamt num">${money(-x.montant, true)}</span></button>`;
// Récurrent lié à une dette : sa prochaine échéance, pas encore déduite.
function recPrevuRow(r, I) {
  const nx = nextOcc(S, r), late = lateRecs({ ...S, recs: [r] });
  const n = r.montant > 0 && I.reste > 0 ? Math.ceil(I.reste / r.montant - 1e-9) : 0;
  const d = late.length ? late[0].d : nx;
  return `<button class="item" data-act="rec:${esc(d ? occKey(r, d) : r.id)}">
    <span class="dblock ${late.length ? 'late' : ''}">${d ? `<b>${d.getDate()}</b><small>${fMonthShort(d)}</small>` : '<b>–</b>'}</span>
    <span class="imain"><span class="ilabel">${esc(r.libelle)}</span><span class="isub">${late.length ? `<span class="tag late">${late.length} en retard</span>` : '<span class="tag">Prévu</span>'}<span>${esc(freqL(r))}${r.espece ? ' · espèces' : ''}${n ? ' · encore ≈ ' + n + ' échéance' + (n > 1 ? 's' : '') : ''}</span></span></span>
    <span class="iamt num">${money(-r.montant, true)}</span></button>`;
}
const depRow = x => `<button class="item" data-act="dep:${esc(x.id)}">
  <span class="dblock"><b>${x.date.getDate()}</b><small>${fMonthShort(x.date)}</small></span>
  <span class="imain"><span class="ilabel">${esc(x.note || (x.espece ? 'Paiement en espèces' : 'Paiement par la banque'))}</span><span class="isub"><span class="tag">Dépense</span><span>${esc(cat(x.cat).nom)}</span>${x.espece && x.note ? '<span class="tag">Espèces</span>' : ''}</span></span>
  <span class="iamt num">${money(-x.montant, true)}</span></button>`;
function sheetDette(id) {
  const d = getDette(id); if (!d) return;
  const I = detteInfo(S, d);
  const P = I.effets.map(e => ({ t: e.date, html: rowHtml({ ...effetItem(e), inDette: true }) })).concat(I.deps.map(x => ({ t: x.date, html: depRow(x) })), I.occs.map(x => ({ t: x.d, html: occRow(x) }))).sort((a, b) => a.t - b.t);
  const R = I.recs.filter(r => r.actif || lateRecs({ ...S, recs: [r] }).length);
  const st = I.solde ? 'Soldée' : I.couverte ? 'Couverte : chèques et LCN en attente de débit' : 'En cours';
  openSheet(d.creancier, `
    <dl class="kv">
      <dt>Montant initial</dt><dd class="num">${money(d.montant)}</dd>
      ${d.date ? `<dt>Date</dt><dd>${esc(fLong(d.date))}</dd>` : ''}
      <dt>Déjà payé</dt><dd class="num">${money(I.paye)}</dd>
      ${I.avenir ? `<dt>Chèques et LCN à venir</dt><dd class="num">${money(I.avenir)}</dd>` : ''}
      <dt><b>Reste à payer</b></dt><dd class="num"><b>${esc(resteTxt(I))}</b></dd>
      <dt>Statut</dt><dd>${esc(st)}</dd>
    </dl>
    ${detteBar(d, I)}
    ${d.note ? `<div class="dnote">${esc(d.note)}</div>` : ''}
    <div class="label" style="margin-top:16px">Paiements${P.length ? ' · ' + P.length : ''}</div>
    <div class="list">${P.length ? P.map(p => p.html).join('') : '<div class="empty">Aucun paiement lié pour l’instant.</div>'}</div>
    ${R.length ? `<div class="label" style="margin-top:14px">Remboursement récurrent · déduit à chaque échéance payée</div><div class="list">${R.map(r => recPrevuRow(r, I)).join('')}</div>` : ''}
    ${I.solde ? '' : `<div class="label" style="margin-top:14px">Ajouter un paiement</div>
    <div class="paybtns"><button class="btn" data-act="dpay:effet:${esc(d.id)}">Chèque ou LCN</button><button class="btn" data-act="dpay:echeancier:${esc(d.id)}">En plusieurs fois</button><button class="btn" data-act="dpay:depense:${esc(d.id)}">Dépense</button><button class="btn" data-act="dpay:recurrent:${esc(d.id)}">Chaque mois (récurrent)</button></div>`}
    <div class="stack" style="gap:10px;margin-top:16px">
      <button class="btn" data-act="form:dette:${esc(d.id)}">Modifier</button>
      <button class="btn danger" data-act="ask-del-dette:${esc(d.id)}">Supprimer la dette</button>
      <div id="confirm"></div>
    </div>`);
}
function formDette(id) {
  const d = getDette(id);
  const noms = [...new Set(S.dettes.map(x => x.creancier.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr'));
  openSheet(d ? 'Modifier la dette' : 'Nouvelle dette', `<form data-form="dette" data-id="${d ? esc(d.id) : ''}">
    <label class="field"><span>Envers qui</span><input id="dt-nom" name="creancier" list="dt-noms" placeholder="Personne ou organisme" value="${d ? esc(d.creancier) : ''}" autocomplete="off" required></label>
    <datalist id="dt-noms">${noms.map(n => `<option value="${esc(n)}"></option>`).join('')}</datalist>
    <div class="two"><label class="field amount"><span>Montant initial (DH)</span><input id="dt-montant" name="montant" type="text" inputmode="decimal" placeholder="0" value="${d ? d.montant : ''}" required></label>
    <label class="field"><span>Date</span><input id="dt-date" name="date" type="date" value="${key(d && d.date ? d.date : TODAY)}"></label></div>
    <label class="field"><span>Commentaire</span><textarea id="dt-note" name="note" placeholder="Facultatif : objet, conditions, échéance convenue…">${d ? esc(d.note || '') : ''}</textarea></label>
    <button class="btn primary" type="submit">Enregistrer</button>
  </form>`);
}
// Liste déroulante « Lier à une dette » des formulaires de paiement. exclude : paiement en cours de modification.
function detteField(sel, exclude, hidden) {
  const L = S.dettes.filter(d => d.id === sel || !detteInfo(S, d).solde).sort((a, b) => a.creancier.localeCompare(b.creancier, 'fr'));
  if (!L.length) return '';
  const court = s => s.length > 28 ? s.slice(0, 28).replace(/[\s,;.:·-]+\S*$/, '') + '…' : s; // coupe sur un mot entier
  const opt = d => { const I = detteInfo(S, d, exclude), n = d.note ? ' · ' + court(d.note) : '';
    return `<option value="${esc(d.id)}" ${d.id === sel ? 'selected' : ''}>${esc(d.creancier + n + ' — reste ' + money(Math.max(0, I.reste)))}</option>`; };
  return `<div id="dette-wrap" class="stack" style="gap:6px" ${hidden ? 'hidden' : ''}>
    <label class="field"><span>Lier à une dette</span><select id="f-dette" name="dette" data-exclude="${esc(exclude || '')}"><option value="">Aucune</option>${L.map(opt).join('')}</select></label>
    <p class="note" id="dette-hint" style="margin:0"></p></div>`;
}
const detteChoisie = fd => getDette(fd.get('dette')) ? fd.get('dette') : null;
function detteHint() {
  const s = $('#f-dette'), h = $('#dette-hint'); if (!s || !h) return;
  const d = getDette(s.value); if (!d) { h.textContent = ''; return; }
  const f = s.closest('form'), I = detteInfo(S, d, s.dataset.exclude || null), reste = Math.max(0, I.reste);
  const m = f.dataset.form === 'echeancier' ? echeancierItems(new FormData(f)).reduce((t, x) => t + x.montant, 0) : Math.abs(toNumber((f.querySelector('[name=montant]') || {}).value));
  let t = 'Reste à payer sur cette dette : ' + money(reste) + '.';
  if (f.dataset.form === 'recurrent') {
    // Récurrent : nombre d'échéances pour solder, et date de la dernière à proposer comme fin.
    h.textContent = t; if (!(m > 0 && reste > 0)) return;
    const n = Math.ceil(reste / m - 1e-9), g = x => f.querySelector(`[name=${x}]`), date = g('date').value;
    const lastM = r2(reste - (n - 1) * m);
    t += ` Il faut ${n} échéance${n > 1 ? 's' : ''} de ${money(m)}` + (lastM < m ? ` (la dernière de ${money(lastM)})` : '') + '.';
    if (!date) { h.textContent = t; return; }
    const start = parseKey(date), last = occurrences({ freq: g('freq').value, start, jour: start.getDate() }, start, addDays(start, 400 * 31))[n - 1];
    h.innerHTML = esc(t) + (last && g('fin').value !== key(last) ? ` <button type="button" class="lnk" data-act="fin-dette:${key(last)}">Arrêter après la dernière, le ${esc(fLong(last))}${lastM < m ? ', ajustée à ' + esc(money(lastM)) : ''}</button>` : '');
    return;
  }
  if (m > 0) t += m > reste ? ` Ce paiement dépasse le reste de ${money(m - reste)}.` : ` Après ce paiement : ${money(reste - m)}.`;
  h.textContent = t;
}
const r2 = n => Math.round(n * 100) / 100;
// Choix d'une dette : remplit le bénéficiaire s'il est vide. Sens « Je reçois » : pas de dette à lier.
function detteSync(ev) {
  const t = ev.target, f = t.closest && t.closest('form'); if (!f || !$('#f-dette')) return;
  if (t.name === 'sens') { const w = $('#dette-wrap'); if (w) w.hidden = t.value === 'recu' || t.value === 'entree'; }
  if (t.id === 'f-dette') {
    const d = getDette(t.value), ti = f.querySelector('[name=tiers]'), li = f.querySelector('[name=libelle]');
    if (d && ti && !ti.value.trim()) { ti.value = d.creancier; ti.classList.add('filled'); }
    if (d && li && !li.value.trim()) { li.value = 'Remboursement · ' + d.creancier; li.classList.add('filled'); }
  }
  detteHint();
}

/* ---------- Feuilles ---------- */
const root = () => $('#sheetroot');
function openSheet(title, html) {
  root().innerHTML = `<div class="scrim" data-act="close-scrim"><div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="handle"></div><div class="shead"><h3>${esc(title)}</h3><button class="x" data-act="close" aria-label="Fermer">×</button></div><div id="sheetbody">${html}</div></div></div>`;
}
const closeSheet = () => { root().innerHTML = ''; };
function confirmBox(text, act, label) {
  const b = root().querySelector('#confirm') || $('#confirm'); if (!b) return; // la feuille ouverte d'abord (l'accueil a aussi un #confirm)
  b.innerHTML = `<div class="confirmbox"><span>${esc(text)}</span><div class="btnrow"><button class="btn" data-act="confirm-cancel">Annuler</button><button class="btn primary" data-act="${esc(act)}">${esc(label)}</button></div></div>`;
}
function chequeArt(e, url) {
  if (url) return `<div class="cheque"><img src="${url}" alt="Photo du ${typeL(e).toLowerCase()}"></div>`;
  const lcn = e.type === 'lcn';
  return `<div class="cheque" aria-label="Aperçu de l’effet">
    <div class="ct"><span>${lcn ? 'Lettre de change normalisée' : 'Chèque'}</span><span>Échéance ${fShort(e.date)}</span></div>
    <span class="camt num">${nf.format(e.montant)} DH</span>
    <div class="cl"><em>${e.sens === 'recu' ? 'Tireur' : (lcn ? 'Bénéficiaire' : 'À l’ordre de')}</em><b>${esc(e.tiers)}</b></div>
    <div class="cl"><em>Note</em><b>${esc(e.note || '—')}</b></div>
    <div class="cmicr">⑈ ${esc(e.numero || '0000000')} ⑈</div>
  </div>`;
}
async function sheetEffet(id) {
  const e = S.effets.find(x => x.id === id); if (!e) return;
  const url = await photoUrl(e.photoId);
  const open = isOpen(e);
  const st = { avenir: 'À venir', reporte: 'Reporté', debite: e.sens === 'recu' ? 'Encaissé' : 'Débité', rejete: 'Rejeté' }[e.statut];
  openSheet(typeL(e) + (e.sens === 'recu' ? ' reçu' : ' émis'), `
    ${chequeArt(e, url)}
    <dl class="kv">
      <dt>Montant</dt><dd class="num">${money(e.montant)}</dd>
      <dt>Échéance</dt><dd>${fDate(e.date)} (${fRel(e.date)})</dd>
      <dt>Statut</dt><dd>${st}${open && e.date < TODAY ? ' · en retard' : ''}</dd>
      ${e.numero ? `<dt>Numéro</dt><dd class="mono">${esc(e.numero)}</dd>` : ''}
      ${detteDl(e.detteId)}
      ${multi() ? `<dt>Banque</dt><dd>${esc(bankName(e))}</dd>` : ''}
    </dl>
    <div class="stack" style="gap:10px">
    ${open ? `
      <button class="btn primary" data-act="debite:${e.id}">${e.sens === 'recu' ? 'Marquer encaissé' : 'Marquer débité'}</button>
      <div class="btnrow"><button class="btn" data-act="reporter:${e.id}">Reporter</button><button class="btn danger" data-act="rejete:${e.id}">Rejeté</button></div>
      <div id="reportbox"></div>
      <button class="btn" data-act="cal-effet:${e.id}">${CAL}</button>
      <button class="btn" data-act="form:effet:${e.id}">Modifier</button>` : `<button class="btn" data-act="rouvrir:${e.id}">Remettre à venir</button>`}
      <button class="btn danger" data-act="ask-del-effet:${e.id}">Supprimer</button>
      <div id="confirm"></div>
    </div>`);
}
function sheetRec(k) {
  const i = k.indexOf('|'); const rid = i < 0 ? k : k.slice(0, i), dk = i < 0 ? '' : k.slice(i + 1);
  const r = S.recs.find(x => x.id === rid); if (!r) return;
  const d = dk ? parseKey(dk) : null, past = !!d && d < TODAY;
  const o = S.occ[k], fait = !!o && o.statut === 'debite', saute = !!o && o.statut === 'annule', late = !!d && enRetard(S, r, d, o);
  const sortie = r.sens === 'sortie', manuel = r.auto === false || r.espece;
  const m0 = o && o.montant != null ? o.montant : r.montant;
  const statut = fait ? `${sortie ? (o.auto ? 'Prélevé' : 'Payé') : 'Reçu'} ${money(m0)}${o.auto ? ' (automatique)' : ''}${o.espece ? ' en espèces' : multi() ? ' · ' + bankName({ banque: o.banque || r.banque }) : ''}`
    : saute ? (past ? 'Ignorée : n’a pas eu lieu' : 'Sautée : ne sera pas prévue') : late ? `En retard : pas encore ${sortie ? 'payée' : 'reçue'}` : past ? 'Passée' : 'À venir';
  const paiement = (r.espece ? 'En espèces' : multi() ? bankName(r) : 'Compte bancaire') + ' · ' + (manuel ? 'à marquer ' + (sortie ? 'payé' : 'reçu') + ' à chaque échéance' : (sortie ? 'prélevé' : 'crédité') + ' automatiquement');
  const regler = sortie ? (manuel || past ? 'Marquer payé' : 'Marquer prélevé') : 'Marquer reçu';
  // Payé avec : une banque ou les espèces, présélectionné avec l'habitude du récurrent (pas pour un prélèvement automatique à venir).
  const viaDef = r.espece ? 'esp' : bankId(S, r), viaOpts = [...B().map(b => [b.id, b.nom]), ['esp', 'Espèces']];
  const viaHtml = past || manuel ? `<div class="field"><span>${sortie ? 'Payé avec' : 'Reçu sur'}</span>${viaOpts.length <= 3
    ? `<div class="seg" role="radiogroup">${viaOpts.map(([v, l]) => `<label><input type="radio" name="via" value="${esc(v)}" ${v === viaDef ? 'checked' : ''}><span>${esc(l)}</span></label>`).join('')}</div>`
    : `<select name="via">${viaOpts.map(([v, l]) => `<option value="${esc(v)}" ${v === viaDef ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`}</div>
      <label class="checkrow"><input type="checkbox" name="retenir"> Retenir pour les prochaines fois</label>` : '';
  // Échéance à venir d'un prélèvement automatique : l'action courante est d'ajuster le montant ; sinon, de la régler.
  const btns = !past && !manuel ? `<button class="btn primary" type="submit" name="do" value="ajuster">Ajuster le montant</button><button class="btn" type="submit" name="do" value="regler">${regler}</button>`
    : `<button class="btn primary" type="submit" name="do" value="regler">${regler}</button>` + (past ? '' : '<button class="btn" type="submit" name="do" value="ajuster">Ajuster le montant</button>');
  openSheet(r.libelle, `
    <dl class="kv">
      <dt>Montant</dt><dd class="num">${money(r.montant)}${r.estime ? ' (estimé)' : ''}</dd>
      <dt>Fréquence</dt><dd>${esc(freqL(r))}</dd>
      <dt>Catégorie</dt><dd>${esc(cat(r.cat).nom)}</dd>
      ${d ? `<dt>Échéance</dt><dd>${fDate(d)} (${fRel(d)})</dd><dt>Statut</dt><dd class="${late ? 'retard' : ''}">${esc(statut)}</dd>` : ''}
      ${d && !fait && !saute && o && o.montant != null && o.montant !== r.montant ? `<dt>Cette échéance</dt><dd class="num">${money(o.montant)} (ajusté)</dd>` : ''}
      <dt>Sens</dt><dd>${sortie ? 'Sortie' : 'Entrée'}</dd>
      <dt>Paiement</dt><dd>${esc(paiement)}</dd>
      ${finDl(r)}
      ${detteDl(r.detteId)}
    </dl>
    <div class="stack" style="gap:10px">
    ${d && !fait && !saute ? `<form data-form="regler" data-k="${esc(k)}"><label class="field amount"><span>${past ? 'Montant ' + (sortie ? 'payé' : 'reçu') : 'Montant de cette échéance'}</span><input id="o-montant" name="montant" type="text" inputmode="decimal" value="${m0}" required></label>
      ${viaHtml}
      <div class="${!past ? 'btnrow' : 'stack'}">${btns}</div></form>
      <button class="btn" data-act="ignorer:${esc(k)}">${past ? 'Ignorer : elle n’a pas eu lieu' : 'Sauter cette échéance'}</button>` : ''}
    ${fait && r.estime && o.auto && !o.confirme ? `<form data-form="confirm" data-k="${esc(k)}"><label class="field amount"><span>Montant réel ${sortie ? 'prélevé' : 'reçu'}</span><input id="f-reel" name="reel" type="text" inputmode="decimal" value="${m0}" required></label><button class="btn primary" type="submit">Confirmer le montant</button></form>` : ''}
    ${fait ? `<button class="btn" data-act="ask-annuler-regl:${esc(k)}">Annuler ce règlement</button>` : ''}
    ${saute ? `<button class="btn" data-act="retablir:${esc(k)}">Rétablir cette échéance</button>` : ''}
    <button class="btn" data-act="form:recurrent:${esc(r.id)}">Modifier le récurrent</button>
    ${r.actif ? `<button class="btn" data-act="cal-rec:${esc(r.id)}">${CAL} (chaque échéance)</button>
    <button class="btn danger" data-act="ask-stop-rec:${esc(r.id)}">Arrêter ce récurrent</button>` : ''}
    <div id="confirm"></div>
    </div>
    ${recHisto(r, k)}`);
}
// Échéance passée d'un récurrent : son statut et son montant.
function histoInfo(r, d) {
  const k = occKey(r, d), o = S.occ[k], lt = enRetard(S, r, d, o), fait = !!o && o.statut === 'debite', saute = !!o && o.statut === 'annule';
  return { k, o, d, lt, fait, saute, m: o && o.montant != null ? o.montant : r.montant,
    st: fait ? (r.sens === 'entree' ? 'Reçu' : o.auto ? 'Prélevé' : 'Payé') : saute ? 'Ignorée' : lt ? 'En retard' : 'Passée' };
}
const histoRow = (r, x) => `<button class="item" data-act="rec:${esc(x.k)}"><span class="dblock ${x.lt ? 'late' : ''}"><b>${x.d.getDate()}</b><small>${fMonthShort(x.d)}</small></span>
  <span class="imain"><span class="ilabel">${esc(fLong(x.d))}</span><span class="isub"><span class="tag ${x.fait ? 'ok' : x.lt ? 'late' : ''}">${x.st}</span>${x.fait && x.o.espece ? '<span class="tag">Espèces</span>' : ''}</span></span>
  <span class="iamt num">${x.saute ? '—' : money(r.sens === 'sortie' ? -x.m : x.m, true)}</span></button>`;
// Les 6 dernières échéances passées : pour vérifier, régler un oubli ou annuler un règlement.
function recHisto(r, k) {
  const all = occurrences(r, r.start, D(-1)), L = all.filter(d => occKey(r, d) !== k).slice(-6).reverse();
  if (!L.length) return '';
  return `<div class="label" style="margin-top:16px">Échéances passées</div><div class="list">${L.map(d => histoRow(r, histoInfo(r, d))).join('')}</div>`
    + (all.length > 6 ? `<button class="btn" style="margin-top:10px;width:100%" data-act="rec-histo:${esc(r.id)}">Voir tout l’historique (${all.length} échéances)</button>` : '');
}
// Historique complet : toutes les échéances passées, avec les totaux réglés, en retard et ignorés.
function sheetRecHisto(rid) {
  const r = S.recs.find(x => x.id === rid); if (!r) return;
  const L = occurrences(r, r.start, D(-1)).reverse().map(d => histoInfo(r, d));
  const sum = f => L.filter(f).reduce((t, x) => t + x.m, 0), cnt = f => L.filter(f).length;
  const nR = cnt(x => x.fait), nL = cnt(x => x.lt), nI = cnt(x => x.saute), nP = L.length - nR - nL - nI;
  openSheet('Historique · ' + r.libelle, `
    <dl class="kv">
      <dt>Depuis le</dt><dd>${esc(fLong(r.start))}</dd>
      <dt>Échéances passées</dt><dd>${L.length}</dd>
      <dt>${r.sens === 'sortie' ? 'Payées ou prélevées' : 'Reçues'}</dt><dd class="num">${nR} · ${money(sum(x => x.fait))}</dd>
      ${nL ? `<dt>En retard</dt><dd class="num retard">${nL} · ${money(sum(x => x.lt))}</dd>` : ''}
      ${nI ? `<dt>Ignorées</dt><dd>${nI}</dd>` : ''}
      ${nP ? `<dt>Sans suivi</dt><dd>${nP} (avant le suivi des règlements)</dd>` : ''}
    </dl>
    <div class="list">${L.length ? L.map(x => histoRow(r, x)).join('') : '<div class="empty">Aucune échéance passée.</div>'}</div>`);
}
// Ligne « Dette » d'une fiche de paiement : touchez pour ouvrir la dette.
const detteDl = id => { const d = getDette(id); if (!d) return '';
  return `<dt>Dette</dt><dd><button class="lnk" data-act="dette:${esc(d.id)}">${esc(d.creancier)} · reste ${esc(resteTxt(detteInfo(S, d)))}</button></dd>`; };
function sheetDep(id) {
  const x = S.deps.find(d => d.id === id); if (!x) return;
  const field = detteField(getDette(x.detteId) ? x.detteId : '', x.id);
  openSheet(depLabel(x), `
    <dl class="kv"><dt>Montant</dt><dd class="num">${money(x.montant)}</dd><dt>Date</dt><dd>${fDate(x.date)}</dd><dt>Catégorie</dt><dd>${esc(cat(x.cat).nom)}</dd><dt>Paiement</dt><dd>${x.espece ? 'Espèces' : multi() ? esc(bankName(x)) : 'Compte bancaire'}</dd>${detteDl(x.detteId)}</dl>
    ${field ? `<form data-form="dep-dette" data-id="${esc(x.id)}" style="margin-bottom:14px">${field}<button class="btn" type="submit">Enregistrer le lien</button></form>` : ''}
    <div class="stack" style="gap:10px"><button class="btn" data-act="${esc(favAct(x))}">Refaire aujourd’hui</button><button class="btn danger" data-act="ask-del-dep:${x.id}">Supprimer</button><div id="confirm"></div></div>`);
  detteHint();
}
function sheetAjouter() {
  const ic = (bg, fg, path) => `<span class="ci" style="background:var(${bg});color:var(${fg})"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${path}</svg></span>`;
  openSheet('Ajouter', `<div class="stack" style="gap:10px">
    <button class="choice" data-act="form:effet">${ic('--accent-soft', '--accent', '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6 14h6M15 10.5h3"/>')}<div><b>Chèque ou LCN</b><span>Montant, échéance, bénéficiaire, photo</span></div></button>
    <button class="choice" data-act="form:echeancier">${ic('--accent-soft', '--accent', '<rect x="2.5" y="4" width="15" height="9" rx="1.5"/><path d="M6.5 17h13a2 2 0 0 0 2-2V8"/><path d="M4.5 20.5h13"/>')}<div><b>Plusieurs chèques ou LCN</b><span>Paiement en plusieurs fois, numéros qui se suivent</span></div></button>
    <button class="choice" data-act="simul">${ic('--ok-soft', '--ok', '<circle cx="12" cy="12" r="9"/><path d="m8.5 12.5 2.5 2.5 4.5-5"/>')}<div><b>Puis-je signer ?</b><span>Tester un montant et une date avant de signer</span></div></button>
    <button class="choice" data-act="form:recurrent">${ic('--warn-soft', '--warn', '<path d="M4 12a8 8 0 0 1 14-5.3M20 12a8 8 0 0 1-14 5.3"/><path d="M18 3v4h-4M6 21v-4h4"/>')}<div><b>Charge récurrente</b><span>Prélèvement, abonnement, loyer, crédit, salaire</span></div></button>
    <button class="choice" data-act="form:depense">${ic('--info-soft', '--info', '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>')}<div><b>Dépense du jour</b><span>Montant et catégorie, en deux taps</span></div></button>
    <button class="choice" data-act="form:dette">${ic('--danger-soft', '--danger', '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 11h6"/>')}<div><b>Dette</b><span>Somme due à une personne ou un organisme</span></div></button>
  </div>`);
}
// Solde bancaire : peut être négatif (découvert). Le clavier décimal de l'iPhone n'a pas de « − » : bouton ±.
const soldeField = (label, attrs) => `<label class="field amount"><span>${label}</span><span class="pmwrap"><input ${attrs} type="text" inputmode="decimal"><button type="button" class="pm" data-act="pm" aria-label="Changer le signe : solde négatif (découvert)">±</button></span></label>`;
const radio = (name, value, label, checked) => `<label><input type="radio" name="${name}" value="${value}" ${checked ? 'checked' : ''}><span>${label}</span></label>`;
function catPicker(sel) { return `<div class="catpick">${S.cats.map(c => `<label><input type="radio" name="cat" value="${esc(c.id)}" ${c.id === sel ? 'checked' : ''}><span><i style="background:${esc(c.c)}">${esc(c.nom.charAt(0))}</i>${esc(c.nom)}</span></label>`).join('')}</div>`; }
// Numéro suivant du carnet : dernier numéro émis du même type + 1 (zéros conservés).
function nextNumero(type, bid) {
  const nums = S.effets.filter(x => x.sens === 'emis' && x.type === type && /^\d+$/.test(x.numero || '') && (!bid || !multi() || bankId(S, x) === bid)).sort((a, b) => (b.creeLe || 0) - (a.creeLe || 0));
  if (!nums.length) return '';
  const best = nums.reduce((m, x) => BigInt(x.numero) > BigInt(m.numero) ? x : m, nums[0]).numero;
  return String(BigInt(best) + 1n).padStart(best.length, '0');
}
const dupOf = (numero, type, id, bid) => numero ? S.effets.find(x => x.id !== id && x.type === type && x.numero === numero && (!bid || !multi() || bankId(S, x) === bid)) : null;
async function formEffet(id, defDate, pre = {}) {
  const e = id ? S.effets.find(x => x.id === id) : null;
  const type0 = e ? e.type : (pre.type || 'cheque');
  const bank0 = e ? bankId(S, e) : (pre.banque || (filterBank() || {}).id || lastBank(S.effets));
  const num0 = e ? (e.numero || '') : nextNumero(type0, bank0);
  const url = e ? await photoUrl(e.photoId) : null;
  pendingPhoto = null;
  const pd = getDette(pre.dette);
  openSheet(e ? 'Modifier' : 'Nouveau chèque ou LCN', `<form data-form="effet" data-id="${e ? esc(e.id) : ''}" ${pd ? `data-back="${esc(pd.id)}"` : ''}>
    <div class="photo"><img id="f-prev" alt="" ${url ? `src="${url}"` : 'hidden'}><label class="btn ${e ? '' : 'primary'}" for="f-photo">${url ? 'Changer la photo' : 'Photographier le chèque ou la LCN'}</label><input id="f-photo" type="file" accept="image/*" hidden></div>
    <div id="ocr-status">${e ? '' : (ocr.hasKey() ? '<p class="note" style="margin:0">Les champs seront remplis automatiquement à partir de la photo. Vérifiez-les avant d’enregistrer.</p>' : '<p class="note" style="margin:0">Astuce : activez la lecture automatique dans Réglages pour remplir les champs à partir de la photo.</p>')}</div>
    <div class="seg">${radio('type', 'cheque', 'Chèque', type0 === 'cheque')}${radio('type', 'lcn', 'LCN', type0 === 'lcn')}</div>
    <div class="seg">${radio('sens', 'emis', 'Je paie (émis)', !e || e.sens === 'emis')}${radio('sens', 'recu', 'Je reçois', e && e.sens === 'recu')}</div>
    ${bankSelect(bank0, 'Banque concernée')}
    <label class="field amount"><span>Montant (DH)</span><input id="f-montant" name="montant" type="text" inputmode="decimal" placeholder="0" value="${e ? e.montant : (pre.montant || '')}" required></label>
    <div class="two"><label class="field"><span>Échéance</span><input id="f-date" name="date" type="date" value="${key(e ? e.date : (defDate || D(7)))}" required></label><label class="field"><span>Numéro</span><input id="f-num" name="numero" inputmode="numeric" placeholder="Facultatif" value="${esc(num0)}" ${!e && num0 ? 'data-auto="1"' : ''}></label></div>
    ${!e && num0 ? '<p class="note" id="num-hint" style="margin:-6px 0 0">Numéro suivant de votre carnet proposé. Corrigez-le si besoin.</p>' : ''}
    <label class="field"><span>Bénéficiaire ou tireur</span><input id="f-tiers" name="tiers" placeholder="Ex. fournisseur, propriétaire…" value="${e ? esc(e.tiers) : (pd ? esc(pd.creancier) : '')}" required></label>
    <label class="field"><span>Note</span><input id="f-note" name="note" placeholder="Facultatif" value="${e ? esc(e.note || '') : ''}"></label>
    ${detteField(e ? e.detteId : (pd ? pd.id : ''), e ? e.id : null, e && e.sens === 'recu')}
    <div id="dup-warn"></div>
    <button class="btn primary" type="submit">Enregistrer</button>
  </form>`);
  detteHint();
}
function formRecurrent(id, pre = {}) {
  const r = id ? S.recs.find(x => x.id === id) : null, pd = r ? null : getDette(pre.dette);
  const nx = r ? (occurrences(r, TODAY, D(400))[0] || r.start) : D(5);
  const esp0 = !!(r && r.espece), auto0 = r ? r.auto !== false && !r.espece : !pd;
  openSheet(r ? 'Modifier le récurrent' : pd ? 'Remboursement · ' + pd.creancier : 'Nouvelle charge récurrente', `<form data-form="recurrent" data-id="${r ? esc(r.id) : ''}" ${pd ? `data-back="${esc(pd.id)}"` : ''}>
    <div class="seg">${radio('sens', 'sortie', 'Sortie', !r || r.sens === 'sortie')}${radio('sens', 'entree', 'Entrée', r && r.sens === 'entree')}</div>
    <label class="field"><span>Libellé</span><input id="r-lib" name="libelle" placeholder="Ex. crédit, loyer, abonnement, salaire…" value="${r ? esc(r.libelle) : pd ? esc('Remboursement · ' + pd.creancier) : ''}" required></label>
    <label class="field amount"><span>Montant (DH)</span><input id="r-montant" name="montant" type="text" inputmode="decimal" placeholder="0" value="${r ? r.montant : ''}" required></label>
    <div class="seg">${radio('estime', '0', 'Montant fixe', !r || !r.estime)}${radio('estime', '1', 'Montant estimé', r && r.estime)}</div>
    <div class="two"><label class="field"><span>Fréquence</span><select id="r-freq" name="freq">${Object.entries({ mensuel: 'Chaque mois', hebdo: 'Chaque semaine', trimestriel: 'Tous les 3 mois', annuel: 'Chaque année' }).map(([v, l]) => `<option value="${v}" ${r && r.freq === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label class="field"><span>Prochaine date</span><input id="r-date" name="date" type="date" value="${key(nx)}" required></label></div>
    <label class="field"><span>Dernière échéance (facultatif)</span><input id="r-fin" name="fin" type="date" value="${r && r.fin ? key(r.fin) : ''}"></label>
    <p class="note" id="r-fin-info" style="margin:-4px 0 0">${finHint()}</p>
    <div class="toggle-row"><div><b>En espèces</b><span>Payé (ou reçu) de la main à la main : compté dans vos espèces, pas à la banque</span></div><label class="switch"><input type="checkbox" id="r-esp" name="espece" ${esp0 ? 'checked' : ''} aria-label="En espèces"><i></i></label></div>
    <div id="r-bankwrap" class="stack" style="gap:14px" ${esp0 ? 'hidden' : ''}>
      ${bankSelect(r ? bankId(S, r) : ((filterBank() || {}).id || lastBank(S.recs)), 'Compte prélevé (ou crédité)')}
      <div class="toggle-row"><div><b>Automatique</b><span>Prélevé (ou crédité) sur la banque tout seul le jour venu. Sinon, vous marquez chaque échéance payée.</span></div><label class="switch"><input type="checkbox" id="r-auto" name="auto" ${auto0 ? 'checked' : ''} aria-label="Automatique"><i></i></label></div>
    </div>
    ${detteField(r ? r.detteId : (pd ? pd.id : ''), null, r && r.sens === 'entree')}
    <div class="field"><span>Catégorie</span>${catPicker(r ? r.cat : pd ? 'div' : 'abo')}</div>
    <button class="btn primary" type="submit">Enregistrer</button>
  </form>`);
  detteHint();
}
function formDepense(pre) {
  const pd = getDette(pre && pre.dette);
  openSheet(pd ? 'Paiement · ' + pd.creancier : 'Nouvelle dépense', `${pd ? '' : favHtml(false)}<form data-form="depense" ${pd ? `data-back="${esc(pd.id)}"` : ''}>
    ${ocr.hasKey() ? `<div class="photo"><img id="d-prev" alt="" hidden><label class="btn" for="d-photo">Photographier un ticket</label><input id="d-photo" type="file" accept="image/*" capture="environment" hidden></div><div id="ocr-status"></div>` : ''}
    <label class="field amount"><span>Montant (DH)</span><input id="d-montant" name="montant" type="text" inputmode="decimal" placeholder="0" required></label>
    ${detteField(pd ? pd.id : '', null)}
    <div class="field"><span>Catégorie</span>${catPicker(pd ? 'div' : 'alim')}</div>
    <div class="two"><label class="field"><span>Date</span><input id="d-date" name="date" type="date" value="${key(TODAY)}" required></label><label class="field"><span>Note</span><input id="d-note" name="note" placeholder="Facultatif"></label></div>
    <div class="toggle-row"><div><b>Payé en espèces</b><span>Déduit de vos espèces au lieu du compte bancaire</span></div><label class="switch"><input type="checkbox" id="d-esp" name="espece" aria-label="Payé en espèces"><i></i></label></div>
    ${bankSelect(filterBank() ? filterBank().id : lastBank(S.deps), 'Banque (carte ou virement)')}
    <button class="btn primary" type="submit">Enregistrer</button>
  </form>`);
  detteHint();
}
// Prélèvements automatiques du jour : ils ne sont appliqués que le lendemain, mais la banque peut déjà les afficher.
const autoAujourdhui = () => upcoming(S, TODAY).filter(x => x.kind === 'rec' && !x.late && !x.esp && x.r.auto !== false);
function sheetRecaler() {
  const J = autoAujourdhui();
  openSheet('Mettre à jour les soldes', `<form data-form="recaler">
    <p class="note" style="margin:0">Saisissez le solde affiché par votre banque aujourd’hui et le liquide que vous avez en main. Les prévisions repartiront de ces montants.</p>
    ${J.length ? `<div class="stack" style="gap:8px"><div class="label">Déjà sur le relevé ? Cochez ceux qui y figurent, pour ne pas les compter deux fois</div>${J.map(x => `<label class="toggle-row"><div><b>${esc(x.label)}</b><span class="num">${money(x.amt, true)} · prévu aujourd’hui${multi() ? ' · ' + esc(bankName(x.r)) : ''}</span></div><span class="switch"><input type="checkbox" name="deja" value="${esc(x.id)}" aria-label="${esc(x.label)} déjà sur le relevé"><i></i></span></label>`).join('')}</div>` : ''}
    ${B().map(b => soldeField(esc(b.nom) + ' (DH)', `name="solde-${esc(b.id)}" value="${b.solde}" required`)).join('')}
    <p class="note" style="margin:-6px 0 0">Compte à découvert ? Touchez ± pour saisir un solde négatif.</p>
    <label class="field amount"><span>Espèces (DH)</span><input id="s-esp" name="especes" type="text" inputmode="decimal" value="${esp()}" required></label>
    <button class="btn primary" type="submit">Enregistrer</button>
  </form>`);
}
function sheetMouvement() {
  const fb = filterBank() || B()[0];
  openSheet(multi() ? 'Dépôt, retrait ou virement' : 'Dépôt / retrait', `<form data-form="mouvement">
    <div class="seg">${radio('sens', 'depot', 'Déposer', true)}${radio('sens', 'retrait', 'Retirer', false)}${multi() ? radio('sens', 'virement', 'Virement', false) : ''}</div>
    ${multi() ? `<div class="two">${bankSelect(fb.id, 'Banque')}<label class="field" id="mv-vers" hidden><span>Vers</span><select name="vers">${B().map(b => `<option value="${esc(b.id)}" ${b.id === (B().find(x => x.id !== fb.id) || {}).id ? 'selected' : ''}>${esc(b.nom)}</option>`).join('')}</select></label></div>` : ''}
    <label class="field amount"><span>Montant (DH)</span><input id="m-montant" name="montant" type="text" inputmode="decimal" placeholder="0" required></label>
    <p class="note" style="margin:0">${multi() ? B().map(b => esc(b.nom) + ' : ' + money(b.solde)).join(' · ') : 'Banque : ' + money(S.compte.solde)} · Espèces : ${money(esp())}. L’argent passe d’un endroit à l’autre : le total ne change pas.</p>
    <button class="btn primary" type="submit">Enregistrer</button>
  </form>`);
}
// Choisir en une fois le compte de chaque prélèvement / virement récurrent.
function sheetRecBanks() {
  const L = S.recs.filter(r => r.actif && !r.espece).sort((a, b) => (a.sens === b.sens ? 0 : a.sens === 'sortie' ? -1 : 1) || b.montant - a.montant);
  openSheet('Compte de chaque récurrent', `<p class="note" style="margin:0 0 10px">Choisissez le compte sur lequel chaque charge est prélevée (ou chaque revenu crédité). C’est enregistré tout de suite.</p>
    <div class="stack" style="gap:10px">${L.map(r => `<div class="recbank"><div><b>${esc(r.libelle)}</b><span class="num">${money(r.sens === 'sortie' ? -r.montant : r.montant, true)} · ${esc(freqL(r))}${r.auto === false ? '' : ' · automatique'}</span></div>
      <select data-recbank="${esc(r.id)}" aria-label="Compte de ${esc(r.libelle)}">${B().map(b => `<option value="${esc(b.id)}" ${b.id === bankId(S, r) ? 'selected' : ''}>${esc(b.nom)}</option>`).join('')}</select></div>`).join('')}</div>
    <button class="btn primary" data-act="rec-banks-ok" style="margin-top:14px">Terminé</button>`);
}
function sheetBank(id) {
  const b = id === 'new' ? null : bank(id);
  openSheet(b ? b.nom : 'Nouvelle banque', `<form data-form="bank" data-id="${b ? esc(b.id) : ''}">
    <label class="field"><span>Intitulé du compte</span><input id="b-nom" name="nom" placeholder="Ex. BMCE courant, CIH pro…" value="${b ? esc(b.nom) : ''}" required></label>
    <label class="field"><span>RIB (facultatif)</span><input id="b-rib" name="rib" inputmode="numeric" autocomplete="off" placeholder="24 chiffres" value="${b ? esc(b.rib || '') : ''}"></label>
    ${soldeField('Solde actuel (DH) · ± si découvert', `id="b-solde" name="solde" placeholder="0" value="${b ? b.solde : ''}" required`)}
    <button class="btn primary" type="submit">Enregistrer</button>
    ${b && b.rib ? `<button class="btn" type="button" data-act="copy-rib:${esc(b.id)}">Copier le RIB</button>` : ''}
    ${b && multi() ? `<button class="btn danger" type="button" data-act="ask-del-bank:${esc(b.id)}">Supprimer ce compte</button>` : ''}
    <div id="confirm"></div>
  </form>`);
}
function sheetCat(id) {
  const c = id === 'new' ? { id: 'new', nom: '', c: '#4A7C59' } : cat(id);
  const used = id !== 'new' && (S.deps.some(d => d.cat === id) || S.recs.some(r => r.cat === id));
  openSheet(id === 'new' ? 'Nouvelle catégorie' : 'Modifier la catégorie', `<form data-form="cat" data-id="${esc(c.id)}">
    <label class="field"><span>Nom</span><input id="c-nom" name="nom" value="${esc(c.nom)}" required></label>
    <label class="field"><span>Couleur</span><input id="c-col" name="c" type="color" value="${esc(c.c)}" style="height:48px;padding:4px"></label>
    <label class="field"><span>Budget mensuel (DH, facultatif)</span><input id="c-budget" name="budget" type="text" inputmode="decimal" placeholder="Aucun" value="${c.budget || ''}"></label>
    <button class="btn primary" type="submit">Enregistrer</button>
  </form>
  ${id !== 'new' && !used && id !== 'div' ? `<div class="stack" style="gap:10px;margin-top:10px"><button class="btn danger" data-act="ask-del-cat:${esc(id)}">Supprimer la catégorie</button><div id="confirm"></div></div>` : ''}`);
}
function sheetAlertes() {
  const A = allAlerts();
  openSheet('Alertes', A.length ? `<div class="alerts">${A.map(alertHtml).join('')}</div>` : '<div class="empty">Rien à signaler.</div>');
}
const cloudOk = () => cloud.connected();
// Services proposés (« Google Drive ou OneDrive »), pour les textes.
const servicesTxt = () => cloud.SERVICES.filter(id => cloud.isConfigured(id)).map(id => cloud.name(id)).join(' ou ') || 'le cloud';
const CAL = ANDROID ? 'Ajouter à l’agenda' : 'Ajouter au Calendrier';
const DOSSIER = { gdrive: 'Google Drive › Trésorerie Perso', onedrive: 'OneDrive › Applications' };
function backupLine() {
  if (!cloudOk()) return cloud.account() ? cloud.name() + ' à reconnecter' : 'Non activée · connecter ' + servicesTxt();
  if (BS.conflict) return 'En attente : une sauvegarde existe déjà';
  if (BS.lastOk) return 'Dernière sauvegarde ' + ago(BS.lastOk) + (BS.lastError ? ' · dernier essai en échec' : '');
  return BS.lastError ? 'En échec : ' + BS.lastError : 'Pas encore faite';
}
// Choix du service (ou reconnexion à celui qui a expiré).
function connectHtml() {
  const cur = cloud.current();
  if (cur && cloud.account()) return `<p class="note" style="margin:0">La connexion à ${esc(cloud.name())} a expiré.${cur === 'onedrive' ? ' Cochez « Rester connecté » sur la page Microsoft.' : ''}</p>
      <button class="btn primary" data-act="cloud-login:${cur}">Se reconnecter à ${esc(cloud.name())}</button>
      <button class="link" data-act="cloud-change" style="align-self:flex-start;background:none;border:0;color:var(--muted);text-decoration:underline;font-size:13px">Choisir un autre service</button>`;
  const desc = {
    gdrive: cloud.isConfigured('gdrive') ? 'Compte Google · dossier « Trésorerie Perso » dans votre Drive' : 'Pas encore disponible : la clé Google de l’appli n’est pas installée',
    onedrive: cloud.isConfigured('onedrive') ? 'Compte Microsoft · dossier OneDrive › Applications' : 'Pas encore disponible'
  };
  return `<p class="note" style="margin:0">Choisissez où l’appli sauvegarde vos données. Ensuite, tout est automatique : après chaque modification, plus une copie par jour (30 jours).</p>
    ${cloud.SERVICES.map(id => `<button class="choice" data-act="cloud-login:${id}" ${cloud.isConfigured(id) ? '' : 'disabled'}><div><b>${esc(cloud.name(id))}</b><span>${esc(desc[id])}</span></div></button>`).join('')}`;
}
let bkMsg = null; // message affiché en haut de la fiche Sauvegarde
function sheetBackup(msg) {
  bkMsg = msg || null;
  const acc = cloud.account(); const L = readLog();
  const conn = cloudOk();
  openSheet('Sauvegarde', `<div class="diag stack" style="gap:12px">
    ${msg ? `<div class="msg ${msg.err ? 'err' : ''}">${esc(msg.text)}</div>` : ''}
    ${!conn ? connectHtml()
    : `<dl><dt>Service</dt><dd>${esc(cloud.name())}</dd><dt>Compte</dt><dd>${esc(acc.email || acc.name || '—')}</dd><dt>Dossier</dt><dd>${esc(DOSSIER[cloud.current()] || '')}</dd><dt>Sauvegarde</dt><dd>${esc(backupLine())}</dd></dl>
      ${BS.conflict ? `<div class="confirmbox" style="background:var(--warn-soft)"><span>Une sauvegarde existe déjà sur ${esc(cloud.name())} (du ${esc(fdt(BS.conflict))}). Que voulez-vous faire ?</span>
        <button class="btn primary" data-act="restore-do:donnees.json">Restaurer cette sauvegarde sur ce téléphone</button>
        <button class="btn" data-act="bk-replace">Remplacer par les données de ce téléphone</button></div>` : ''}
      ${BS.lastError && !BS.conflict ? `<div class="msg err">Dernière erreur : ${esc(BS.lastError)}</div>` : ''}
      <div class="btnrow"><button class="btn primary" data-act="bk-now" ${BS.conflict ? 'disabled' : ''}>Sauvegarder maintenant</button><button class="btn" data-act="restore">Restaurer…</button></div>`}
    <div class="label" style="margin-top:6px">Fichier de secours</div>
    <p class="note" style="margin:0">Un fichier avec toutes vos données et photos, à enregistrer où vous voulez (${esc(RANGER.secours)}).</p>
    <div class="btnrow"><button class="btn" data-act="bk-export">Exporter un fichier</button><label class="btn" for="imp-file">Importer un fichier</label></div>
    <input id="imp-file" type="file" accept="application/json,.json" hidden>
    ${AV ? `<div class="label" style="margin-top:6px">Retour en arrière</div>
    <p class="note" style="margin:0">Avant ${{ fichier: 'l’importation', retour: 'le dernier retour en arrière' }[AV.source] || 'la restauration'} du ${esc(fdt(AV.at))}, ce téléphone avait ${AV.effets} effet(s), ${AV.recurrents} récurrent(s), ${AV.depenses} dépense(s)${AV.dettes ? ' et ' + AV.dettes + ' dette(s)' : ''}.</p>
    <button class="btn" data-act="ask-undo-import">Revenir à ces données</button>` : ''}
    <div id="confirm"></div>
    ${conn ? `<button class="link" data-act="cloud-logout" style="align-self:flex-start;background:none;border:0;color:var(--muted);text-decoration:underline;font-size:13px">Se déconnecter de ${esc(cloud.name())} (ou changer de service)</button>` : ''}
    ${L.length ? `<details><summary class="label" style="cursor:pointer">Journal de connexion</summary><ul class="journal">${L.map(e => `<li class="${e.ok ? 'ok' : 'err'}"><time>${esc(fdt(e.t))}</time><span>${esc(e.msg)}</span></li>`).join('')}</ul></details>` : ''}
  </div>`);
}
async function sheetRestore() {
  if (!cloudOk()) { sheetBackup({ text: 'Connectez d’abord un service de sauvegarde.', err: true }); return; }
  openSheet('Restaurer', '<div class="msg">Recherche des sauvegardes…</div>');
  try {
    const [last, list] = await Promise.all([backup.latest(), backup.versions()]);
    if (!last && !list.length) { openSheet('Restaurer', `<div class="empty">Aucune sauvegarde trouvée sur ce compte ${esc(cloud.name())}.</div>`); return; }
    const n = last ? `${(last.data.effets || []).length} effets, ${(last.data.recurrents || []).length} récurrents, ${(last.data.depenses || []).length} dépenses` + ((last.data.dettes || []).length ? `, ${last.data.dettes.length} dettes` : '') : '';
    openSheet('Restaurer', `<div class="stack" style="gap:10px">
      <p class="note" style="margin:0">Les données de ce téléphone seront remplacées par la sauvegarde choisie. Une copie est gardée : vous pourrez revenir en arrière depuis Réglages → Sauvegarde.</p>
      ${last ? `<button class="choice" data-act="restore-pick:donnees.json"><div><b>Dernière sauvegarde</b><span>${esc(fdt(last.exportedAt))} · ${esc(n)}</span></div></button>` : ''}
      ${list.length ? `<div class="label">Une copie par jour</div><div class="list">${list.map(v => `<button class="item" data-act="restore-pick:${esc(v.file)}"><span class="imain"><span class="ilabel">${esc(fDate(parseKey(v.day)))}</span><span class="isub"><span>Enregistrée ${esc(fdt(v.date))}</span></span></span><span class="go">›</span></button>`).join('')}</div>` : ''}
      <div id="confirm"></div>
    </div>`);
  } catch (e) { openSheet('Restaurer', `<div class="msg err">${esc(e.message)}</div>`); }
}
async function reloadData() { Object.assign(S, await store.loadAll()); ensureBanques(); BS = await backup.state(); AV = await backup.avantImport(); await applyAuto(); render(); }


/* ---------- Prélèvements automatiques ---------- */
async function applyAuto() {
  if (!S.compte) return;
  // Suivi « réglé / en retard » des récurrents non automatiques : à partir d'aujourd'hui pour les données existantes.
  if (!S.compte.retardDepuis) S.compte.retardDepuis = TODAY;
  if (!S.compte.autoDepuis) { S.compte.autoDepuis = TODAY; await store.save('meta', { id: 'compte', ...S.compte }); return; }
  const due = dueAuto(S, S.compte.autoDepuis);
  for (const x of due) {
    S.occ[x.k] = { ...(S.occ[x.k] || {}), id: x.k, statut: 'debite', montant: x.montant, auto: true, espece: false, banque: bankId(S, x.r), detteId: getDette(x.r.detteId) ? x.r.detteId : null };
    delete S.occ[x.k].rouvert;
    addBank(bankId(S, x.r), sensAmt(x.r.sens, x.montant));
    await store.save('occurrences', S.occ[x.k]);
  }
  S.compte.autoDepuis = TODAY;
  await store.save('meta', { id: 'compte', ...S.compte });
  for (const r of S.recs.filter(r => r.actif && r.fin && r.fin < TODAY)) { r.actif = false; await store.save('recurrents', r); }
  if (due.length) {
    const out = due.filter(x => x.r.sens === 'sortie').reduce((t, x) => t + x.montant, 0), inn = due.filter(x => x.r.sens === 'entree').reduce((t, x) => t + x.montant, 0);
    toast(`${due.length} opération(s) automatique(s) appliquée(s)` + (out ? ` · prélevé ${money(out)}` : '') + (inn ? ` · reçu ${money(inn)}` : '') + '.');
  }
}

/* ---------- Simulateur « Puis-je signer ? » ---------- */
function simulValues() {
  const f = $('form[data-form=simul]'); const fd = new FormData(f);
  let date = fd.get('date') ? parseKey(fd.get('date')) : D(7); if (date < TODAY) date = TODAY; if (date > D(1095)) date = D(1095);
  return { montant: Math.abs(toNumber(fd.get('montant'))), date, type: fd.get('type') || 'cheque', banque: formBank(fd) };
}
function sheetSimul() {
  openSheet('Puis-je signer ?', `<form data-form="simul">
    <div class="seg">${radio('type', 'cheque', 'Chèque', true)}${radio('type', 'lcn', 'LCN', false)}</div>
    ${bankSelect((filterBank() || {}).id || lastBank(S.effets), 'Sur quelle banque ?')}
    <label class="field amount"><span>Montant (DH)</span><input id="sim-montant" name="montant" type="text" inputmode="decimal" placeholder="0"></label>
    <label class="field"><span>Échéance envisagée</span><input id="sim-date" name="date" type="date" value="${key(D(30))}"></label>
    <div id="simul-res"></div>
  </form>`);
  renderSimul();
}
function renderSimul() {
  const box = $('#simul-res'); if (!box) return;
  const v = simulValues();
  const n = Math.max(diff(v.date, TODAY) + 60, 120);
  const base = series(multi() ? scoped(S, v.banque) : S, n);
  const iDate = diff(v.date, TODAY);
  const after = base.slice(iDate);
  const minBase = after.reduce((a, p) => p.bal < a.bal ? p : a, after[0]);
  const capacite = Math.max(0, minBase.bal); // montant maximum signable à cette date
  if (!v.montant) { box.innerHTML = `<div class="msg">À cette date, vous pouvez signer jusqu’à <b>${money(capacite)}</b> sans que le compte passe sous zéro (selon vos prévisions sur ${Math.round((n - iDate) / 30)} mois).</div>`; return; }
  const min = { bal: minBase.bal - v.montant, d: minBase.d };
  let html = '';
  if (min.bal >= 0) {
    html = `<div class="sim ok"><b>Oui, c’est possible.</b><span>Le compte reste positif. Point le plus bas après signature : ${money(min.bal)} le ${fD(min.d)}.</span></div>`;
  } else {
    let best = null;
    for (let i = iDate + 1; i < base.length - 30; i++) {
      const rest = base.slice(i); const m = rest.reduce((a, p) => p.bal < a ? p.bal : a, Infinity);
      if (m - v.montant >= 0) { best = base[i].d; break; }
    }
    const esp = (S.compte.especes || 0);
    html = `<div class="sim no"><b>Pas à cette date.</b><span>Il manquerait ${money(-min.bal)} sur le compte le ${fD(min.d)}.</span>
      <span>À cette date, le maximum possible est ${money(capacite)}.</span>
      ${best ? `<span>Date la plus proche possible pour ${money(v.montant)} : <b>${fD(best)}</b>.</span>` : ''}
      ${esp >= -min.bal ? `<span>Ou déposez ${money(-min.bal)} de vos espèces avant le ${fD(min.d)}.</span>` : ''}</div>`;
  }
  box.innerHTML = html + `<button class="btn ${min.bal >= 0 ? 'primary' : ''}" type="button" data-act="simul-create" style="margin-top:10px">Créer ${v.type === 'lcn' ? 'cette LCN' : 'ce chèque'}</button>`;
}

/* ---------- Échéancier : plusieurs chèques ou LCN ---------- */
function formEcheancier(pre) {
  const pd = getDette(pre && pre.dette);
  openSheet('Plusieurs chèques ou LCN', `<form data-form="echeancier" ${pd ? `data-back="${esc(pd.id)}"` : ''}>
    <div class="seg">${radio('type', 'lcn', 'LCN', true)}${radio('type', 'cheque', 'Chèques', false)}</div>
    <div class="seg">${radio('sens', 'emis', 'Je paie (émis)', true)}${radio('sens', 'recu', 'Je reçois', false)}</div>
    ${bankSelect((filterBank() || {}).id || lastBank(S.effets), 'Banque concernée')}
    <label class="field"><span>Bénéficiaire ou tireur</span><input id="e-tiers" name="tiers" placeholder="Ex. fournisseur" value="${pd ? esc(pd.creancier) : ''}" required></label>
    <div class="two"><label class="field amount"><span>Montant de chaque échéance</span><input id="e-montant" name="montant" type="text" inputmode="decimal" placeholder="0" required></label>
    <label class="field"><span>Nombre</span><input id="e-n" name="n" type="number" inputmode="numeric" min="2" max="60" value="3" required></label></div>
    <div class="two"><label class="field"><span>Première échéance</span><input id="e-date" name="date" type="date" value="${key(D(30))}" required></label>
    <label class="field"><span>Puis</span><select id="e-freq" name="freq"><option value="mensuel">Chaque mois</option><option value="15j">Tous les 15 jours</option><option value="hebdo">Chaque semaine</option><option value="trimestriel">Tous les 3 mois</option></select></label></div>
    <label class="field"><span>Premier numéro</span><input id="e-num" name="numero" inputmode="numeric" placeholder="Facultatif" value="${esc(nextNumero('lcn', (filterBank() || {}).id || lastBank(S.effets)))}"></label>
    <label class="field"><span>Note</span><input id="e-note" name="note" placeholder="Facultatif"></label>
    ${detteField(pd ? pd.id : '', null)}
    <div id="ech-res"></div>
    <div id="dup-warn"></div>
    <button class="btn primary" type="submit">Enregistrer les échéances</button>
  </form>`);
  renderEcheancier(); detteHint();
}
function echeancierItems(fd) {
  const m = Math.abs(toNumber(fd.get('montant'))), n = Math.min(60, Math.max(0, parseInt(fd.get('n'), 10) || 0));
  if (!m || n < 1 || !fd.get('date')) return [];
  const d0 = parseKey(fd.get('date')), freq = fd.get('freq'), num0 = String(fd.get('numero') || '').trim(), note = String(fd.get('note') || '').trim();
  const L = [];
  for (let i = 0; i < n; i++) {
    let d;
    if (freq === 'hebdo') d = addDays(d0, 7 * i);
    else if (freq === '15j') d = addDays(d0, 15 * i);
    else { const step = freq === 'trimestriel' ? 3 : 1; const b = new Date(d0.getFullYear(), d0.getMonth() + i * step, 1); d = new Date(b.getFullYear(), b.getMonth(), Math.min(d0.getDate(), new Date(b.getFullYear(), b.getMonth() + 1, 0).getDate())); }
    const numero = /^\d+$/.test(num0) ? String(BigInt(num0) + BigInt(i)).padStart(num0.length, '0') : (i === 0 ? num0 : '');
    L.push({ type: fd.get('type'), sens: fd.get('sens'), banque: formBank(fd), montant: m, date: d, tiers: String(fd.get('tiers') || '').trim(), numero, note: `Échéance ${i + 1}/${n}` + (note ? ' · ' + note : '') });
  }
  return L;
}
function renderEcheancier() {
  const box = $('#ech-res'); if (!box) return;
  const f = $('form[data-form=echeancier]');
  const n = $('#e-num'); if (n && n.dataset.touched !== '1') n.value = nextNumero(new FormData(f).get('type'), curBank(f));
  const L = echeancierItems(new FormData(f));
  if (!L.length) { box.innerHTML = ''; return; }
  box.innerHTML = `<div class="label">Aperçu · ${L.length} × ${money(L[0].montant)} = <span class="num">${money(L.length * L[0].montant)}</span></div>
    <ul class="preview">${L.map(x => `<li><span>${fDate(x.date)}</span><span>${x.numero ? 'n° ' + esc(x.numero) : ''}</span><b class="num">${money(x.montant)}</b></li>`).join('')}</ul>`;
}

/* ---------- Recherche ---------- */
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
function renderSearch() {
  const box = $('#qres'), body = $('#echbody'); if (!box) return;
  const q = norm(S.ui.q).trim();
  if (!q) { box.innerHTML = ''; if (body) body.hidden = false; return; }
  if (body) body.hidden = true;
  const qn = q.replace(/[\s.]/g, '').replace(',', '.');
  const hitE = e => [e.tiers, e.numero, e.note, typeL(e)].some(v => norm(v).includes(q)) || (qn && /^\d+([.]\d+)?$/.test(qn) && String(e.montant).startsWith(qn));
  const E = S.effets.filter(hitE).sort((a, b) => b.date - a.date);
  const Rr = S.recs.filter(r => norm(r.libelle).includes(q) || norm(cat(r.cat).nom).includes(q));
  const num = qn && /^\d+([.]\d+)?$/.test(qn);
  const Dp = S.deps.filter(x => [x.note, cat(x.cat).nom, depLabel(x)].some(v => norm(v).includes(q)) || (num && String(x.montant).startsWith(qn))).sort((a, b) => b.date - a.date);
  const Dt = S.dettes.filter(d => [d.creancier, d.note].some(v => norm(v).includes(q)));
  const n = E.length + Rr.length + Dp.length + Dt.length, MAX = 40;
  const sec = (t, L) => L.length ? `<div class="label" style="margin-top:10px">${t} · ${L.length}</div><div class="list">${L.slice(0, MAX).join('')}</div>${L.length > MAX ? `<p class="note">… et ${L.length - MAX} autres : précisez la recherche.</p>` : ''}` : '';
  box.innerHTML = n ? `<section class="card"><div class="ghead"><b>${n} résultat${n > 1 ? 's' : ''}</b></div>
    ${sec('Chèques et LCN', E.map(e => rowHtml(effetItem(e))))}
    ${sec('Récurrents', Rr.map(r => { const d = nextOcc(S, r) || r.start; return rowHtml({ kind: 'rec', id: occKey(r, d), date: d, orig: d, amt: r.sens === 'sortie' ? -r.montant : r.montant, label: r.libelle, r }); }))}
    ${sec('Dépenses', Dp.map(x => `<button class="item" data-act="dep:${esc(x.id)}"><span class="catsq" style="background:${esc(cat(x.cat).c)}">${esc(cat(x.cat).nom.charAt(0))}</span><span class="imain"><span class="ilabel">${esc(depLabel(x))}</span><span class="isub"><span>${esc(fDate(x.date))} ${x.date.getFullYear() !== TODAY.getFullYear() ? x.date.getFullYear() : ''}</span>${x.espece ? '<span class="tag">Espèces</span>' : ''}</span></span><span class="iamt num">${money(-x.montant, true)}</span></button>`))}
    ${sec('Dettes', Dt.map(d => detteItem({ d, I: detteInfo(S, d) })))}
  </section>` : `<section class="card"><div class="empty">Aucun résultat pour « ${esc(S.ui.q)} ».</div></section>`;
}

/* ---------- Budgets ---------- */
function budgetAlerts(X = S) {
  const M = monthStats(X, 0), A = [];
  S.cats.filter(c => c.budget).forEach(c => {
    const v = M.byCat[c.id] || 0, pc = v / c.budget;
    if (pc > 1) A.push({ lvl: 'warn', ic: '%', t: `Budget ${c.nom} dépassé`, s: `${money(v)} dépensés ce mois-ci pour un budget de ${money(c.budget)}.`, act: 'mois-go:0' });
    else if (pc >= 0.9) A.push({ lvl: 'info', ic: '%', t: `Budget ${c.nom} presque atteint`, s: `${money(v)} sur ${money(c.budget)} (${Math.round(pc * 100)} %).`, act: 'mois-go:0' });
  });
  return A;
}

/* ---------- Verrouillage ---------- */
let hiddenAt = 0, locked = false;
function showLock(msg) {
  locked = true;
  let el = $('#lock'); if (!el) { el = document.createElement('div'); el.id = 'lock'; document.body.appendChild(el); }
  el.className = 'lock';
  el.innerHTML = `<div class="lockbox">
    <img src="./icons/icon-192.png" alt="" width="64" height="64">
    <h2>Trésorerie Perso</h2>
    ${msg ? `<div class="msg err">${esc(msg)}</div>` : ''}
    ${lock.hasBiometric() ? `<button class="btn primary" data-act="unlock-bio">Déverrouiller ${BIO.avec}</button>` : ''}
    <form data-form="unlock"><label class="field"><span>Code</span><input id="lock-pin" name="pin" type="password" inputmode="numeric" autocomplete="off" required></label><button class="btn ${lock.hasBiometric() ? '' : 'primary'}" type="submit">Déverrouiller avec le code</button></form>
  </div>`;
  el.hidden = false;
}
function hideLock() { locked = false; const el = $('#lock'); if (el) { el.hidden = true; el.innerHTML = ''; } }
function sheetLock(msg) {
  const on = lock.enabled();
  openSheet('Verrouillage', `<div class="stack" style="gap:12px">
    ${msg ? `<div class="msg ${msg.err ? 'err' : ''}">${esc(msg.text)}</div>` : ''}
    <p class="note" style="margin:0">L’appli demande ${BIO.nom} (ou votre code) à l’ouverture et après une minute en arrière-plan. Le code sert aussi de secours si ${BIO.nom} ne marche pas : notez-le.</p>
    ${on ? `<div class="toggle-row"><div><b>Verrouillage actif</b><span>${lock.hasBiometric() ? BIO.etCode : 'Code uniquement'}</span></div></div>
      ${lock.hasBiometric() ? '' : `<button class="btn primary" data-act="lock-bio">${BIO.activer}</button>`}
      <form data-form="lock-off"><label class="field"><span>Code actuel, pour désactiver</span><input id="lk-off" name="pin" type="password" inputmode="numeric" autocomplete="off" required></label><button class="btn danger" type="submit">Désactiver le verrouillage</button></form>`
    : `<form data-form="lock-on">
      <label class="field"><span>Choisissez un code (4 à 8 chiffres)</span><input id="lk-1" name="pin" type="password" inputmode="numeric" autocomplete="off" pattern="[0-9]{4,8}" required></label>
      <label class="field"><span>Confirmez le code</span><input id="lk-2" name="pin2" type="password" inputmode="numeric" autocomplete="off" pattern="[0-9]{4,8}" required></label>
      <button class="btn primary" type="submit">Activer (${BIO.court} + code)</button>
    </form>`}
  </div>`);
}

/* ---------- Rendu ---------- */
function render() {
  const t = S.ui.tab;
  const welcome = !S.compte;
  $('#ttl').innerHTML = (welcome ? 'Trésorerie' : { accueil: 'Trésorerie', echeances: 'Échéances', mois: 'Mois', dettes: 'Dettes', reglages: 'Gérer' }[t]) + `<span class="date">${TODAY.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}</span>`;
  if (!welcome) ensureBanques();
  $('#view').innerHTML = welcome ? vBienvenue() : t === 'reglages' ? vReglages() : t === 'dettes' ? vDettes() : withBank(() => bankChips() + (t === 'accueil' ? vAccueil() : t === 'echeances' ? vEcheances() : vMois()));
  if (t === 'echeances') renderSearch();
  $('.tabs').hidden = welcome; $('#gear').hidden = welcome;
  document.querySelectorAll('.tab, #gear').forEach(b => { if (b.dataset.act === 'tab:' + t) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  const n = welcome ? 0 : allAlerts().filter(a => a.lvl === 'danger' || a.lvl === 'warn').length;
  const bc = $('#bellc'); bc.textContent = n; bc.hidden = !n;
}
let tt;
function toast(msg, undo) {
  const el = $('#toast');
  el.innerHTML = esc(msg) + (undo ? ` <button class="undo" data-act="${esc(undo)}">Annuler</button>` : '');
  el.hidden = false; clearTimeout(tt); tt = setTimeout(() => { el.hidden = true; }, undo ? 6000 : 3400);
}
function go(tab) { S.ui.tab = tab; closeSheet(); render(); window.scrollTo(0, 0); }

/* ---------- Actions ---------- */
const sensAmt = (sens, m) => (sens === 'emis' || sens === 'sortie') ? -m : m;
async function onClick(ev) {
  const t = ev.target.closest('[data-act]'); if (!t) return;
  const act = t.dataset.act; const i = act.indexOf(':');
  const a = i < 0 ? act : act.slice(0, i), arg = i < 0 ? '' : act.slice(i + 1);
  if (a === 'close-scrim') { if (ev.target === t) closeSheet(); return; }
  switch (a) {
    case 'tab': go(arg); break;
    case 'close': closeSheet(); break;
    case 'period': S.ui.period = arg; render(); break;
    case 'filtre': S.ui.filtre = arg; render(); break;
    case 'new-effet': formEffet(null, parseKey(arg)); break;
    case 'mois': S.ui.mois = Math.max(firstMonth(S), Math.min(11, S.ui.mois + Number(arg))); render(); break;
    case 'mois-go': S.ui.mois = Number(arg); S.ui.moisView = 'un'; go('mois'); break;
    case 'moisview': S.ui.moisView = arg; render(); break;
    case 'mdet': { const [m, ty] = arg.split(':'); sheetMoisDetail(Number(m), ty); break; }
    case 'alertes': sheetAlertes(); break;
    case 'chart': closeSheet(); if (S.ui.tab !== 'accueil') go('accueil'); setTimeout(() => { const c = $('#chart'); if (c) c.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, 30); break;
    case 'effet': sheetEffet(arg); break;
    case 'rec': sheetRec(arg); break;
    case 'rec-histo': sheetRecHisto(arg); break;
    case 'dep': sheetDep(arg); break;
    case 'dette': sheetDette(arg); break;
    case 'dpay': { const [f, id] = arg.split(':'); if (f === 'effet') formEffet(null, null, { dette: id }); else if (f === 'echeancier') formEcheancier({ dette: id }); else if (f === 'recurrent') formRecurrent(null, { dette: id }); else formDepense({ dette: id }); break; }
    case 'ask-del-dette': { const n = S.effets.filter(e => e.detteId === arg).length + S.deps.filter(x => x.detteId === arg).length + Object.values(S.occ).filter(o => o.detteId === arg && o.statut === 'debite').length;
      const nr = S.recs.filter(r => r.detteId === arg && r.actif).length;
      confirmBox('Supprimer cette dette ?' + (n ? (n > 1 ? ` Les ${n} paiements liés restent enregistrés, sans lien.` : ' Le paiement lié reste enregistré, sans lien.') + ' Le solde ne change pas.' : '') + (nr ? ' Le récurrent lié continue : arrêtez-le si besoin.' : ''), 'del-dette:' + arg, 'Supprimer'); break; }
    case 'del-dette': {
      const linked = S.effets.filter(e => e.detteId === arg).map(e => ['effets', e]).concat(S.deps.filter(x => x.detteId === arg).map(x => ['depenses', x]),
        S.recs.filter(r => r.detteId === arg).map(r => ['recurrents', r]), Object.values(S.occ).filter(o => o.detteId === arg).map(o => ['occurrences', o]));
      for (const [st, o] of linked) { o.detteId = null; await persist(store.save(st, o)); }
      S.dettes = S.dettes.filter(d => d.id !== arg); persist(store.remove('dettes', arg)); closeSheet(); render(); toast('Dette supprimée.'); break;
    }
    case 'ajouter': sheetAjouter(); break;
    case 'form': { const j = arg.indexOf(':'); const f = j < 0 ? arg : arg.slice(0, j), id = j < 0 ? null : arg.slice(j + 1); ({ effet: formEffet, recurrent: formRecurrent, depense: formDepense, echeancier: formEcheancier, dette: formDette })[f](id); break; }
    case 'qdep': {
      const [c, m, e, dt, bq, ...n] = arg.split('|'); const montant = Number(m), espece = e === '1', note = decodeURIComponent(n.join('|'));
      const x = { id: uid(), date: TODAY, cat: S.cats.some(k => k.id === c) ? c : 'div', montant, note, espece, detteId: getDette(dt) ? dt : null, banque: espece ? null : bankId(S, { banque: bq }), creeLe: Date.now() };
      S.deps.push(x); if (espece) S.compte.especes = esp() - montant; else addBank(x.banque, -montant); saveCompte();
      await store.save('depenses', x); closeSheet(); render(); toast(depLabel(x) + ' : ' + money(montant) + (espece ? ' (espèces)' : '') + ' ajouté.', 'del-dep:' + x.id); break;
    }
    case 'banque': S.ui.banque = arg === 'all' ? null : arg; if (S.ui.tab === 'reglages') S.ui.tab = 'accueil'; closeSheet(); render(); window.scrollTo(0, 0); break;
    case 'bank': sheetBank(arg); break;
    case 'rec-banks': sheetRecBanks(); break;
    case 'rec-banks-ok': S.recs.filter(r => r.actif && !r.espece && !r.banque).forEach(r => { r.banque = bankId(S, r); persist(store.save('recurrents', r)); }); closeSheet(); render(); toast('Comptes des récurrents enregistrés.'); break;
    case 'copy-rib': { const b = bank(arg); try { await navigator.clipboard.writeText(b.rib); toast('RIB copié.'); } catch { toast('Copie impossible. RIB : ' + b.rib); } break; }
    case 'ask-del-bank': { const b = bank(arg), to = B().find(x => x.id !== arg); const n = S.effets.filter(e => isOpen(e) && bankId(S, e) === arg).length + S.recs.filter(r => r.actif && bankId(S, r) === arg).length;
      confirmBox(`Supprimer ${b.nom} ? Son solde (${money(b.solde)}) sera retiré du total.` + (n ? ` Ses ${n} échéance(s) et récurrent(s) passeront sur ${to.nom}.` : ''), 'del-bank:' + arg, 'Supprimer'); break; }
    case 'del-bank': {
      const to = B().find(x => x.id !== arg).id;
      for (const L of [['effets', S.effets], ['recurrents', S.recs], ['depenses', S.deps], ['occurrences', Object.values(S.occ)]]) for (const x of L[1]) if (x.banque === arg) { x.banque = to; await store.save(L[0], x); }
      S.compte.banques = B().filter(b => b.id !== arg); syncSolde(); if (S.ui.banque === arg) S.ui.banque = null;
      saveCompte(); closeSheet(); render(); toast('Compte supprimé.'); break;
    }
    case 'simul': sheetSimul(); break;
    case 'lock': sheetLock(); break;
    case 'unlock-bio': lock.unlockBiometric().then(() => hideLock()).catch(e => showLock(BIO.echec + '. Réessayez ou utilisez le code. (' + (e && e.name || 'Erreur') + ')')); break;
    case 'lock-bio': { const p = lock.addBiometric(); t.disabled = true; t.textContent = BIO.court + '…'; const r = await p; render(); sheetLock(r.biometric ? { text: BIO.active } : { text: r.error, err: true }); break; }
    case 'simul-create': { const v = simulValues(); formEffet(null, v.date, { montant: v.montant, type: v.type, banque: v.banque }); break; }
    case 'dup-ok': { const f = t.closest('form'); f.dataset.dupok = '1'; f.requestSubmit(); break; }
    case 'search-clear': S.ui.q = ''; render(); break;
    case 'recaler': sheetRecaler(); break;
    case 'cat': sheetCat(arg); break;
    case 'backup': sheetBackup(); break;
    case 'restore': sheetRestore(); break;
    case 'restore-pick': confirmBox('Remplacer toutes les données de ce téléphone par cette sauvegarde ?' + (S.compte ? ' Une copie des données actuelles est gardée.' : ''), 'restore-do:' + arg, 'Restaurer'); break;
    case 'ask-undo-import': confirmBox(`Remplacer les données actuelles par celles d’avant le ${fdt(AV.at)} ? Les données actuelles seront gardées en copie.`, 'undo-import', 'Revenir'); break;
    case 'undo-import':
      try { await backup.undoImport(); await reloadData(); backup.schedule(1000); go('accueil'); toast('Données d’avant rétablies.'); }
      catch (e) { sheetBackup({ text: 'Retour impossible : ' + e.message, err: true }); }
      break;
    case 'restore-do': {
      openSheet('Restaurer', '<div class="msg">Restauration en cours…</div>');
      try { const r = await backup.restore(arg); await reloadData(); go('accueil'); toast('Données restaurées' + (r.missing ? ` (${r.missing} photo(s) introuvable(s))` : '') + '.'); }
      catch (e) { sheetBackup({ text: 'Restauration impossible : ' + e.message, err: true }); }
      break;
    }
    case 'bk-now': case 'bk-replace': {
      if (!navigator.onLine) { sheetBackup({ text: 'Pas de connexion internet : la sauvegarde partira dès le retour du réseau.', err: true }); break; }
      t.disabled = true; t.textContent = 'Sauvegarde…';
      const r = await backup.run({ replace: a === 'bk-replace' });
      if (r === 'reconnexion') { sheetBackup({ text: 'Connexion à ' + cloud.name() + ' expirée : reconnexion…' }); autoReconnect(true); break; }
      BS = await backup.state(); render();
      sheetBackup(BS.lastError ? { text: BS.lastError, err: true } : { text: a === 'bk-replace' ? 'Sauvegarde ' + cloud.name() + ' remplacée par les données de ce téléphone.' : 'Sauvegardé sur ' + cloud.name() + '.' }); break; }
    case 'bk-export': try { await shareFile(await backup.exportFile(), RANGER.okSecours); } catch (e) { toast('Export impossible : ' + e.message); } break;
    case 'xlsx': try { await shareFile(excelFile(), RANGER.okExcel); } catch (e) { toast('Export impossible : ' + e.message); } break;
    case 'cal-effet': { const e = S.effets.find(x => x.id === arg); sheetCal([effetEvent(e)], `${typeL(e)} ${e.tiers}`, 'Échéance du ' + fD(e.date) + '.'); break; }
    case 'cal-rec': { const r = S.recs.find(x => x.id === arg); const nx = occurrences(r, TODAY, D(400))[0]; if (!nx) { toast('Aucune échéance à venir pour ce récurrent.'); break; }
      sheetCal([{ uid: 'rec-' + r.id, date: nx, rrule: rruleFor(r), title: `${r.libelle} : ${money(r.montant)}${r.estime ? ' (estimé)' : ''}`, description: freqL(r) + '. Ajouté par Trésorerie Perso.' }], r.libelle, 'Un événement répété (' + freqL(r).toLowerCase() + ').'); break; }
    case 'cal-all': { const L = S.effets.filter(e => isOpen(e) && e.date >= TODAY).sort((a, b) => a.date - b.date);
      if (!L.length) { toast('Aucun chèque ni LCN à venir.'); break; }
      sheetCal(L.map(effetEvent), L.length + ' échéance' + (L.length > 1 ? 's' : ''), `${L.length} chèque(s) et LCN à venir. Les récurrents s’ajoutent un par un depuis leur fiche.`); break; }
    case 'cal-share': try { await shareFile(new File([pendingIcs], 'rappels-tresorerie.ics', { type: 'text/calendar' }), ANDROID ? 'Choisissez votre agenda dans la liste.' : 'Choisissez Calendrier dans la liste.'); } catch (e) { toast(e.message); } break;
    case 'pm': { const i = t.parentElement.querySelector('input'); const v = i.value.trim();
      i.value = /^[-−]/.test(v) ? v.replace(/^[-−]\s*/, '') : '-' + v; i.classList.toggle('neg', i.value.startsWith('-')); i.focus(); break; }
    case 'confirm-cancel': { const b = t.closest('#confirm'); if (b) b.innerHTML = ''; break; }
    case 'debite': { const e = S.effets.find(x => x.id === arg); if (!e || !isOpen(e)) { closeSheet(); render(); break; } e.statut = 'debite'; e.dateStatut = TODAY; addBank(bankId(S, e), sensAmt(e.sens, e.montant)); persist(store.save('effets', e)); saveCompte(); closeSheet(); render(); toast((e.sens === 'recu' ? 'Encaissé' : 'Débité') + ' : ' + money(e.montant) + ' · ' + e.tiers + '.', 'rouvrir:' + e.id); break; }
    case 'rejete': { const e = S.effets.find(x => x.id === arg); e.statut = 'rejete'; e.dateStatut = TODAY; persist(store.save('effets', e)); closeSheet(); render(); toast('Marqué rejeté. Il ne compte plus dans les prévisions.'); break; }
    case 'rouvrir': { const e = S.effets.find(x => x.id === arg); if (e.statut === 'debite') { addBank(bankId(S, e), -sensAmt(e.sens, e.montant)); saveCompte(); } e.statut = 'avenir'; e.dateStatut = null; persist(store.save('effets', e)); closeSheet(); $('#toast').hidden = true; render(); toast('Remis à venir.'); break; }
    case 'reporter': $('#reportbox').innerHTML = `<form data-form="reporter" data-id="${esc(arg)}"><label class="field"><span>Nouvelle échéance</span><input id="rp-date" name="date" type="date" value="${key(D(15))}" required></label><button class="btn primary" type="submit">Reporter</button></form>`; break;
    case 'ask-del-effet': confirmBox('Supprimer définitivement cet effet ? Le solde ne change pas.', 'del-effet:' + arg, 'Supprimer'); break;
    case 'del-effet': { const e = S.effets.find(x => x.id === arg); S.effets = S.effets.filter(x => x.id !== arg); persist(store.remove('effets', arg)); if (e && e.photoId) persist(store.removePhoto(e.photoId)); closeSheet(); render(); toast('Effet supprimé.'); break; }
    case 'regle': { const r = recOf(arg); if (!r || occDone(S.occ[arg])) break; const o = S.occ[arg]; await reglerOcc(r, arg, o && o.montant != null ? o.montant : r.montant); closeSheet(); render(); break; }
    case 'ask-annuler-regl': { const o = S.occ[arg], r = recOf(arg); if (!o || !r) break;
      confirmBox(`Annuler ce paiement ? ${money(o.montant != null ? o.montant : r.montant)} ${r.sens === 'sortie' ? 'sera remis' : 'sera retiré'} ${o.espece ? 'dans vos espèces' : 'sur ' + (multi() ? bankName({ banque: o.banque || r.banque }) : 'la banque')}, et l’échéance redevient à payer.`, 'annuler-regl:' + arg, 'Annuler le paiement'); break; }
    case 'annuler-regl': {
      const o = S.occ[arg], r = recOf(arg); if (!o || o.statut !== 'debite' || !r) break;
      potAdd(o, -sensAmt(r.sens, o.montant != null ? o.montant : r.montant), r); saveCompte();
      const n = { id: arg, statut: 'prevu' }; if (o.montant != null && o.montant !== r.montant) n.montant = o.montant; if (occDate(arg) < TODAY) n.rouvert = true;
      S.occ[arg] = n; await persist(store.save('occurrences', n)); closeSheet(); $('#toast').hidden = true; render(); toast('Paiement annulé : l’échéance est de nouveau à payer.'); break;
    }
    case 'ignorer': { const r = recOf(arg); if (!r || occDone(S.occ[arg])) break; const past = occDate(arg) < TODAY;
      S.occ[arg] = { id: arg, statut: 'annule' }; await persist(store.save('occurrences', S.occ[arg])); closeSheet(); render();
      toast(past ? r.libelle + ' : échéance ignorée.' : r.libelle + ' : échéance du ' + fD(occDate(arg)) + ' sautée.', 'retablir:' + arg); break; }
    case 'retablir': { const o = S.occ[arg]; if (!o || o.statut !== 'annule') break;
      S.occ[arg] = { id: arg, statut: 'prevu' }; if (occDate(arg) < TODAY) S.occ[arg].rouvert = true;
      await persist(store.save('occurrences', S.occ[arg])); closeSheet(); $('#toast').hidden = true; render(); toast('Échéance rétablie.'); break; }
    case 'fin-dette': { const fi = $('#r-fin'); if (fi) { fi.value = arg; fi.classList.add('filled'); fi.closest('form').dataset.ajusteFin = '1'; const h = $('#r-fin-info'); if (h) h.textContent = finHint(); detteHint(); } break; }
    case 'ask-stop-rec': { const r = S.recs.find(x => x.id === arg), nl = r ? lateRecs({ ...S, recs: [r] }).length : 0;
      confirmBox('Arrêter ce récurrent ? Il disparaît des prévisions. Les statistiques des mois passés le gardent.' + (nl ? ` ${nl > 1 ? 'Ses ' + nl + ' échéances en retard restent' : 'Son échéance en retard reste'} à payer ou à ignorer.` : ''), 'stop-rec:' + arg, 'Arrêter'); break; }
    case 'stop-rec': { const r = S.recs.find(x => x.id === arg); r.fin = addDaysSafe(TODAY, -1); r.actif = false; persist(store.save('recurrents', r)); closeSheet(); render(); toast(r.libelle + ' arrêté.'); break; }
    case 'ask-del-dep': confirmBox('Supprimer cette dépense ? Le montant sera rajouté ' + (S.deps.find(d => d.id === arg)?.espece ? 'à vos espèces.' : 'à la banque.'), 'del-dep:' + arg, 'Supprimer'); break;
    case 'del-dep': { const x = S.deps.find(d => d.id === arg); S.deps = S.deps.filter(d => d.id !== arg); if (x.espece) S.compte.especes = esp() + x.montant; else addBank(bankId(S, x), x.montant); saveCompte(); persist(store.remove('depenses', arg)); closeSheet(); render(); toast('Dépense supprimée.'); break; }
    case 'mouvement': sheetMouvement(); break;
    case 'ask-del-cat': confirmBox('Supprimer cette catégorie ?', 'del-cat:' + arg, 'Supprimer'); break;
    case 'del-cat': S.cats = S.cats.filter(c => c.id !== arg); persist(store.remove('categories', arg)); closeSheet(); render(); toast('Catégorie supprimée.'); break;
    case 'ocr': sheetOcr(); break;
    case 'ocr-read': if (arg === 'ticket') readTicketNow(); else readChequeNow(); break;
    case 'ocr-auto': ocr.setAutoRead(!ocr.autoRead()); sheetOcr({ text: ocr.autoRead() ? 'Les photos seront lues dès qu’elles sont prises.' : 'Un bouton « Lire avec Claude » apparaîtra sous chaque photo : vous choisissez.' }); render(); break;
    case 'ocr-del': ocr.setKey(''); sheetOcr({ text: 'Clé retirée de ce téléphone.' }); render(); break;
    case 'ocr-test': t.disabled = true; t.textContent = 'Test…'; try { await ocr.testKey(); sheetOcr({ text: 'La clé fonctionne. La lecture automatique est active.' }); } catch (e) { sheetOcr({ text: e.message, err: true }); } break;
    case 'cloud-login': if (cloud.isConfigured(arg)) cloud.login(arg); break;
    case 'cloud-pick': openSheet('Restaurer', `<div class="stack" style="gap:12px">${connectHtml()}</div>`); break;
    case 'cloud-change': case 'cloud-logout': { const n = cloud.name(); cloud.logout(); log(true, 'Déconnexion de ' + n); BS = await backup.state(); render(); sheetBackup(); break; }
    case 'import-confirm': {
      const f = pendingImport; pendingImport = null; if (!f) break;
      try { await backup.importFile(f); await reloadData(); backup.schedule(1000); go('accueil'); toast('Fichier importé.'); }
      catch (e) { sheetBackup({ text: 'Import impossible : ' + e.message, err: true }); }
      break;
    }
  }
}
const addDaysSafe = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
/* ---------- Échéances des récurrents ---------- */
const recOf = k => S.recs.find(r => r.id === k.slice(0, k.indexOf('|'))) || null;
const occDate = k => parseKey(k.slice(k.indexOf('|') + 1));
// Ajoute un montant là où l'échéance a été réglée : espèces, ou la banque notée au règlement (sinon celle du récurrent).
function potAdd(o, amt, r) { if (o.espece) S.compte.especes = esp() + amt; else addBank(o.banque || bankId(S, r), amt); }
// Règle une échéance : le montant sort (ou entre) de la banque ou des espèces, et compte pour la dette du récurrent.
// via : 'esp' ou l'identifiant d'une banque (sinon l'habitude du récurrent). retenir : en faire la nouvelle habitude.
async function reglerOcc(r, k, montant, via, retenir) {
  const prevD = getDette(r.detteId), avant = prevD ? detteInfo(S, prevD).solde : true;
  const espece = via ? via === 'esp' : !!r.espece, banque = espece ? null : via ? bankId(S, { banque: via }) : bankId(S, r);
  const o = { id: k, statut: 'debite', montant, auto: false, confirme: true, espece, banque, detteId: prevD ? prevD.id : null, regleLe: key(TODAY) };
  S.occ[k] = o; potAdd(o, sensAmt(r.sens, montant), r);
  const saves = [persist(store.save('occurrences', o)), saveCompte()];
  let note = '';
  if (retenir && (espece !== !!r.espece || (!espece && banque !== bankId(S, r)))) {
    r.espece = espece; if (espece) r.auto = false; else r.banque = banque;
    saves.push(persist(store.save('recurrents', r))); note = ' Retenu pour les prochaines fois.';
  }
  await Promise.all(saves);
  const solde = prevD && !avant && detteInfo(S, prevD).solde;
  const how = espece ? ' en espèces' : multi() ? ' (' + bankName({ banque }) + ')' : '';
  toast(r.libelle + ' : ' + money(montant) + (r.sens === 'sortie' ? (r.auto === false || espece ? ' payé' : ' prélevé') : ' reçu') + how + '.' + (solde ? ' Dette ' + prevD.creancier + ' soldée.' : '') + note, 'annuler-regl:' + k);
}

async function onSubmit(ev) {
  ev.preventDefault();
  const f = ev.target, fd = new FormData(f), k = f.dataset.form;
  const num = n => Math.abs(toNumber(fd.get(n)));
  const btn = f.querySelector('[type=submit]'); if (btn) btn.disabled = true;
  try {
    if (k === 'effet') {
      const m = num('montant'); if (!m) throw new Error('Indiquez un montant.');
      const id = f.dataset.id; const prev = id ? S.effets.find(x => x.id === id) : null;
      const numero = String(fd.get('numero') || '').trim(), dup = dupOf(numero, fd.get('type'), id, formBank(fd));
      if (dup && f.dataset.dupok !== '1') {
        $('#dup-warn').innerHTML = `<div class="confirmbox" style="background:var(--warn-soft)"><span>${dup.type === 'lcn' ? 'La LCN' : 'Le chèque'} n° ${esc(numero)} existe déjà : ${esc(dup.tiers)}, ${money(dup.montant)}, échéance ${fD(dup.date)}. Enregistrer quand même ?</span><button class="btn" type="button" data-act="dup-ok">Oui, enregistrer</button></div>`;
        $('#dup-warn').scrollIntoView({ block: 'center' }); if (btn) btn.disabled = false; return;
      }
      const e = prev || { id: uid(), statut: 'avenir', creeLe: Date.now() };
      const oldBank = prev ? bankId(S, prev) : null, newBank = formBank(fd);
      if (prev && prev.statut === 'debite' && oldBank !== newBank) { addBank(oldBank, -sensAmt(prev.sens, prev.montant)); addBank(newBank, sensAmt(prev.sens, prev.montant)); saveCompte(); }
      e.banque = newBank;
      Object.assign(e, { type: fd.get('type'), sens: fd.get('sens'), montant: m, date: parseKey(fd.get('date')), tiers: String(fd.get('tiers')).trim(), numero: String(fd.get('numero') || '').trim(), note: String(fd.get('note') || '').trim(), detteId: fd.get('sens') === 'emis' ? detteChoisie(fd) : null });
      const file = $('#f-photo').files[0];
      if (file) {
        const blob = pendingPhoto || await compress(file); pendingPhoto = null; ocrRun++;
        const old = e.photoId, pid = uid(); await store.savePhoto(pid, blob); e.photoId = pid; // nouvel identifiant : la sauvegarde en ligne envoie la nouvelle image
        if (old) { persist(store.removePhoto(old)); if (photoUrls[old]) { URL.revokeObjectURL(photoUrls[old]); delete photoUrls[old]; } }
      }
      if (!prev) S.effets.push(e);
      await store.save('effets', e); closeSheet(); render(); toast(prev ? 'Modifié.' : 'Enregistré. ' + (e.sens === 'emis' ? 'À prévoir ' : 'À recevoir ') + fRel(e.date).replace(/\.$/, '') + '.');
      if (f.dataset.back) sheetDette(e.detteId || f.dataset.back);
    }
    if (k === 'recurrent') {
      const m = num('montant'); if (!m) throw new Error('Indiquez un montant.');
      const d = parseKey(fd.get('date'));
      const id = f.dataset.id; const prev = id ? S.recs.find(x => x.id === id) : null;
      const fin = fd.get('fin') ? parseKey(fd.get('fin')) : null;
      if (fin && fin < d) throw new Error('La dernière échéance doit être après la prochaine date.');
      const espece = !!fd.get('espece'), sens = fd.get('sens'), freq = fd.get('freq');
      const champs = { libelle: String(fd.get('libelle')).trim(), cat: fd.get('cat') || 'div', montant: m, sens, freq, fin, estime: fd.get('estime') === '1',
        espece, auto: !espece && !!fd.get('auto'), banque: espece ? null : formBank(fd), detteId: sens === 'sortie' ? detteChoisie(fd) : null };
      let r = prev, msg = prev ? 'Récurrent modifié.' : 'Récurrent ajouté. Il apparaît dans vos échéances.';
      if (!prev) { r = { id: uid(), actif: true, creeLe: Date.now(), ...champs, start: d, jour: d.getDate() }; S.recs.push(r); }
      else {
        // Même calendrier : la date de départ ne bouge pas, l'historique des mois passés reste juste.
        const meme = prev.freq === freq && occurrences({ ...prev, fin: null }, d, d).length === 1;
        const histo = occurrences(prev, prev.start, D(-1)).length > 0;
        if (meme || !histo) Object.assign(prev, champs, meme ? {} : { start: d, jour: d.getDate() });
        else {
          // Nouveau calendrier : l'ancien s'arrête la veille et un nouveau récurrent prend le relais.
          const stop = addDays(d < TODAY ? d : TODAY, -1);
          prev.fin = prev.fin && prev.fin < stop ? prev.fin : stop; prev.actif = false;
          await store.save('recurrents', prev);
          r = { ...prev, ...champs, id: uid(), actif: true, creeLe: Date.now(), start: d, jour: d.getDate() }; S.recs.push(r);
          msg = 'Récurrent modifié. Nouveau calendrier à partir du ' + fD(d) + ' ; les mois passés gardent l’ancien.';
        }
      }
      r.actif = !r.fin || r.fin >= TODAY;
      // Remboursement créé avec « Arrêter après la dernière » : la dernière échéance ne dépasse pas le reste de la dette.
      const dt = getDette(r.detteId);
      if (!prev && dt && r.fin && f.dataset.ajusteFin === '1') {
        const L = occurrences(r, r.start, r.fin), reste = detteInfo(S, dt).reste, der = r2(reste - (L.length - 1) * r.montant);
        if (L.length && der > 0 && der < r.montant) { const k2 = occKey(r, L[L.length - 1]); S.occ[k2] = { id: k2, statut: 'prevu', montant: der }; await store.save('occurrences', S.occ[k2]); msg += ' Dernière échéance ajustée à ' + money(der) + '.'; }
      }
      await store.save('recurrents', r); closeSheet(); render(); toast(msg);
      if (f.dataset.back) sheetDette(r.detteId || f.dataset.back);
    }
    if (k === 'depense') {
      const m = num('montant'); if (!m) throw new Error('Indiquez un montant.');
      const esp = !!fd.get('espece');
      const x = { id: uid(), date: parseKey(fd.get('date')), cat: fd.get('cat') || 'div', montant: m, note: String(fd.get('note') || '').trim(), espece: esp, detteId: detteChoisie(fd), banque: esp ? null : formBank(fd), creeLe: Date.now() };
      S.deps.push(x); if (esp) S.compte.especes = (S.compte.especes || 0) - m; else addBank(x.banque, -m); saveCompte();
      await store.save('depenses', x); closeSheet(); render(); toast('Dépense ajoutée : ' + money(m) + (esp ? '. Déduite des espèces.' : '. Déduite de la banque.'));
      if (f.dataset.back) sheetDette(x.detteId || f.dataset.back);
    }
    if (k === 'recaler') {
      const first = !S.compte;
      const prevEsp = first ? null : esp(), newEsp = toNumber(fd.get('especes'));
      S.compte = { ...(S.compte || { creeLe: Date.now(), autoDepuis: TODAY, retardDepuis: TODAY }), especes: newEsp, recalage: TODAY };
      if (first) S.compte.banques = [{ id: uid(), nom: String(fd.get('nom') || '').trim() || 'Banque principale', rib: '', solde: toNumber(fd.get('solde')), recalage: key(TODAY) }];
      else { ensureBanques(); B().forEach(b => { const v = fd.get('solde-' + b.id); if (v != null) { b.solde = toNumber(v); b.recalage = key(TODAY); } }); }
      syncSolde();
      if (first || newEsp !== prevEsp) S.compte.recalageEsp = TODAY;
      // Cochés « déjà sur le relevé » : réglés sans toucher au solde saisi.
      for (const k2 of fd.getAll('deja')) { const r = recOf(k2); if (!r || occDone(S.occ[k2])) continue;
        const o = S.occ[k2]; S.occ[k2] = { id: k2, statut: 'debite', montant: o && o.montant != null ? o.montant : r.montant, auto: true, espece: false, banque: bankId(S, r), detteId: getDette(r.detteId) ? r.detteId : null };
        await store.save('occurrences', S.occ[k2]); }
      await store.save('meta', { id: 'compte', ...S.compte }); closeSheet(); render(); toast(first ? 'C’est parti. Ajoutez vos échéances avec +.' : 'Soldes mis à jour. Les prévisions suivent.');
    }
    if (k === 'bank') {
      ensureBanques();
      const id = f.dataset.id, prev = id ? bank(id) : null, nom = String(fd.get('nom') || '').trim();
      if (!nom) throw new Error('Indiquez l’intitulé du compte.');
      const solde = toNumber(fd.get('solde')), rib = String(fd.get('rib') || '').trim();
      const ribN = rib.replace(/\s/g, '');
      if (ribN && !/^\d{24}$/.test(ribN) && f.dataset.ribok !== '1') { f.dataset.ribok = '1'; throw new Error('Un RIB marocain compte 24 chiffres. Vérifiez-le, ou touchez Enregistrer à nouveau pour le garder tel quel.'); }
      if (prev) { if (prev.solde !== solde) prev.recalage = key(TODAY); Object.assign(prev, { nom, rib, solde }); }
      else S.compte.banques.push({ id: uid(), nom, rib, solde, recalage: key(TODAY) });
      syncSolde(); await store.save('meta', { id: 'compte', ...S.compte }); closeSheet(); render();
      toast(prev ? 'Compte modifié.' : nom + ' ajouté. Choisissez la banque sur vos chèques et LCN.');
    }
    if (k === 'mouvement') {
      const m = num('montant'); if (!m) throw new Error('Indiquez un montant.');
      const sens = fd.get('sens'), bid = formBank(fd);
      if (sens === 'virement') {
        const to = bankId(S, { banque: fd.get('vers') }); if (to === bid) throw new Error('Choisissez deux banques différentes.');
        addBank(bid, -m); addBank(to, m);
        await store.save('meta', { id: 'compte', ...S.compte }); closeSheet(); render();
        toast('Virement de ' + money(m) + ' : ' + bank(bid).nom + ' → ' + bank(to).nom + '.');
      } else {
        const depot = sens === 'depot';
        addBank(bid, depot ? m : -m); S.compte.especes = esp() + (depot ? -m : m);
        await store.save('meta', { id: 'compte', ...S.compte }); closeSheet(); render();
        const b = bank(bid);
        toast((depot ? 'Dépôt de ' : 'Retrait de ') + money(m) + '. ' + (b ? b.nom : 'Banque') + ' : ' + money(b ? b.solde : S.compte.solde) + ' · Espèces : ' + money(esp()) + '.');
      }
    }
    if (k === 'reporter') { const e = S.effets.find(x => x.id === f.dataset.id); e.date = parseKey(fd.get('date')); e.statut = 'reporte'; await store.save('effets', e); closeSheet(); render(); toast('Reporté au ' + fD(e.date) + '.'); }
    if (k === 'unlock') { if (await lock.checkPin(String(fd.get('pin')))) hideLock(); else showLock('Code incorrect.'); return; }
    if (k === 'lock-on') {
      const a = String(fd.get('pin')), b = String(fd.get('pin2'));
      if (!/^\d{4,8}$/.test(a)) throw new Error('Le code doit faire 4 à 8 chiffres.');
      if (a !== b) throw new Error('Les deux codes sont différents.');
      const r = await lock.setup(a); render();
      sheetLock(r.biometric ? { text: 'Verrouillage activé ' + BIO.avec + ' et le code.' } : { text: 'Verrouillage activé avec le code seulement. ' + r.error, err: true });
    }
    if (k === 'lock-off') { if (await lock.checkPin(String(fd.get('pin')))) { lock.disable(); render(); sheetLock({ text: 'Verrouillage désactivé.' }); } else throw new Error('Code incorrect.'); }
    if (k === 'regler') {
      // Deux boutons : régler l'échéance, ou seulement ajuster son montant (touche Entrée = premier bouton).
      const k2 = f.dataset.k, r = recOf(k2), v = num('montant'); if (!r) throw new Error('Récurrent introuvable.');
      if (!v) throw new Error('Indiquez un montant.');
      const what = (ev.submitter && ev.submitter.value) || (f.querySelector('[type=submit]') || {}).value;
      if (what === 'ajuster') {
        const o = S.occ[k2];
        S.occ[k2] = { ...(o || {}), id: k2, statut: (o && o.statut) || 'prevu', montant: v };
        await store.save('occurrences', S.occ[k2]); closeSheet(); render(); toast('Montant ajusté pour cette échéance : ' + money(v) + '.');
      } else if (!occDone(S.occ[k2])) { await reglerOcc(r, k2, v, fd.get('via') || undefined, fd.get('retenir') === 'on'); closeSheet(); render(); }
    }
    if (k === 'echeancier') {
      const L = echeancierItems(new FormData(f)); if (!L.length) throw new Error('Indiquez un montant et un nombre d’échéances.');
      const dups = L.filter(x => dupOf(x.numero, x.type, null, x.banque));
      if (dups.length && f.dataset.dupok !== '1') {
        $('#dup-warn').innerHTML = `<div class="confirmbox" style="background:var(--warn-soft)"><span>${dups.length} numéro(s) existent déjà (${esc(dups.map(x => x.numero).join(', '))}). Enregistrer quand même ?</span><button class="btn" type="button" data-act="dup-ok">Oui, enregistrer</button></div>`;
        if (btn) btn.disabled = false; return;
      }
      const did = fd.get('sens') === 'emis' ? detteChoisie(fd) : null;
      for (const x of L) { const e = { id: uid(), statut: 'avenir', creeLe: Date.now(), ...x, detteId: did }; S.effets.push(e); await store.save('effets', e); }
      closeSheet(); render(); toast(L.length + ' ' + (L[0].type === 'lcn' ? 'LCN enregistrées' : 'chèques enregistrés') + ' : ' + money(L.reduce((t, x) => t + x.montant, 0)) + '.');
      if (f.dataset.back) sheetDette(did || f.dataset.back);
    }
    if (k === 'budget') {
      const c = cat(f.dataset.id); c.budget = num('budget') || null;
      await store.save('categories', c); closeSheet(); render(); toast(c.budget ? 'Budget ' + c.nom + ' : ' + money(c.budget) + ' par mois.' : 'Budget retiré.');
    }
    if (k === 'confirm') {
      // Prélèvement automatique estimé : le montant réel corrige le solde et devient la prochaine estimation.
      const k2 = f.dataset.k, r = recOf(k2), v = num('reel'), o = S.occ[k2];
      if (!r || !o || o.statut !== 'debite') throw new Error('Échéance introuvable.');
      if (!v) throw new Error('Indiquez le montant réel.');
      const old = o.montant != null ? o.montant : r.montant; potAdd(o, sensAmt(r.sens, v) - sensAmt(r.sens, old), r); saveCompte();
      S.occ[k2] = { ...o, montant: v, confirme: true };
      if (r.estime) r.montant = v;
      await Promise.all([store.save('occurrences', S.occ[k2]), store.save('recurrents', r)]);
      closeSheet(); render(); toast('Montant confirmé : ' + money(v) + (r.estime ? '. Les prochaines estimations sont ajustées.' : '.'));
    }
    if (k === 'ocrkey') {
      const v = String(fd.get('key') || '').trim();
      if (!/^sk-ant-/.test(v)) throw new Error('Une clé API Claude commence par « sk-ant- ».');
      ocr.setKey(v); sheetOcr({ text: 'Clé enregistrée. Touchez « Tester la clé » pour vérifier.' }); render();
    }
    if (k === 'dette') {
      const m = num('montant'); if (!m) throw new Error('Indiquez le montant de la dette.');
      const nom = String(fd.get('creancier') || '').trim(); if (!nom) throw new Error('Indiquez envers qui.');
      const prev = getDette(f.dataset.id), d = prev || { id: uid(), creeLe: Date.now() };
      Object.assign(d, { creancier: nom, montant: m, date: fd.get('date') ? parseKey(fd.get('date')) : TODAY, note: String(fd.get('note') || '').trim() });
      if (!prev) S.dettes.push(d);
      await store.save('dettes', d); render(); sheetDette(d.id);
      toast(prev ? 'Dette modifiée.' : 'Dette ajoutée. Liez-y vos chèques, LCN et dépenses avec « Ajouter un paiement ».');
    }
    if (k === 'dep-dette') {
      const x = S.deps.find(d => d.id === f.dataset.id); x.detteId = detteChoisie(fd);
      await store.save('depenses', x); render(); sheetDep(x.id);
      toast(x.detteId ? 'Dépense liée à la dette : ' + getDette(x.detteId).creancier + '.' : 'Dépense sans lien avec une dette.');
    }
    if (k === 'cat') {
      const id = f.dataset.id; let c;
      if (id === 'new') { c = { id: uid(), nom: String(fd.get('nom')).trim(), c: fd.get('c'), ordre: S.cats.length }; S.cats.push(c); }
      else { c = cat(id); c.nom = String(fd.get('nom')).trim(); c.c = fd.get('c'); }
      c.budget = Math.abs(toNumber(fd.get('budget'))) || null;
      await store.save('categories', c); closeSheet(); render(); toast('Catégorie enregistrée.');
    }
  } catch (e) { toast(e.message); if (btn) btn.disabled = false; }
}
/* ---------- Photo et lecture automatique ---------- */
let pendingPhoto = null;   // photo compressée en attente d'enregistrement
let ocrRun = 0;            // ignore une lecture devenue obsolète (nouvelle photo, feuille fermée)
const setStatus = html => { const s = $('#ocr-status'); if (s) s.innerHTML = html; };
async function onPhoto(file) {
  const p = $('#f-prev'); p.src = URL.createObjectURL(file); p.hidden = false;
  const run = ++ocrRun;
  try { pendingPhoto = await compress(file); }
  catch (e) { pendingPhoto = null; setStatus(`<div class="msg err">${esc(e.message)}</div>`); return; }
  if (!ocr.hasKey()) return;
  if (!ocr.autoRead()) { setStatus('<button class="btn" type="button" data-act="ocr-read:cheque">Lire la photo avec Claude</button>'); return; }
  readChequeNow(run);
}
async function readChequeNow(run = ++ocrRun) {
  if (!pendingPhoto) return;
  setStatus('<div class="msg">Lecture du document…</div>');
  try {
    const r = await ocr.readCheque(pendingPhoto);
    if (run !== ocrRun || !$('#f-montant')) return;
    if (!r.lisible) { setStatus(`<div class="msg err">Document non reconnu. ${esc(r.remarque || 'Reprenez la photo, bien à plat et nette, ou saisissez les champs.')}</div>`); return; }
    fillEffet(r);
  } catch (e) {
    if (run === ocrRun) setStatus(`<div class="msg err">${esc(e.message)}</div>`);
  }
}
let pendingTicket = null;
async function onTicket(file) {
  const p = $('#d-prev'); p.src = URL.createObjectURL(file); p.hidden = false;
  const run = ++ocrRun;
  try { pendingTicket = await compress(file); }
  catch (e) { pendingTicket = null; setStatus(`<div class="msg err">${esc(e.message)}</div>`); return; }
  if (!ocr.autoRead()) { setStatus('<button class="btn" type="button" data-act="ocr-read:ticket">Lire le ticket avec Claude</button>'); return; }
  readTicketNow(run);
}
async function readTicketNow(run = ++ocrRun) {
  if (!pendingTicket) return;
  setStatus('<div class="msg">Lecture du ticket…</div>');
  try {
    const r = await ocr.readTicket(pendingTicket, S.cats.map(c => ({ id: c.id, nom: c.nom })));
    if (run !== ocrRun || !$('#d-montant')) return;
    if (!r.lisible) { setStatus(`<div class="msg err">Ticket non reconnu. ${esc(r.remarque || 'Reprenez la photo, bien à plat et nette, ou saisissez les champs.')}</div>`); return; }
    const filled = [];
    const set = (id, v, label) => { const el = $(id); if (el && v !== '' && v != null && v !== 0) { el.value = v; el.classList.add('filled'); filled.push(label); } };
    set('#d-montant', r.montant > 0 ? String(r.montant) : '', 'montant');
    if (/^\d{4}-\d{2}-\d{2}$/.test(r.date) && parseKey(r.date) <= TODAY) set('#d-date', r.date, 'date');
    set('#d-note', r.commercant, 'commerçant');
    const rb = document.querySelector(`form[data-form=depense] input[name=cat][value="${CSS.escape(r.categorie)}"]`); if (rb) { rb.checked = true; filled.push('catégorie (' + cat(r.categorie).nom + ')'); }
    const conf = { haute: 'Lecture sûre', moyenne: 'Lecture à vérifier', basse: 'Lecture incertaine' }[r.confiance] || 'Lecture à vérifier';
    setStatus(`<div class="msg ${r.confiance === 'basse' ? 'err' : ''}"><b>${conf}.</b> ${filled.length ? 'Rempli : ' + esc(filled.join(', ')) + '.' : 'Aucun champ lisible.'} Vérifiez avant d’enregistrer.${r.remarque ? '<br>' + esc(r.remarque) : ''}</div>`);
  } catch (e) { if (run === ocrRun) setStatus(`<div class="msg err">${esc(e.message)}</div>`); }
}
function fillEffet(r) {
  const filled = [];
  const set = (id, v, label) => { const el = $(id); if (el && v !== '' && v != null && v !== 0) { el.value = v; el.classList.add('filled'); filled.push(label); } };
  if (r.type === 'cheque' || r.type === 'lcn') { const rb = document.querySelector(`input[name=type][value=${r.type}]`); if (rb) rb.checked = true; }
  set('#f-montant', r.montant > 0 ? String(r.montant) : '', 'montant');
  if (/^\d{4}-\d{2}-\d{2}$/.test(r.date_echeance)) set('#f-date', r.date_echeance, 'échéance');
  set('#f-num', (r.numero || '').replace(/\D/g, ''), 'numéro');
  const recu = (document.querySelector('input[name=sens]:checked') || {}).value === 'recu';
  set('#f-tiers', recu ? (r.tireur || r.beneficiaire) : (r.beneficiaire || r.tireur), 'bénéficiaire');
  if (r.banque && !$('#f-note').value) set('#f-note', r.banque, 'banque');
  const conf = { haute: 'Lecture sûre', moyenne: 'Lecture à vérifier', basse: 'Lecture incertaine' }[r.confiance] || 'Lecture à vérifier';
  if (multi() && r.banque) {
    const nb = norm(r.banque), m = B().find(b => { const nn = norm(b.nom); return nb.includes(nn) || nn.includes(nb) || nn.split(/\s+/).some(w => w.length >= 3 && nb.includes(w)); });
    const sel = document.querySelector('form[data-form=effet] [name=banque]');
    if (m && sel) { sel.value = m.id; filled.push('banque (' + m.nom + ')'); }
  }
  const dn = $('#f-num').value, dt = (document.querySelector('input[name=type]:checked') || {}).value, du = dupOf(dn, dt, null, curBank($('form[data-form=effet]')));
  delete $('#f-num').dataset.auto; const nh = $('#num-hint'); if (nh) nh.remove();
  if (du) r.remarque = (r.remarque ? r.remarque + ' ' : '') + `Attention : le n° ${dn} est déjà enregistré (${du.tiers}, ${money(du.montant)}).`;
  setStatus(`<div class="msg ${r.confiance === 'basse' || du ? 'err' : ''}"><b>${conf}.</b> ${filled.length ? 'Rempli : ' + esc(filled.join(', ')) + '.' : 'Aucun champ lisible.'} Vérifiez avant d’enregistrer.${r.remarque ? '<br>' + esc(r.remarque) : ''}</div>`);
}
function onChange(ev) {
  if (ev.target.dataset && ev.target.dataset.recbank) { const r = S.recs.find(x => x.id === ev.target.dataset.recbank); if (r) { r.banque = ev.target.value; persist(store.save('recurrents', r)); render(); toast(r.libelle + ' : ' + bank(r.banque).nom + '.'); } }
  if (ev.target.id === 'f-photo' && ev.target.files && ev.target.files[0]) onPhoto(ev.target.files[0]);
  if (ev.target.id === 'd-photo' && ev.target.files && ev.target.files[0]) onTicket(ev.target.files[0]);
  if ((ev.target.name === 'type' || ev.target.name === 'banque') && ev.target.closest('form[data-form=effet]')) { const f = ev.target.closest('form'), n = $('#f-num'); if (n && (n.dataset.auto === '1' || !n.value)) { n.value = nextNumero(f.querySelector('[name=type]:checked').value, curBank(f)); n.dataset.auto = '1'; } }
  if (ev.target.id === 'r-esp') { const w = $('#r-bankwrap'); if (w) w.hidden = ev.target.checked; }
  if (ev.target.name === 'sens' && ev.target.closest('form[data-form=mouvement]')) { const v = $('#mv-vers'); if (v) v.hidden = ev.target.value !== 'virement'; }
  if (ev.target.closest && ev.target.closest('form[data-form=simul]')) renderSimul();
  if (ev.target.closest && ev.target.closest('form[data-form=echeancier]')) renderEcheancier();
  detteSync(ev);
  if (ev.target.id === 'imp-file' && ev.target.files && ev.target.files[0]) {
    pendingImport = ev.target.files[0]; ev.target.value = '';
    confirmBox(S.compte ? `Remplacer toutes les données de ce téléphone par le fichier « ${pendingImport.name} » ? Une copie des données actuelles est gardée.` : `Importer le fichier « ${pendingImport.name} » ?`, 'import-confirm', 'Importer');
  }
  if (ev.target.classList && ev.target.classList.contains('filled')) ev.target.classList.remove('filled');
}
function sheetOcr(msg) {
  const k = ocr.getKey();
  openSheet('Lecture automatique', `<div class="stack" style="gap:12px">
    ${msg ? `<div class="msg ${msg.err ? 'err' : ''}">${esc(msg.text)}</div>` : ''}
    <p class="note" style="margin:0">Quand vous photographiez un chèque, une LCN ou un ticket de caisse, l’IA Claude lit le montant, la date et les autres champs, et remplit le formulaire. La photo est envoyée à Anthropic pour la lecture. Chaque lecture est facturée sur votre compte API, quelques centimes de dirham.</p>
    ${k ? `<div class="toggle-row"><div><b>Lire dès la photo</b><span>${ocr.autoRead() ? 'Chaque photo est lue tout de suite' : 'Vous choisissez photo par photo'}</span></div><label class="switch"><input type="checkbox" data-act="ocr-auto" ${ocr.autoRead() ? 'checked' : ''} aria-label="Lire dès la photo"><i></i></label></div>
      <div class="toggle-row"><div><b>Clé enregistrée</b><span class="mono">${esc(k.slice(0, 10))}…${esc(k.slice(-4))}</span></div></div>
      <div class="btnrow"><button class="btn primary" data-act="ocr-test">Tester la clé</button><button class="btn danger" data-act="ocr-del">Retirer la clé</button></div>`
    : `<form data-form="ocrkey">
      <label class="field"><span>Clé API Claude</span><input id="o-key" name="key" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="sk-ant-…" required></label>
      <button class="btn primary" type="submit">Enregistrer la clé</button>
    </form>
    <p class="note" style="margin:0">Pour obtenir une clé : sur <span class="mono">platform.claude.com</span>, créez un compte, ajoutez du crédit (Billing), puis créez une clé (API keys). Copiez-la ici. Elle reste sur ce téléphone.</p>`}
  </div>`);
}

/* ---------- Fichiers : partage, Excel, Calendrier ---------- */
async function shareFile(file, okMsg) {
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: file.name }); if (okMsg) toast(okMsg); }
    catch (e) { if (e.name !== 'AbortError') throw e; }
  } else {
    const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; document.body.appendChild(a); a.click(); a.remove();
    toast('Fichier téléchargé : ' + file.name);
  }
}
const detteNom = id => { const d = getDette(id); return d ? d.creancier + (d.note ? ' · ' + d.note : '') : ''; };
// Historique des échéances de récurrents : réglées, prélevées, ignorées et en retard.
function occRows() {
  const L = Object.values(S.occ).filter(o => o.statut === 'debite' || o.statut === 'annule').map(o => {
    const r = recOf(o.id); if (!r) return null; const d = occDate(o.id), sens = r.sens === 'sortie' ? 'Sortie' : 'Entrée';
    if (o.statut === 'annule') return [d, r.libelle, sens, '', d < TODAY ? 'Ignorée' : 'Sautée', '', ''];
    return [d, r.libelle, sens, o.montant != null ? o.montant : r.montant, o.auto ? 'Prélevé (auto)' : r.sens === 'sortie' ? 'Payé' : 'Reçu', o.espece ? 'Espèces' : bankName({ banque: o.banque || r.banque }), detteNom(o.detteId)];
  }).filter(Boolean).concat(lateRecs(S).map(x => [x.d, x.r.libelle, x.r.sens === 'sortie' ? 'Sortie' : 'Entrée', x.montant, 'En retard', x.r.espece ? 'Espèces' : bankName(x.r), detteNom(x.r.detteId)]));
  return L.sort((a, b) => a[0] - b[0]);
}
function excelFile() {
  const st = { avenir: 'À venir', reporte: 'Reporté', debite: 'Débité / encaissé', rejete: 'Rejeté' };
  const effets = S.effets.slice().sort((a, b) => a.date - b.date);
  const prev = upcoming(S, D(90)); let bal = S.compte.solde;
  const months = []; for (let i = 11; i >= 0; i--) { const M = monthStats(S, -i); if (M.variable || M.fixe || M.effets) months.push(M); }
  const sheets = [
    { name: 'Échéances', columns: [{ title: 'Type', width: 9 }, { title: 'Sens', width: 9 }, { title: 'Bénéficiaire / tireur', width: 30 }, { title: 'Numéro', width: 12 }, { title: 'Montant (DH)', type: 'number', width: 14 }, { title: 'Échéance', type: 'date', width: 12 }, { title: 'Statut', width: 16 }, { title: 'Date du statut', type: 'date', width: 14 }, { title: 'Note', width: 30 }, { title: 'Dette', width: 24 }, { title: 'Banque', width: 20 }],
      rows: effets.map(e => [typeL(e), e.sens === 'emis' ? 'Émis' : 'Reçu', e.tiers, e.numero || '', e.montant, e.date, st[e.statut], e.dateStatut || '', e.note || '', detteNom(e.detteId), bankName(e)]) },
    { name: 'Prévisions 90 jours', columns: [{ title: 'Date', type: 'date', width: 12 }, { title: 'Libellé', width: 30 }, { title: 'Type', width: 12 }, { title: 'Montant (DH)', type: 'number', width: 14 }, { title: 'Solde bancaire prévu (DH)', type: 'number', width: 22 }],
      rows: [[TODAY, 'Solde bancaire actuel (espèces : ' + nf.format(esp()) + ' DH)', '', '', S.compte.solde], ...prev.map(x => { if (!x.esp) bal += x.amt; return [x.date, x.label + (x.late ? ' (en retard)' : '') + (x.esp ? ' (espèces)' : ''), x.kind === 'rec' ? 'Récurrent' : typeL(x.e), x.amt, bal]; })] },
    { name: 'Récurrents', columns: [{ title: 'Libellé', width: 26 }, { title: 'Catégorie', width: 20 }, { title: 'Sens', width: 9 }, { title: 'Montant (DH)', type: 'number', width: 14 }, { title: 'Montant estimé', width: 14 }, { title: 'Fréquence', width: 16 }, { title: 'Jour', width: 6 }, { title: 'Première date', type: 'date', width: 14 }, { title: 'Fin', type: 'date', width: 12 }, { title: 'Actif', width: 7 }, { title: 'Automatique', width: 12 }, { title: 'Paiement', width: 20 }, { title: 'Dette', width: 24 }],
      rows: S.recs.map(r => [r.libelle, cat(r.cat).nom, r.sens === 'sortie' ? 'Sortie' : 'Entrée', r.montant, r.estime ? 'Oui' : 'Non', { hebdo: 'Chaque semaine', mensuel: 'Chaque mois', trimestriel: 'Tous les 3 mois', annuel: 'Chaque année' }[r.freq], r.jour, r.start, r.fin || '', r.actif ? 'Oui' : 'Non', r.auto === false || r.espece ? 'Non' : 'Oui', r.espece ? 'Espèces' : bankName(r), detteNom(r.detteId)]) },
    { name: 'Échéances des récurrents', columns: [{ title: 'Échéance', type: 'date', width: 12 }, { title: 'Libellé', width: 26 }, { title: 'Sens', width: 9 }, { title: 'Montant (DH)', type: 'number', width: 14 }, { title: 'Statut', width: 16 }, { title: 'Paiement', width: 20 }, { title: 'Dette', width: 24 }],
      rows: occRows() },
    { name: 'Dépenses', columns: [{ title: 'Date', type: 'date', width: 12 }, { title: 'Catégorie', width: 22 }, { title: 'Note', width: 30 }, { title: 'Montant (DH)', type: 'number', width: 14 }, { title: 'Espèces', width: 9 }, { title: 'Banque', width: 20 }, { title: 'Dette', width: 24 }],
      rows: S.deps.slice().sort((a, b) => a.date - b.date).map(d => [d.date, cat(d.cat).nom, d.note || '', d.montant, d.espece ? 'Oui' : 'Non', d.espece ? '' : bankName(d), detteNom(d.detteId)]) },
    { name: 'Dettes', columns: [{ title: 'Envers qui', width: 26 }, { title: 'Date', type: 'date', width: 12 }, { title: 'Montant initial (DH)', type: 'number', width: 18 }, { title: 'Déjà payé (DH)', type: 'number', width: 15 }, { title: 'Chèques et LCN à venir (DH)', type: 'number', width: 24 }, { title: 'Reste à payer (DH)', type: 'number', width: 17 }, { title: 'Statut', width: 12 }, { title: 'Paiements', width: 10 }, { title: 'Commentaire', width: 36 }],
      rows: S.dettes.slice().sort((a, b) => a.date - b.date).map(d => { const I = detteInfo(S, d); return [d.creancier, d.date, d.montant, I.paye, I.avenir, I.reste, I.solde ? 'Soldée' : I.couverte ? 'Couverte' : 'En cours', String(I.n), d.note || '']; }) },
    { name: 'Comptes', columns: [{ title: 'Intitulé', width: 26 }, { title: 'RIB', width: 30 }, { title: 'Solde (DH)', type: 'number', width: 14 }, { title: 'Mis à jour le', type: 'date', width: 12 }],
      rows: B().map(b => [b.nom, b.rib || '', b.solde, bankRec(b)]).concat([['Espèces', '', esp(), S.compte.recalageEsp || S.compte.recalage]]) },
    { name: 'Synthèse mensuelle', columns: [{ title: 'Mois', width: 16 }, { title: 'Charges fixes (DH)', type: 'number', width: 18 }, { title: 'Chèques et LCN (DH)', type: 'number', width: 19 }, { title: 'Quotidien (DH)', type: 'number', width: 15 }, { title: 'Total (DH)', type: 'number', width: 14 }],
      rows: months.map(M => [fMonth(M.s), M.fixe, M.effets, M.variable, M.fixe + M.effets + M.variable]) }
  ];
  return new File([buildXlsx(sheets)], `tresorerie-${key(TODAY)}.xlsx`, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
const effetEvent = e => ({
  uid: 'effet-' + e.id, date: e.date,
  title: `${typeL(e)} ${e.sens === 'recu' ? 'à encaisser' : 'à payer'} : ${money(e.montant)} · ${e.tiers}`,
  description: `${typeL(e)}${e.numero ? ' n° ' + e.numero : ''} · ${e.sens === 'recu' ? 'tireur' : 'bénéficiaire'} : ${e.tiers}.` + (e.sens === 'emis' ? ' Vérifiez la provision sur le compte.' : '') + ' Ajouté par Trésorerie Perso.'
});
let pendingIcs = '';
// Lien « nouvel événement » de Google Agenda (journée entière ; répétition éventuelle).
const ymd = d => key(d).replace(/-/g, '');
function gcalUrl(ev) {
  const end = new Date(ev.date); end.setDate(end.getDate() + 1);
  const q = new URLSearchParams({ action: 'TEMPLATE', text: ev.title, dates: ymd(ev.date) + '/' + ymd(end), details: ev.description || '' });
  if (ev.rrule) q.set('recur', 'RRULE:' + ev.rrule);
  return 'https://calendar.google.com/calendar/render?' + q;
}
function sheetCal(events, title, detail) {
  pendingIcs = buildIcs(events);
  if (ANDROID) {
    openSheet('Ajouter à l’agenda', `<div class="stack" style="gap:12px">
    <p class="note" style="margin:0"><b>${esc(title)}</b><br>${esc(detail)}</p>
    ${events.length === 1 ? `<a class="btn primary" href="${esc(gcalUrl(events[0]))}" target="_blank" rel="noopener">Ouvrir dans Google Agenda</a>`
    : `<div class="list">${events.map(ev => `<a class="item" href="${esc(gcalUrl(ev))}" target="_blank" rel="noopener"><span class="imain"><span class="ilabel">${esc(ev.title)}</span><span class="isub"><span>${esc(fDate(ev.date))}</span></span></span><span class="go">›</span></a>`).join('')}</div>`}
    <button class="btn" data-act="cal-share">Partager le fichier .ics</button>
    <p class="note" style="margin:0">${events.length === 1 ? 'Google Agenda' : 'Touchez chaque échéance : Google Agenda'} s’ouvre avec l’événement prêt, touchez « Enregistrer ». Le rappel suit les notifications par défaut de votre agenda. Le fichier .ics sert pour les autres agendas (Samsung Calendar…). Ajouter deux fois la même échéance crée un doublon.</p>
  </div>`);
    return;
  }
  openSheet('Ajouter au Calendrier', `<div class="stack" style="gap:12px">
    <p class="note" style="margin:0"><b>${esc(title)}</b><br>${esc(detail)} Rappel la veille à 9 h.</p>
    <a class="btn primary" href="data:text/calendar;charset=utf-8,${encodeURIComponent(pendingIcs)}" target="_blank" rel="noopener">Ouvrir dans Calendrier</a>
    <button class="btn" data-act="cal-share">Partager le fichier .ics</button>
    <p class="note" style="margin:0">Le téléphone affiche l’événement : touchez « Ajouter » (ou « Tout ajouter »). Si rien ne s’ouvre, utilisez « Partager le fichier » puis choisissez Calendrier. Ajouter deux fois la même échéance crée un doublon.</p>
  </div>`);
}

/* ---------- Connexion au cloud ---------- */
// Jeton expiré (Google : 1 h ; Microsoft : 24 h) : aller-retour silencieux chez Google ou Microsoft,
// au plus une fois par 10 minutes. Revient sur l'appli tout seul si la session est encore ouverte.
function autoReconnect(force) {
  const k = 'cloud.silentAt'; let last = 0;
  try { last = Number(localStorage.getItem(k) || 0); } catch { /* */ }
  if (!force && Date.now() - last < 10 * 60000) return false;
  try { localStorage.setItem(k, String(Date.now())); } catch { /* */ }
  cloud.login(undefined, { silent: true });
  return true;
}
// Faut-il renouveler la connexion ? Jamais pendant une saisie (fiche ouverte), ni si Google a refusé la reconnexion silencieuse.
async function needsRenew() {
  const a = cloud.account();
  if (!a || a.lost || !cloud.isConfigured() || !navigator.onLine || root().innerHTML) return false;
  try { return !(await cloud.getToken()); } catch { return false; }
}

/* ---------- Mises à jour ---------- */
// Compare la version en ligne à celle qui tourne ; recharge une fois (si aucune saisie en cours) pour l'installer.
async function checkUpdate() {
  if (!navigator.onLine) return;
  try {
    const txt = await fetch('./config.js?check=' + Date.now(), { cache: 'no-store' }).then(r => r.text());
    const m = txt.match(/VERSION = '([^']+)'/);
    if (!m || m[1] === VERSION) return;
    const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
    if (reg) await reg.update().catch(() => {});
    let tried = ''; try { tried = sessionStorage.getItem('update.tried') || ''; } catch { /* */ }
    if (tried === m[1]) return; // déjà tenté pour cette version : pas de boucle
    try { sessionStorage.setItem('update.tried', m[1]); } catch { /* */ }
    if (!root().innerHTML) location.reload();
    else toast('Nouvelle version disponible : elle s’installera à la prochaine ouverture.');
  } catch { /* hors connexion */ }
}

/* ---------- Démarrage ---------- */
async function start() {
  document.addEventListener('click', onClick);
  document.addEventListener('submit', onSubmit);
  document.addEventListener('change', onChange);
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape') closeSheet(); });
  document.addEventListener('visibilitychange', async () => {
    if (document.hidden) { hiddenAt = Date.now(); backup.flush(); return; } // l'appli passe en arrière-plan : envoyer tout de suite
    if (lock.enabled() && !locked && hiddenAt && Date.now() - hiddenAt > 60000) showLock();
    if (refreshToday()) { await applyAuto(); render(); } checkUpdate();
    if (await needsRenew() && autoReconnect(false)) return; // connexion expirée pendant que l'appli dormait
    backup.schedule(1500);
  });
  document.addEventListener('input', ev => {
    const t = ev.target;
    if (t.id === 'q') { S.ui.q = t.value; renderSearch(); }
    if (t.id === 'f-num') { delete t.dataset.auto; const h = $('#num-hint'); if (h) h.remove(); }
    if (t.id === 'e-num') t.dataset.touched = '1';
    if (t.closest && t.closest('form[data-form=recurrent]')) { const h = $('#r-fin-info'); if (h) h.textContent = finHint(); }
    if (t.closest && t.closest('form[data-form=simul]')) renderSimul();
    if (t.closest && t.closest('form[data-form=echeancier]')) renderEcheancier();
    if (t.name === 'montant' || t.name === 'n') detteHint();
  });
  if (lock.enabled()) showLock();
  window.addEventListener('online', () => backup.schedule(1500));
  store.setOnChange(() => backup.schedule());
  backup.onStatus(async () => {
    const p = BS; BS = await backup.state();
    if (!root().innerHTML) render();
    // Fiche Sauvegarde ouverte (et rien en cours de confirmation) : l'actualiser quand la sauvegarde aboutit ou trouve une sauvegarde existante.
    else if ($('#sheetbody .diag') && !($('#confirm') && $('#confirm').innerHTML) && (p.conflict !== BS.conflict || p.lastOk !== BS.lastOk || p.lastError !== BS.lastError)) sheetBackup(bkMsg);
  });

  let odMsg = null;
  try {
    const r = await cloud.handleRedirect();
    if (r && r.tokens) { log(true, r.silent ? 'Reconnexion automatique à ' + r.nom + ' réussie' : 'Connexion à ' + r.nom); if (!r.silent) odMsg = { text: 'Connecté à ' + r.nom + '. La sauvegarde est automatique.' }; }
    if (r && r.silentFailed) log(false, 'Reconnexion automatique à ' + r.nom + ' impossible (' + r.reason + ')');
  } catch (e) { log(false, 'Connexion' + (e.service ? ' à ' + e.service : '') + ' : ' + e.message); odMsg = { text: e.message, err: true }; }

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => { /* hors connexion indisponible */ });
  try { if (navigator.storage && navigator.storage.persist && !(await navigator.storage.persisted())) await navigator.storage.persist(); } catch { /* */ }

  try { Object.assign(S, await store.loadAll()); ensureBanques(); BS = await backup.state(); AV = await backup.avantImport().catch(() => null); await applyAuto(); }
  catch (e) { $('#view').innerHTML = `<section class="card"><b>Impossible d’ouvrir les données.</b><p class="note">${esc(e.message)}</p></section>`; return; }
  render();
  if (odMsg) {
    if (!S.compte && !odMsg.err) sheetRestore(); // nouvelle installation : proposer de récupérer les données
    else { S.ui.tab = 'reglages'; render(); sheetBackup(odMsg); }
  }
  checkUpdate();

  const acc = cloud.account();
  if (cloud.isConfigured() && acc) {
    try { const t = await cloud.getToken(); if (!t && !acc.lost && navigator.onLine && autoReconnect(false)) return; }
    catch (e) { log(false, 'Renouvellement au démarrage : ' + e.message); }
    backup.run(); // sauvegarde à l'ouverture
  }
}
start();
