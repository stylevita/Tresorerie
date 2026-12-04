// Formats, dates et calculs de trésorerie (sans interface).

/* ---------- Formats ---------- */
const nfInt = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const nfDec = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// Entiers sans décimales (12 500), sinon toujours 2 décimales (9 549,50).
export const nf = { format: n => (Math.round(n * 100) % 100 === 0 ? nfInt : nfDec).format(n) };
export const money = (n, signed) => { const s = nf.format(Math.abs(n)) + ' DH'; if (signed) return (n < 0 ? '−' : '+') + s; return (n < 0 ? '−' : '') + s; };
export const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
// Montant saisi : « 1 500,50 », « 1.500,50 », « 1,500.50 », « 1.500 » (mille cinq cents), « 1500.5 », « −300 » ou « 1500 DH ».
export const toNumber = v => {
  let s = String(v == null ? '' : v).replace(/[\u2212\u2013]/g, '-').replace(/[^\d,.\-]/g, '');
  const c = s.lastIndexOf(','), p = s.lastIndexOf('.');
  if (c >= 0 && p >= 0) s = c > p ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, ''); // le dernier séparateur est décimal
  else if ((s.match(/[,.]/g) || []).length > 1) s = s.replace(/[,.]/g, ''); // « 1.500.000 » : séparateurs de milliers
  else if (/^-?[1-9]\d{0,2}[,.]\d{3}$/.test(s)) s = s.replace(/[,.]/, ''); // « 1.500 » : un montant en DH n'a pas 3 décimales
  else s = s.replace(',', '.');
  const n = parseFloat(s); return isFinite(n) ? n : 0;
};

/* ---------- Dates ---------- */
const today0 = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
export let TODAY = today0();
export function refreshToday() { const t = today0(); if (t.getTime() !== TODAY.getTime()) { TODAY = t; return true; } return false; }
export const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
export const D = n => addDays(TODAY, n);
export const key = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
export const parseKey = k => { const p = String(k).split('-').map(Number); return new Date(p[0], p[1] - 1, p[2]); };
export const diff = (a, b) => Math.round((a - b) / 86400000);
export const fDate = d => d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
export const fShort = d => d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
export const fMonthShort = d => d.toLocaleDateString('fr-FR', { month: 'short' }).replace('.', '');
export const fMonth = d => { const s = d.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }); return s.charAt(0).toUpperCase() + s.slice(1); };
export const fRel = d => { const n = diff(d, TODAY); if (n === 0) return "aujourd'hui"; if (n === 1) return 'demain'; if (n === -1) return 'hier'; if (n < 0) return 'il y a ' + (-n) + ' jours'; if (n < 7) return 'dans ' + n + ' jours'; return 'le ' + fDate(d); };

/* ---------- Référentiels ---------- */
export const DEFAULT_CATS = [
  ['alim', 'Alimentation', '#2F855A'], ['carb', 'Carburant & transport', '#2B6CB0'], ['loge', 'Logement', '#6B46C1'],
  ['fact', 'Factures', '#C05621'], ['sante', 'Santé', '#C53030'], ['resto', 'Restaurants & cafés', '#B7791F'],
  ['habil', 'Habillement', '#C2407E'], ['loisir', 'Loisirs', '#00838F'], ['enf', 'Enfants & éducation', '#3949AB'],
  ['abo', 'Abonnements', '#546E7A'], ['revenu', 'Revenus', '#067647'], ['div', 'Divers', '#718096']
].map(([id, nom, c], i) => ({ id, nom, c, ordre: i }));

export const typeL = e => e.type === 'lcn' ? 'LCN' : 'Chèque';
export const FREQ = { hebdo: 'Chaque semaine', mensuel: 'Chaque mois', trimestriel: 'Tous les 3 mois', annuel: 'Chaque année' };
const FREQ_PAR = { hebdo: 'par semaine', mensuel: 'par mois', trimestriel: 'par trimestre', annuel: 'par an' };
export const freqL = r => FREQ[r.freq] + (r.freq === 'hebdo' ? ' (' + r.start.toLocaleDateString('fr-FR', { weekday: 'long' }) + ')' : ' le ' + r.jour);
export const isOpen = e => e.statut === 'avenir' || e.statut === 'reporte';

