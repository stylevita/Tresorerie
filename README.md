# Trésorerie Perso

Application personnelle (PWA pour iPhone) pour anticiper les chèques, LCN et charges récurrentes, et suivre ses dépenses.

- Conception : [CONCEPTION.md](CONCEPTION.md)
- Maquette : [maquette.html](maquette.html)
- Appli en ligne : https://stylevita.github.io/Tresorerie/

## Installer sur l'iPhone

1. Ouvrir l'adresse ci-dessus dans **Safari**.
2. Toucher **Partager** → **Sur l'écran d'accueil**.
3. Toujours ouvrir l'appli depuis cette icône.

## Structure

| Fichier | Rôle |
|---|---|
| `index.html` | Page de l'appli |
| `app.js` | Écrans et logique (étape 0 : diagnostic) |
| `config.js` | ID d'application Microsoft, version |
| `lib/db.js` | Stockage local (IndexedDB) |
| `lib/onedrive.js` | Connexion Microsoft et fichiers OneDrive |
| `sw.js` | Mode hors connexion |
| `manifest.webmanifest`, `icons/` | Installation sur l'écran d'accueil |

Aucune compilation : on modifie les fichiers et on pousse sur `main`, GitHub Pages publie.
Pour forcer la mise à jour sur l'iPhone, changer `VERSION` dans `config.js` et `CACHE` dans `sw.js`.
