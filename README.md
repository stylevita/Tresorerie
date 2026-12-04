# Trésorerie Perso

Application personnelle (PWA pour iPhone et Android) pour anticiper les chèques, LCN et charges récurrentes, et suivre ses dépenses.

- Conception : [CONCEPTION.md](CONCEPTION.md)
- Maquette : [maquette.html](maquette.html)
- Appli en ligne : https://stylevita.github.io/Tresorerie/

## Installer sur l'iPhone

1. Ouvrir l'adresse ci-dessus dans **Safari**.
2. Toucher **Partager** → **Sur l'écran d'accueil**.
3. Toujours ouvrir l'appli depuis cette icône.

## Installer sur Android

1. Ouvrir l'adresse ci-dessus dans **Chrome**.
2. Toucher **⋮** (en haut à droite) → **Installer l'application** (ou **Ajouter à l'écran d'accueil**).
3. Toujours ouvrir l'appli depuis cette icône.

## Organisation de l'appli

| Onglet | À quoi il sert |
|---|---|
| **Accueil** | Soldes, « Disponible jusqu'à la fin du mois », 3 alertes au plus, ce qui sort et rentre bientôt |
| **Échéances** | Ce qui arrive : chèques, LCN, récurrents (avec leur coût par mois et par an). La recherche couvre tout : chèques, récurrents, dépenses, dettes |
| **+** | Ajouter un chèque ou une LCN, un récurrent, une dépense, une dette |
| **Mois** | Bilan de chaque mois passé (récurrents, chèques et LCN, dépenses, entrées) avec son détail, le mois en cours, les mois à venir ; vue « Tous les mois » |
| **Dettes** | Ce qui reste à payer, par personne ou organisme |
| **Gérer** (en haut à droite) | Comptes, catégories et budgets, export, sécurité et sauvegarde |

Pour retrouver ses données sur un nouveau téléphone : écran d'accueil de l'appli → **Restaurer depuis Google Drive ou OneDrive**, ou **Importer un fichier de sauvegarde**.
Utiliser un seul téléphone à la fois : deux téléphones écriraient chacun leur version dans la même sauvegarde.

## Sauvegarde automatique : Google Drive ou OneDrive

Gérer (bouton en haut à droite) → **Sauvegarde automatique** → choisir le service. Un seul service à la fois ; « Se déconnecter » permet d'en changer
(la première sauvegarde sur le nouveau service vérifie s'il en contient déjà une et demande quoi faire).

| | Google Drive | OneDrive |
|---|---|---|
| Dossier | `Trésorerie Perso` dans Mon Drive (visible) | `Applications/<nom de l'appli>` |
| Droit demandé | `drive.file` : seulement les fichiers créés par l'appli | `Files.ReadWrite.AppFolder` : seulement son dossier |
| Durée de connexion | jeton d'1 h, renouvelé par un aller-retour discret chez Google | jeton de 24 h, idem chez Microsoft |
| Réglage | `GOOGLE_CLIENT_ID` dans `config.js` | `CLIENT_ID` dans `config.js` |

### Créer la clé Google (une fois)

Sur https://console.cloud.google.com, avec son compte Google :

1. **Créer un projet** (ex. « Tresorerie Perso »).
2. **API et services → Bibliothèque** → « Google Drive API » → **Activer**.
3. **API et services → Écran de consentement OAuth** (ou « Google Auth Platform ») : type **Externe**, nom de l'appli, e-mail ; dans **Accès aux données**, ajouter le champ d'application `.../auth/drive.file` ; dans **Audience**, ajouter son adresse Gmail comme utilisateur test, puis **Publier l'application** (aucune validation Google n'est demandée pour `drive.file`).
4. **Identifiants → Créer des identifiants → ID client OAuth** : type **Application Web** ;
   - origines JavaScript autorisées : `https://stylevita.github.io`
   - URI de redirection autorisés : `https://stylevita.github.io/Tresorerie/`
5. Copier l'**ID client** (`….apps.googleusercontent.com`, pas le « code secret ») dans `GOOGLE_CLIENT_ID` (`config.js`), changer `VERSION` et `CACHE`, publier.

## Structure

| Fichier | Rôle |
|---|---|
| `index.html` | Page de l'appli |
| `app.js` | Écrans et logique |
| `config.js` | ID d'application Microsoft, ID client Google, version |
| `lib/db.js` | Stockage local (IndexedDB) |
| `lib/backup.js` | Sauvegarde automatique, restauration, fichier de secours |
| `lib/cloud.js` | Choix du service de sauvegarde (aiguillage) |
| `lib/gdrive.js` | Connexion Google et fichiers Google Drive |
| `lib/onedrive.js` | Connexion Microsoft et fichiers OneDrive |
| `lib/platform.js` | iPhone ou Android : textes adaptés (Face ID / empreinte, partage) |
| `sw.js` | Mode hors connexion |
| `manifest.webmanifest`, `icons/` | Installation sur l'écran d'accueil |

Aucune compilation : on modifie les fichiers et on pousse sur `main`, GitHub Pages publie.
Pour forcer la mise à jour sur les téléphones, changer `VERSION` dans `config.js` et `CACHE` dans `sw.js`.