/* ---------- Calculs ---------- */
// Dates d'un récurrent entre from et to (inclus). Le jour est ramené au dernier jour du mois si besoin.
export function occurrences(r, from, to) {
  const out = [];
  if (r.fin && r.fin < to) to = r.fin;
  if (r.freq === 'hebdo') {
    let d = new Date(r.start);
    if (d < from) d = addDays(d, Math.ceil(diff(from, d) / 7) * 7);
    while (d <= to) { out.push(new Date(d)); d = addDays(d, 7); }
    return out;
  }
  const step = r.freq === 'mensuel' ? 1 : r.freq === 'trimestriel' ? 3 : 12;
  const sy = r.start.getFullYear(), sm = r.start.getMonth();
  for (let k = 0; k < 1200; k++) {
    const b = new Date(sy, sm + k * step, 1);
    const last = new Date(b.getFullYear(), b.getMonth() + 1, 0).getDate();
    const d = new Date(b.getFullYear(), b.getMonth(), Math.min(r.jour, last));
    if (d > to) break;
    if (d >= from && d >= r.start) out.push(d);
  }
  return out;
}
export const occKey = (r, d) => r.id + '|' + key(d);
// Prochaine échéance pas encore réglée ni sautée (dans les 400 jours).
export const nextOcc = (S, r) => occurrences(r, TODAY, D(400)).find(d => { const o = S.occ[occKey(r, d)]; return !(o && (o.statut === 'debite' || o.statut === 'annule')); }) || null;

/* ---------- Banques ---------- */
// S.compte.banques = [{ id, nom, rib, solde, recalage }] ; S.compte.solde = total des banques.
export const banks = S => (S.compte && S.compte.banques) || [];
// Banque d'un chèque, d'une LCN, d'un récurrent ou d'une dépense (la première banque par défaut).
export const bankId = (S, x) => { const B = banks(S); return x && x.banque && B.some(b => b.id === x.banque) ? x.banque : (B[0] ? B[0].id : null); };
// Vue limitée à une banque : son solde, ses échéances, ses récurrents et ses dépenses payées par la banque.
export function scoped(S, bid) {
  const b = banks(S).find(x => x.id === bid); if (!b) return S;
  return { ...S, compte: { ...S.compte, solde: b.solde }, effets: S.effets.filter(e => bankId(S, e) === bid), recs: S.recs.filter(r => !r.espece && bankId(S, r) === bid), deps: S.deps.filter(d => !d.espece && bankId(S, d) === bid) };
}
export const fLong = d => d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });

/* ---------- Échéances des récurrents ----------
   S.occ[recId|AAAA-MM-JJ] = { statut, montant, auto, confirme, espece, banque, detteId, rouvert }
   statut : 'debite' (réglée : prélevée, payée ou reçue), 'annule' (n'a pas eu lieu), sinon prévue. */
export const occDone = o => !!o && (o.statut === 'debite' || o.statut === 'annule');
const occAmt = (r, o) => o && o.montant != null ? o.montant : r.montant;
// Échéance passée et pas réglée : celles d'un récurrent non automatique (depuis la mise à jour qui a ajouté le suivi),
// ou une échéance dont on a annulé le règlement.
export function enRetard(S, r, d, o = S.occ[occKey(r, d)]) {
  if (d >= TODAY || occDone(o)) return false;
  if (o && o.rouvert) return true;
  const dep = S.compte && S.compte.retardDepuis;
  return r.auto === false && !!dep && d >= dep;
}
function recLate(S, r) {
  const dep = S.compte && S.compte.retardDepuis, L = [];
  if (r.auto === false && dep) occurrences(r, dep, D(-1)).forEach(d => { if (enRetard(S, r, d)) L.push(d); });
  Object.values(S.occ).forEach(o => {
    if (!o.rouvert || !o.id.startsWith(r.id + '|')) return;
    const d = parseKey(o.id.slice(r.id.length + 1));
    if (enRetard(S, r, d, o) && !L.some(x => x.getTime() === d.getTime())) L.push(d);
  });
  return L.sort((a, b) => a - b);
}
// Toutes les échéances de récurrents en retard, de la plus ancienne à la plus récente.
export function lateRecs(S) {
  const out = [];
  S.recs.forEach(r => recLate(S, r).forEach(d => { const k = occKey(r, d), o = S.occ[k]; out.push({ r, d, k, o, montant: occAmt(r, o) }); }));
  return out.sort((a, b) => a.d - b.d);
}

