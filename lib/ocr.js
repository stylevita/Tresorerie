// Lecture automatique d'un chèque ou d'une LCN avec l'IA Claude (vision + sortie JSON structurée).
// Appel HTTP direct depuis le navigateur : l'appli n'a pas d'étape de compilation, donc pas de SDK npm.
// La clé API est saisie par l'utilisateur et reste sur le téléphone (jamais dans le code publié).

const API = 'https://api.anthropic.com/v1/messages';
const MODEL = 'claude-opus-5-5';
const KEY_STORAGE = 'claude.apiKey';

export const getKey = () => { try { return localStorage.getItem(KEY_STORAGE) || ''; } catch { return ''; } };
export const setKey = k => { try { k ? localStorage.setItem(KEY_STORAGE, k.trim()) : localStorage.removeItem(KEY_STORAGE); } catch { /* */ } };
export const hasKey = () => !!getKey();
// Lire dès la prise de photo (sinon, un bouton « Lire avec Claude » laisse le choix photo par photo).
export const autoRead = () => { try { return localStorage.getItem('ocr.auto') !== '0'; } catch { return true; } };
export const setAutoRead = on => { try { localStorage.setItem('ocr.auto', on ? '1' : '0'); } catch { /* */ } };

const SYSTEM = `Tu lis des photos de chèques et de lettres de change normalisées (LCN) marocains pour une application de trésorerie personnelle.
Renvoie uniquement les informations visibles sur le document, sans rien inventer.

Repères :
- Chèque : montant en chiffres (souvent dans une case « DH ») et en toutes lettres ; « Payez contre ce chèque » ; « à l'ordre de » (bénéficiaire) ; lieu et date ; signature du tireur ; numéro du chèque imprimé (souvent 7 chiffres, aussi dans la ligne CMC7 en bas).
- LCN : mention « Lettre de change normalisée » ; champ « échéance » ; montant ; tireur, tiré, bénéficiaire ; numéro imprimé.
- Montant : prends le montant en chiffres et vérifie-le avec le montant en lettres. S'ils diffèrent, retiens le montant en lettres et signale l'écart dans « remarque ». Nombre décimal en dirhams, sans espace ni devise. 0 si illisible.
- date_echeance : pour une LCN, la date d'échéance ; pour un chèque, la date écrite sur le chèque. Les dates marocaines s'écrivent JJ/MM/AAAA : convertis en AAAA-MM-JJ. Chaîne vide si absente ou illisible.
- beneficiaire : à qui le document est payable (« à l'ordre de » / bénéficiaire). tireur : qui a signé / émis le document. Chaîne vide si inconnu.
- numero : le numéro imprimé du chèque ou de la LCN, chiffres uniquement. banque : nom de la banque imprimé.
- Écriture manuscrite difficile : donne ta meilleure lecture et baisse « confiance ».
- lisible = false si l'image n'est pas un chèque ou une LCN, ou si elle est inexploitable (floue, coupée).
- remarque : une phrase courte en français pour l'utilisateur (doute, écart, champ illisible), ou chaîne vide.`;

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['lisible', 'type', 'montant', 'date_echeance', 'beneficiaire', 'tireur', 'numero', 'banque', 'confiance', 'remarque'],
  properties: {
    lisible: { type: 'boolean' },
    type: { type: 'string', enum: ['cheque', 'lcn', 'inconnu'] },
    montant: { type: 'number' },
    date_echeance: { type: 'string', description: 'AAAA-MM-JJ ou chaîne vide' },
    beneficiaire: { type: 'string' },
    tireur: { type: 'string' },
    numero: { type: 'string' },
    banque: { type: 'string' },
    confiance: { type: 'string', enum: ['haute', 'moyenne', 'basse'] },
    remarque: { type: 'string' }
  }
};

const blobToBase64 = blob => new Promise((resolve, reject) => {
  const fr = new FileReader();
  fr.onload = () => resolve(String(fr.result).split(',')[1]);
  fr.onerror = () => reject(new Error('Photo illisible.'));
  fr.readAsDataURL(blob);
});

