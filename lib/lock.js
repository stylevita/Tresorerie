// Verrouillage de l'appli à l'ouverture : Face ID (clé d'accès de l'iPhone, via WebAuthn) ou code de secours.
// C'est un écran de verrouillage : il empêche quelqu'un qui tient le téléphone déverrouillé d'ouvrir l'appli.
// Les données restent protégées par le chiffrement de l'iPhone. Réglage propre à ce téléphone (non sauvegardé).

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

// Active le verrouillage avec un code ; tente d'enregistrer Face ID. Renvoie { biometric, error }.
export async function setup(pin) {
  const salt = b64(rnd(16));
  const c = { salt, pinHash: await hash(pin, salt), credId: null };
  let error = '';
  if (window.PublicKeyCredential && navigator.credentials) {
    try {
      const cred = await navigator.credentials.create({
        publicKey: {
          challenge: rnd(32),
          rp: { name: 'Trésorerie Perso' },
          user: { id: rnd(16), name: 'tresorerie-perso', displayName: 'Trésorerie Perso' },
          pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
          authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
          attestation: 'none', timeout: 60000
        }
      });
      c.credId = b64(cred.rawId);
    } catch (e) { error = e.name === 'NotAllowedError' ? 'Face ID annulé ou indisponible.' : e.message; }
  } else error = 'Face ID n’est pas disponible dans ce navigateur.';
  save(c);
  return { biometric: !!c.credId, error };
}

export async function unlockBiometric() {
  const c = config(); if (!c || !c.credId) return false;
  await navigator.credentials.get({ publicKey: { challenge: rnd(32), allowCredentials: [{ type: 'public-key', id: unb64(c.credId) }], userVerification: 'required', timeout: 60000 } });
  return true;
}
export async function checkPin(pin) { const c = config(); return !!c && (await hash(pin, c.salt)) === c.pinHash; }
export const disable = () => { try { localStorage.removeItem(KEY); } catch { /* */ } };