// Récurrent à durée limitée (crédit, abonnement…) : dernière échéance, nombre et total restant à payer (retards compris).
export function finInfo(r, S) {
  if (!r.fin) return null;
  const occ = S.occ || {};
  const all = occurrences(r, r.start, r.fin), last = all[all.length - 1] || null;
  const rest = recLate(S, r).concat(occurrences(r, TODAY, r.fin).filter(d => !occDone(occ[occKey(r, d)])));
  const total = rest.reduce((t, d) => t + occAmt(r, occ[occKey(r, d)]), 0);
  return { fin: r.fin, last, n: rest.length, total, termine: !rest.length };
}

// Tout ce qui est prévu d'aujourd'hui jusqu'à `to`. Les effets et les échéances en retard comptent aujourd'hui.
// esp : récurrent payé en espèces (ne touche pas la banque).
export function upcoming(S, to) {
  const L = [];
  S.effets.forEach(e => {
    if (!isOpen(e) || e.date > to) return;
    const late = e.date < TODAY;
    L.push({ kind: 'effet', id: e.id, date: late ? TODAY : e.date, orig: e.date, late, amt: e.sens === 'emis' ? -e.montant : e.montant, label: e.tiers, e });
  });
  const rec = (r, d, k, o, late) => { const m = occAmt(r, o); // montant ajusté pour cette échéance seulement
    L.push({ kind: 'rec', id: k, date: late ? TODAY : d, orig: d, late, amt: r.sens === 'sortie' ? -m : m, label: r.libelle, r, esp: !!r.espece, ajuste: !!(o && o.montant != null && o.montant !== r.montant) }); };
  if (to >= TODAY) lateRecs(S).forEach(x => rec(x.r, x.d, x.k, x.o, true));
  S.recs.forEach(r => {
    if (!r.actif) return;
    occurrences(r, TODAY, to).forEach(d => {
      const k = occKey(r, d), o = S.occ[k];
      if (!occDone(o)) rec(r, d, k, o, false);
    });
  });
  return L.sort((a, b) => (a.date - b.date) || (a.amt - b.amt));
}

// Solde bancaire prévu jour par jour, d'aujourd'hui à J+n. extra : mouvements simulés [{ date, amt }].
// Les récurrents payés en espèces ne comptent pas : ils ne passent pas par la banque.
export function series(S, n, extra = []) {
  const L = upcoming(S, D(n)).filter(x => !x.esp).concat(extra).sort((a, b) => a.date - b.date); const pts = []; let bal = S.compte.solde, j = 0;
  for (let i = 0; i <= n; i++) { const d = D(i); while (j < L.length && L[j].date <= d) { bal += L[j].amt; j++; } pts.push({ d, bal }); }
  return pts;
}