async function call(body) {
  const key = getKey();
  if (!key) throw new Error('Ajoutez votre clé API Claude dans Réglages.');
  let res;
  try {
    res = await fetch(API, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
        'anthropic-beta': 'server-side-fallback-2026-07-01',
        'anthropic-dangerous-direct-browser-access': 'true'
      },
      body: JSON.stringify({ model: MODEL, fallbacks: 'default', ...body })
    });
  } catch {
    throw new Error('Pas de connexion internet : la lecture automatique a besoin du réseau.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (data.error && data.error.message) || '';
    if (res.status === 401) throw new Error('Clé API refusée. Vérifiez-la dans Réglages.');
    if (res.status === 429) throw new Error('Trop de demandes pour le moment. Réessayez dans une minute.');
    if (/credit|balance/i.test(msg)) throw new Error('Crédit API épuisé. Rechargez votre compte sur platform.claude.com.');
    if (res.status >= 500 || res.status === 529) throw new Error('Le service Claude est momentanément indisponible. Réessayez.');
    throw new Error('Lecture impossible (' + res.status + ') : ' + msg);
  }
  if (data.stop_reason === 'refusal') throw new Error('La lecture de cette image a été refusée. Saisissez les champs à la main.');
  if (data.stop_reason === 'max_tokens') throw new Error('Réponse incomplète. Réessayez.');
  return data;
}

async function readImage(blob, system, schema, prompt, effort) {
  const data64 = await blobToBase64(blob);
  const msg = await call({
    max_tokens: 16000,
    output_config: { effort, format: { type: 'json_schema', schema } },
    system,
    messages: [{
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: blob.type || 'image/jpeg', data: data64 } },
        { type: 'text', text: prompt }
      ]
    }]
  });
  const text = (msg.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
  try { return JSON.parse(text); } catch { throw new Error('Réponse illisible. Réessayez.'); }
}

// Lit la photo d'un chèque ou d'une LCN et renvoie les champs reconnus.
export const readCheque = blob => readImage(blob, SYSTEM, SCHEMA, 'Lis ce document et renvoie ses champs.', 'medium');

const SYSTEM_TICKET = `Tu lis des photos de tickets de caisse et de factures marocains pour une application de suivi des dépenses personnelles.
Renvoie uniquement les informations visibles, sans rien inventer.

Repères :
- montant : le TOTAL payé (TTC, « Total », « Net à payer », « Montant dû »), pas un sous-total ni la TVA ni le rendu monnaie. Nombre décimal en dirhams, sans espace ni devise. 0 si illisible.
- date : date d'achat. Les dates marocaines s'écrivent JJ/MM/AAAA : convertis en AAAA-MM-JJ. Chaîne vide si absente ou illisible.
- commercant : nom de l'enseigne ou du commerçant, court (ex. « Marjane », « Pharmacie Al Amal »). Chaîne vide si inconnu.
- categorie : l'identifiant de la catégorie la plus adaptée parmi celles fournies, d'après le type de commerce et les articles.
- lisible = false si l'image n'est pas un ticket ou une facture, ou si elle est inexploitable.
- remarque : une phrase courte en français pour l'utilisateur (doute, plusieurs totaux, champ illisible), ou chaîne vide.`;

// Lit un ticket de caisse. cats : [{ id, nom }] (catégories de l'utilisateur).
export function readTicket(blob, cats) {
  const schema = {
    type: 'object', additionalProperties: false,
    required: ['lisible', 'montant', 'date', 'commercant', 'categorie', 'confiance', 'remarque'],
    properties: {
      lisible: { type: 'boolean' },
      montant: { type: 'number' },
      date: { type: 'string', description: 'AAAA-MM-JJ ou chaîne vide' },
      commercant: { type: 'string' },
      categorie: { type: 'string', enum: cats.map(c => c.id) },
      confiance: { type: 'string', enum: ['haute', 'moyenne', 'basse'] },
      remarque: { type: 'string' }
    }
  };
  const list = cats.map(c => `- ${c.id} : ${c.nom}`).join('\n');
  return readImage(blob, SYSTEM_TICKET, schema, 'Catégories disponibles (identifiant : nom) :\n' + list + '\n\nLis ce ticket et renvoie ses champs.', 'low');
}

// Vérifie que la clé fonctionne (petite requête).
export async function testKey() {
  await call({ max_tokens: 2000, output_config: { effort: 'low' }, messages: [{ role: 'user', content: 'Réponds simplement : OK' }] });
  return true;
}
