// Verrouillage de l'appli à l'ouverture : Face ID sur iPhone, empreinte ou visage sur Android
// (clé d'accès du téléphone, via WebAuthn) ou code de secours.
// C'est un écran de verrouillage : il empêche quelqu'un qui tient le téléphone déverrouillé d'ouvrir l'appli.
// Les données restent protégées par le chiffrement du téléphone. Réglage propre à ce téléphone (non sauvegardé).
//
// Important sur iPhone : Safari n'accepte navigator.credentials.create/get que s'ils sont appelés
// tout de suite après l'appui de l'utilisateur. On lance donc la demande AVANT tout autre calcul.
import { BIO, IOS, ANDROID } from './platform.js';

const KEY = 'lock.cfg';
const rnd = n => crypto.getRandomValues(new Uint8Array(n));
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const hash = async (pin, salt) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(salt + ':' + pin)));

export const config = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
export const enabled = () => !!config();
export const hasBiometric = () => { const c = config(); return !!(c && c.credId); };
const save = c => { try { localStorage.setItem(KEY, JSON.stringify(c)); } catch { /* */ } };

function describe(e) {
  const tech = ` (${e && e.name ? e.name : 'Erreur'}${e && e.message ? ' : ' + e.message : ''})`;
  if (e && e.name === 'NotAllowedError') return BIO.court + ' : demande annulée ou refusée. ' + (IOS ? 'Vérifiez aussi que le trousseau iCloud est activé (Réglages → votre nom → iCloud → Mots de passe et trousseau).'
    : ANDROID ? 'Vérifiez aussi qu’un verrouillage d’écran et une empreinte sont enregistrés (Paramètres → Sécurité), et que le Gestionnaire de mots de passe Google est actif.' : '') + tech;
  if (e && e.name === 'InvalidStateError') return 'Une clé d’accès existe déjà pour cette appli sur ce téléphone.' + tech;
  if (e && e.name === 'SecurityError') return 'Le navigateur refuse la clé d’accès pour cette adresse.' + tech;
  return BIO.court + ' : enregistrement impossible.' + tech;
}

// Démarre l'enregistrement de la clé d'accès. À appeler en tout premier dans le gestionnaire d'appui.
function startCreate() {
  if (!window.PublicKeyCredential || !navigator.credentials || !navigator.credentials.create) return Promise.reject(Object.assign(new Error(BIO.court + ' : non disponible dans ce navigateur.'), { name: 'NotSupportedError' }));
  return navigator.credentials.create({
    publicKey: {
      challenge: rnd(32),
      rp: { name: 'Trésorerie Perso' },
      user: { id: rnd(16), name: 'Trésorerie Perso', displayName: 'Trésorerie Perso' },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
      attestation: 'none', timeout: 60000
    }
  });
}

// Active le verrouillage avec un code et tente la biométrie (Face ID, empreinte). Renvoie { biometric, error }.
export async function setup(pin) {
  const credP = startCreate(); // tout de suite, avant le moindre await
  credP.catch(() => {});        // l'erreur est traitée plus bas
  const salt = b64(rnd(16));
  const c = { salt, pinHash: await hash(pin, salt), credId: null };
  let error = '';
  try { const cred = await credP; c.credId = b64(cred.rawId); } catch (e) { error = describe(e); }
  save(c);
  return { biometric: !!c.credId, error };
}

// Ajoute la biométrie à un verrouillage déjà actif (code seul).
export async function addBiometric() {
  const credP = startCreate();
  try { const cred = await credP; const c = config(); c.credId = b64(cred.rawId); save(c); return { biometric: true, error: '' }; }
  catch (e) { return { biometric: false, error: describe(e) }; }
}

export function unlockBiometric() {
  const c = config(); if (!c || !c.credId) return Promise.resolve(false);
  return navigator.credentials.get({ publicKey: { challenge: rnd(32), allowCredentials: [{ type: 'public-key', id: unb64(c.credId), transports: ['internal', 'hybrid'] }], userVerification: 'required', timeout: 60000 } }).then(() => true);
}
export async function checkPin(pin) { const c = config(); return !!c && (await hash(pin, c.salt)) === c.pinHash; }
export const disable = () => { try { localStorage.removeItem(KEY); } catch { /* */ } };