export function alerts(S) {
  const A = [];
  S.effets.filter(e => isOpen(e) && e.date < TODAY).forEach(e => {
    A.push({ lvl: 'danger', ic: '!', t: typeL(e) + ' en retard : ' + e.tiers, s: 'Échéance du ' + fDate(e.date) + ' · ' + money(e.montant) + '. Indiquez s’il a été ' + (e.sens === 'recu' ? 'encaissé.' : 'débité.'), act: 'effet:' + e.id });
  });
  // Récurrents non automatiques : échéances passées pas encore réglées, regroupées par récurrent.
  const byRec = {}; lateRecs(S).forEach(x => (byRec[x.r.id] = byRec[x.r.id] || []).push(x));
  Object.values(byRec).forEach(L => {
    const r = L[0].r, n = L.length, tot = L.reduce((t, x) => t + x.montant, 0), fem = r.sens === 'sortie' ? 'réglée' : 'reçue';
    A.push({ lvl: 'danger', ic: '!', t: (n > 1 ? n + ' échéances en retard : ' : 'Échéance en retard : ') + r.libelle,
      s: (n > 1 ? 'Depuis le ' + fDate(L[0].d).replace(/\.$/, '') + ' · ' + money(tot) + '. Indiquez si elles ont été ' + fem + 's.' : 'Prévue le ' + fDate(L[0].d).replace(/\.$/, '') + ' · ' + money(tot) + '. Indiquez si elle a été ' + fem + '.'), act: 'rec:' + L[0].k });
  });
  const B = banks(S);
  if (B.length > 1) perBankAlerts(S, B, A); else {
  const pts = series(S, 30); const neg = pts.find(p => p.bal < 0);
  // Calculé sur la banque seule : un chèque ou une LCN ne se paie qu'avec l'argent du compte.
  // Montant à prévoir : le plus gros manque sur 30 jours (un versement du montant du premier jour peut ne pas suffire).
  if (neg) {
    const manque = -Math.min(...pts.map(p => p.bal)), esp = S.compte.especes || 0;
    const conseil = esp <= 0 ? 'Prévoyez un versement avant.'
      : esp >= manque ? `Déposez au moins ${money(manque)} de vos espèces (${money(esp)}) avant cette date.`
      : `Vos espèces (${money(esp)}) ne suffisent pas : il faut trouver ${money(manque - esp)} de plus.`;
    A.push({ lvl: 'danger', ic: '−', t: 'Provision insuffisante ' + fRel(neg.d), s: 'Il manquera ' + (manque > -neg.bal + 0.005 ? 'jusqu’à ' + money(manque) + ' sur le compte bancaire à partir du ' : money(manque) + ' sur le compte bancaire le ') + fDate(neg.d).replace(/\.$/, '') + '. ' + conseil, act: 'chart' });
  }
  }
  const tod = upcoming(S, TODAY).filter(x => !x.late && x.amt < 0);
  if (tod.length) A.push({ lvl: 'warn', ic: String(tod.length), t: "À payer aujourd'hui : " + money(tod.reduce((s, x) => s - x.amt, 0)), s: tod.map(x => x.label).join(', '), act: 'tab:echeances' });
  // Prélèvement automatique d'un montant estimé : confirmer le montant réel (un règlement manuel le donne déjà).
  S.recs.filter(r => r.estime && r.actif && r.auto !== false).forEach(r => occurrences(r, D(-7), D(-1)).forEach(d => {
    const k = occKey(r, d), o = S.occ[k];
    if (o && o.statut === 'debite' && o.auto && !o.confirme) A.push({ lvl: 'warn', ic: '?', t: r.libelle + ' : montant réel à confirmer', s: 'Prévu ' + fRel(d) + ', estimé à ' + money(r.montant) + '.', act: 'rec:' + k });
  }));
  // Fin d'un crédit ou d'un abonnement dans les 30 jours : bonne nouvelle pour la trésorerie.
  S.recs.filter(r => r.actif && r.fin).forEach(r => {
    const f = finInfo(r, S);
    if (f.termine || !f.last || f.last > D(30) || f.last < TODAY) return;
    A.push({ lvl: 'info', ic: '✓', t: (r.sens === 'sortie' ? 'Dernier prélèvement : ' : 'Dernier versement : ') + r.libelle, s: 'Prévu ' + fRel(f.last).replace(/\.$/, '') + '. Ensuite, ' + money(r.montant) + (r.sens === 'sortie' ? ' de charge en moins ' : ' de rentrée en moins ') + FREQ_PAR[r.freq] + '.', act: 'rec:' + occKey(r, f.last) });
  });
  // Dette soldée alors qu'un récurrent la rembourse encore.
  (S.dettes || []).forEach(dt => {
    const R = S.recs.filter(r => r.actif && r.detteId === dt.id); if (!R.length || !detteInfo(S, dt).solde) return;
    R.forEach(r => { const nx = nextOcc(S, r);
      A.push({ lvl: 'info', ic: '✓', t: 'Dette soldée : ' + dt.creancier, s: r.libelle + ' est toujours actif. Arrêtez-le pour ne plus le prévoir.', act: 'rec:' + (nx ? occKey(r, nx) : r.id) }); });
  });
  return A;
}

// Plusieurs banques : un chèque ne se paie qu'avec l'argent de SA banque, donc la provision se vérifie banque par banque.
function perBankAlerts(S, B, A) {
  const pr = B.map(b => ({ b, pts: series(scoped(S, b.id), 30) }));
  pr.forEach(({ b, pts }) => {
    const neg = pts.find(p => p.bal < 0); if (!neg) return;
    const manque = -Math.min(...pts.map(p => p.bal)), esp = S.compte.especes || 0;
    // Banque qui peut prêter : son point le plus bas sur 30 jours couvre le manque.
    const src = pr.filter(x => x.b.id !== b.id).map(x => ({ b: x.b, dispo: Math.min(...x.pts.map(p => p.bal)) })).filter(x => x.dispo >= manque).sort((a, c) => c.dispo - a.dispo)[0];
    const conseil = src ? `Virez ${money(manque)} depuis ${src.b.nom} avant cette date.`
      : esp >= manque ? `Déposez au moins ${money(manque)} de vos espèces avant cette date.` : 'Prévoyez un versement avant.';
    A.push({ lvl: 'danger', ic: '−', t: 'Provision insuffisante sur ' + b.nom + ' ' + fRel(neg.d), s: 'Il manquera ' + (manque > -neg.bal + 0.005 ? 'jusqu’à ' + money(manque) + ' sur ' + b.nom + ' à partir du ' : money(manque) + ' sur ' + b.nom + ' le ') + fDate(neg.d).replace(/\.$/, '') + '. ' + conseil, act: 'banque:' + b.id });
  });
}

// Échéances récurrentes passées à appliquer automatiquement au solde (prélèvements / virements automatiques),
// depuis le jour « depuis » (inclus) jusqu'à hier.
export function dueAuto(S, depuis) {
  const out = [];
  if (!depuis || depuis >= TODAY) return out;
  S.recs.forEach(r => {
    if (r.auto === false || r.espece) return;
    occurrences(r, depuis, D(-1)).forEach(d => {
      const k = occKey(r, d), o = S.occ[k];
      if (occDone(o)) return;
      out.push({ r, d, k, montant: occAmt(r, o) });
    });
  });
  return out.sort((a, b) => a.d - b.d);
}

// Engagements d'un mois (mo = 0 pour le mois en cours) : chèques/LCN et charges récurrentes, mois entier.
export function monthPlan(S, mo) {
  const [s, e] = monthRange(mo);
  const effets = S.effets.filter(x => x.statut !== 'rejete' && x.date >= s && x.date <= e).sort((a, b) => a.date - b.date);
  const emis = effets.filter(x => x.sens === 'emis'), recus = effets.filter(x => x.sens === 'recu');
  const recs = [];
  S.recs.forEach(r => occurrences(r, s, e).forEach(d => {
    const k = occKey(r, d), o = S.occ[k];
    if (o && o.statut === 'annule') return; // échéance qui n'a pas eu lieu
    const late = enRetard(S, r, d, o);
    recs.push({ r, d, k, montant: occAmt(r, o), late, passe: !late && (d < TODAY || (o && o.statut === 'debite')) });
  }));
  recs.sort((a, b) => a.d - b.d);
  const sum = (L, f) => L.reduce((t, x) => t + f(x), 0);
  const recSorties = recs.filter(x => x.r.sens === 'sortie'), recEntrees = recs.filter(x => x.r.sens === 'entree');
  const p = {
    mo, s, e, emis, recus, recSorties, recEntrees,
    totalEmis: sum(emis, x => x.montant),
    emisDebite: sum(emis.filter(x => x.statut === 'debite'), x => x.montant),
    totalRecus: sum(recus, x => x.montant),
    totalRecSorties: sum(recSorties, x => x.montant),
    totalRecEntrees: sum(recEntrees, x => x.montant)
  };
  p.totalSorties = p.totalEmis + p.totalRecSorties;
  p.totalEntrees = p.totalRecus + p.totalRecEntrees;
  return p;
}

// Bilan réel d'un mois passé ou en cours : ce qui a vraiment été payé ou reçu, et par quel moyen.
// via : 'esp' (espèces) ou l'identifiant de la banque. bid : ne garder qu'une banque (filtre par banque).
// Statuts des échéances de récurrents : paye, preleve, sanssuivi (avant le suivi des règlements, compté comme payé),
// retard, avenir, ignore. Chèques et LCN : comptés au mois de leur échéance, s'ils sont débités (ou encaissés).
const PAYE = ['paye', 'preleve', 'sanssuivi'];
export const occPaye = x => PAYE.includes(x.st);
export function monthBilan(S, mo, bid) {
  const [s, e] = monthRange(mo), keep = v => !bid || v === bid, B = banks(S);
  const recs = [];
  S.recs.forEach(r => occurrences(r, s, e).forEach(d => {
    const k = occKey(r, d), o = S.occ[k], fait = !!o && o.statut === 'debite';
    const via = fait ? (o.espece ? 'esp' : o.banque && B.some(b => b.id === o.banque) ? o.banque : bankId(S, r)) : r.espece ? 'esp' : bankId(S, r);
    if (!keep(via)) return;
    const st = o && o.statut === 'annule' ? 'ignore' : fait ? (o.auto ? 'preleve' : 'paye') : enRetard(S, r, d, o) ? 'retard' : d >= TODAY ? 'avenir' : r.auto === false || r.espece ? 'sanssuivi' : 'preleve';
    recs.push({ r, d, k, o, m: occAmt(r, o), via, st });
  }));
  recs.sort((a, b) => a.d - b.d);
  const effets = S.effets.filter(x => x.date >= s && x.date <= e && keep(bankId(S, x)))
    .map(x => ({ e: x, d: x.date, m: x.montant, via: bankId(S, x), st: x.statut === 'debite' ? 'debite' : x.statut === 'rejete' ? 'rejete' : x.date < TODAY ? 'retard' : 'avenir' }))
    .sort((a, b) => a.d - b.d);
  const deps = S.deps.filter(x => x.date >= s && x.date <= e && keep(x.espece ? 'esp' : bankId(S, x))).sort((a, b) => b.date - a.date);
  const sum = (L, f = x => x.m) => L.reduce((t, x) => t + f(x), 0);
  const recOut = recs.filter(x => x.r.sens === 'sortie'), recIn = recs.filter(x => x.r.sens === 'entree');
  const effOut = effets.filter(x => x.e.sens === 'emis'), effIn = effets.filter(x => x.e.sens === 'recu');
  const ouvert = x => x.st === 'retard' || x.st === 'avenir';
  const t = {
    rec: sum(recOut.filter(occPaye)), eff: sum(effOut.filter(x => x.st === 'debite')), dep: sum(deps, x => x.montant),
    ent: sum(recIn.filter(occPaye)) + sum(effIn.filter(x => x.st === 'debite')),
    resteRec: sum(recOut.filter(ouvert)), resteEff: sum(effOut.filter(ouvert)),
    espRec: sum(recOut.filter(x => occPaye(x) && x.via === 'esp')), espDep: sum(deps.filter(x => x.espece), x => x.montant)
  };
  t.sorties = t.rec + t.eff + t.dep; t.reste = t.resteRec + t.resteEff;
  const byCat = {}; deps.forEach(d => { byCat[d.cat] = (byCat[d.cat] || 0) + d.montant; });
  return { mo, s, e, recs, recOut, recIn, effets, effOut, effIn, deps, t, byCat };
}
// Premier mois avec des données (dépenses, chèques et LCN, échéances suivies, début des prélèvements automatiques), en décalage
// par rapport au mois en cours (0, -1, -2…), au plus 36 mois en arrière.
export function firstMonth(S) {
  const dates = S.deps.map(d => d.date).concat(S.effets.map(e => e.date), Object.keys(S.occ || {}).map(k => parseKey(k.slice(k.indexOf('|') + 1))));
  if (S.compte && S.compte.autoDepuis) dates.push(S.compte.autoDepuis);
  const m = dates.filter(d => d && d < TODAY).reduce((a, d) => d < a ? d : a, TODAY);
  return Math.max(-36, (m.getFullYear() - TODAY.getFullYear()) * 12 + m.getMonth() - TODAY.getMonth());
}
export function monthRange(mo) { const s = new Date(TODAY.getFullYear(), TODAY.getMonth() + mo, 1); const e = new Date(s.getFullYear(), s.getMonth() + 1, 0); return [s, e]; }
export function monthStats(S, mo) {
  const [s, e] = monthRange(mo);
  const deps = S.deps.filter(d => d.date >= s && d.date <= e);
  const variable = deps.reduce((a, d) => a + d.montant, 0);
  let fixe = 0;
  S.recs.filter(r => r.sens === 'sortie').forEach(r => occurrences(r, s, e).forEach(d => { const o = S.occ[occKey(r, d)]; if (!(o && o.statut === 'annule')) fixe += occAmt(r, o); }));
  const effets = S.effets.filter(x => x.sens === 'emis' && x.statut !== 'rejete' && x.date >= s && x.date <= e).reduce((a, x) => a + x.montant, 0);
  const byCat = {}; deps.forEach(d => { byCat[d.cat] = (byCat[d.cat] || 0) + d.montant; });
  return { s, e, deps, variable, fixe, effets, byCat };
}

/* ---------- Dettes ---------- */
// Une dette se rembourse par des chèques ou LCN émis, des dépenses et des échéances de récurrent qui portent son detteId.
// payé = chèques/LCN débités + dépenses + échéances réglées ; à venir = chèques/LCN pas encore débités ; les rejetés ne comptent pas.
// Les échéances futures d'un récurrent lié ne sont pas déduites : elles comptent une fois réglées.
// reste = montant initial − payé − à venir. exclude : un paiement à ignorer (celui qu'on est en train de modifier).
const r2 = n => Math.round(n * 100) / 100;
export function detteInfo(S, d, exclude) {
  const effets = S.effets.filter(e => e.detteId === d.id && e.sens === 'emis' && e.id !== exclude);
  const deps = S.deps.filter(x => x.detteId === d.id && x.id !== exclude);
  const recOf = o => S.recs.find(r => o.id.startsWith(r.id + '|'));
  const occs = Object.values(S.occ || {}).filter(o => o.detteId === d.id && o.statut === 'debite' && o.id !== exclude)
    .map(o => { const r = recOf(o); return { o, r, d: parseKey(o.id.slice(o.id.indexOf('|') + 1)), montant: o.montant != null ? o.montant : (r ? r.montant : 0) }; });
  const recs = S.recs.filter(r => r.detteId === d.id);
  const ok = effets.filter(e => e.statut !== 'rejete');
  const paye = r2(ok.filter(e => e.statut === 'debite').reduce((t, e) => t + e.montant, 0) + deps.reduce((t, x) => t + x.montant, 0) + occs.reduce((t, x) => t + x.montant, 0));
  const avenir = r2(ok.filter(isOpen).reduce((t, e) => t + e.montant, 0));
  const reste = r2(d.montant - paye - avenir);
  return { effets, deps, occs, recs, paye, avenir, reste, n: ok.length + deps.length + occs.length, solde: paye >= d.montant, couverte: reste <= 0 };
}
