# Trésorerie Perso — Conception

Application personnelle sur iPhone pour **anticiper les paiements à venir** (chèques, LCN, charges récurrentes) et **comprendre ses dépenses** afin de les optimiser.

Maquette cliquable : https://claude.ai/artifact/J67ZvXHaSkvssiZSQoajW8 (fichier `maquette.html`)

---

## 1. Décisions prises

| Sujet | Décision |
|---|---|
| Plateforme | iPhone, sans Mac → **PWA** installée depuis Safari (« Sur l'écran d'accueil ») |
| Hébergement | **GitHub Pages** (gratuit, https) |
| Notifications | Pas de notifications push. **Centre d'alertes dans l'appli** + option **rappel dans le Calendrier iPhone** (fichier .ics avec alarme la veille) |
| Usage | Personnel, un seul compte bancaire, devise DH |
| Effets | Surtout **émis** ; **reçus** possibles |
| Photo | Photo du chèque / de la LCN, compressée |
| Catégories | Liste prédéfinie modifiable |
| Dépenses quotidiennes | **Déduites du solde** par défaut ; case « payé en espèces » pour les exclure |
| Sauvegarde | **Automatique sur OneDrive** (connexion Microsoft) + sauvegarde manuelle de secours |
| Export | Excel (.xlsx) |
| Lecture des chèques | **IA Claude** (`claude-opus-5-5`, vision + JSON structuré) à la prise de photo ; clé API saisie dans Réglages, stockée sur le téléphone ; l'utilisateur vérifie avant d'enregistrer |
| Priorité | Simplicité : 4 onglets, ajout en 3 taps maximum |
| Dettes | Onglet dédié ; Réglages passe dans un bouton en haut à droite (5 éléments maximum dans la barre du bas) |

---

## 2. Écrans

| Onglet | Contenu |
|---|---|
| **Accueil** | Solde actuel (recalable), solde prévu à 7 jours et en fin de mois, alertes, à sortir / à recevoir (aujourd'hui · 7 j · 30 j), courbe du solde prévu sur 30 jours |
| **Échéances** | Liste groupée : en retard, aujourd'hui, 7 prochains jours, semaine suivante, dans le mois, plus tard. Filtres : chèques, LCN, récurrents, historique |
| **+** | Chèque/LCN · Charge récurrente · Dépense du jour · Dette |
| **Dépenses** | Total du mois vs mois précédent, répartition fixe / chèques-LCN / quotidien, barres par catégorie, poste en plus forte hausse, détail par jour |
| **Dettes** | Reste à payer total, liste des dettes en cours (envers qui, commentaire, reste, barre payé / à venir), dettes soldées. Fiche d'une dette : montants, paiements liés, « Ajouter un paiement » (chèque ou LCN, en plusieurs fois, dépense) |
| **Réglages** (bouton en haut) | Solde, sauvegarde OneDrive, restauration, export Excel, rappels Calendrier, récurrents, catégories |

---

## 3. Modèle de données

**Effet** (chèque ou LCN)
`id, type (cheque|lcn), sens (emis|recu), montant, dateEcheance, tiers, numero?, note?, photoId?, statut (avenir|reporte|debite|rejete), dateStatut?, detteId?, creeLe, modifieLe`

**Recurrent**
`id, libelle, categorieId, montant, estime (bool), sens (sortie|entree), frequence (hebdo|mensuel|trimestriel|annuel), jour, dateDebut, dateFin?, actif, creeLe, modifieLe`

**Occurrence** (seulement quand une échéance récurrente est confirmée ou modifiée)
`recurrentId, date, statut (debite|confirme), montantReel?`

**Depense**
`id, montant, categorieId, date, note?, espece (bool), detteId?, creeLe, modifieLe`

**Dette** (base locale version 2)
`id, creancier (personne ou organisme), montant (initial), date, note? (commentaire), creeLe, modifieLe`
Un chèque ou une LCN **émis**, ou une dépense, rembourse une dette quand il porte son `detteId` (liste déroulante « Lier à une dette » dans les formulaires).

**Categorie**
`id, nom, couleur, ordre, archivee`

**Compte**
`solde, dateRecalage, derniereSauvegarde, rappelCalendrierParDefaut`

**Photo**
`id, blob (JPEG ~150 Ko)`

---

## 4. Règles de calcul

**Solde actuel**
- Repart du dernier **recalage** (solde réel saisi depuis la banque).
- Diminue/augmente quand un effet ou un récurrent est marqué *débité / encaissé*.
- Diminue à chaque dépense **non** payée en espèces.

**Solde prévu au jour J**
```
Solde actuel
 − effets émis « à venir » ou « reporté » d'échéance ≤ J
 + effets reçus « à venir » ou « reporté » d'échéance ≤ J
 − occurrences de récurrents (sorties) entre aujourd'hui et J, non débitées
 + occurrences de récurrents (entrées) entre aujourd'hui et J, non reçues
```
Un effet dont l'échéance est passée mais pas confirmé compte **aujourd'hui** et apparaît « en retard ».

**Récurrents** : le jour est ramené au dernier jour du mois si besoin (ex. 31 → 30 novembre). Un montant estimé confirmé devient la nouvelle estimation.

**Dettes**
```
Payé     = chèques/LCN liés débités + dépenses liées
À venir  = chèques/LCN liés « à venir » ou « reporté »
Reste    = montant initial − payé − à venir
```
Un chèque ou une LCN rejeté ne compte plus. « Couverte » : reste ≤ 0 mais des effets restent à débiter. « Soldée » : payé ≥ montant initial. Supprimer une dette garde ses paiements (sans lien). La dette elle-même ne change pas le solde : seuls ses paiements le font.

**Statistiques du mois**
- Charges fixes = occurrences des récurrents (sorties) du mois
- Chèques/LCN = effets émis du mois, hors rejetés
- Quotidien = dépenses saisies
- Hausse signalée : catégorie à +30 % ou plus vs mois précédent (si ≥ 100 DH le mois précédent)

---

## 5. Alertes (calculées à chaque ouverture)

| Niveau | Alerte |
|---|---|
| Rouge | Effet en retard (échéance passée, non confirmé) |
| Rouge | Provision insuffisante : premier jour où le solde prévu passe sous 0 dans les 30 jours, avec le montant manquant |
| Orange | À payer aujourd'hui (nombre + total) |
| Orange | Récurrent estimé prélevé dans les 7 derniers jours : montant réel à confirmer |
| Bleu | Sauvegarde : dernière sauvegarde réussie il y a plus de 7 jours, ou connexion OneDrive à renouveler |

---

## 6. Sauvegarde OneDrive automatique

- Connexion Microsoft une fois (MSAL.js, flux PKCE, sans serveur). Droit demandé : **dossier de l'application uniquement** (`Files.ReadWrite.AppFolder`) → l'appli ne voit que `OneDrive/Applications/Trésorerie Perso/`.
- Déclenchement : à l'ouverture et quelques secondes après chaque modification (si en ligne).
- Fichiers :
  - `donnees.json` : toutes les données (hors photos), écrasé à chaque fois ;
  - `historique/AAAA-MM-JJ.json` : une copie par jour, les 30 dernières conservées ;
  - `photos/<id>.jpg` : envoyées une seule fois.
- Restauration : après réinstallation, « Restaurer depuis OneDrive » → choix de la version (dernière ou une date).
- Si la connexion expire : alerte « Reconnecter OneDrive » (un tap). Les modifications restent sur le téléphone et partent à la reconnexion.
- Secours : sauvegarde manuelle (fichier via la feuille de partage → Fichiers → OneDrive) et import d'un fichier.
- `navigator.storage.persist()` demandé au premier lancement.

> ⚠️ Point technique à valider en premier : la connexion Microsoft depuis une PWA en mode écran d'accueil sur iOS (redirection vers login.microsoftonline.com puis retour dans l'appli). On le teste sur le vrai iPhone **avant** de construire le reste.

---

## 7. Choix techniques

Choix : **aucune étape de compilation**. Le code est du JavaScript moderne servi tel quel, sans `node_modules` (qui gonflerait le dossier OneDrive). Modifier l'appli = modifier un fichier et pousser sur GitHub.

| Rôle | Outil |
|---|---|
| Interface | HTML + CSS + JavaScript (modules natifs) |
| PWA (hors connexion, icône, plein écran) | `manifest.webmanifest` + `sw.js` écrits à la main |
| Stockage local | IndexedDB (`lib/db.js`) |
| Connexion OneDrive | OAuth 2.0 + PKCE écrit à la main (`lib/onedrive.js`) + Microsoft Graph |
| Export Excel | Générateur .xlsx maison (`lib/xlsx.js`, sans bibliothèque) |
| Rappels Calendrier | Fichiers .ics (`lib/ics.js`), alarme la veille à 9 h, récurrents en événements répétés |
| Hébergement | GitHub Pages, publié depuis la branche `main` |

**Limite connue** : pour une appli web, Microsoft limite le jeton de renouvellement à 24 h. Au-delà, l'appli fait un aller-retour discret chez Microsoft (sans saisie si la session « Rester connecté » est ouverte). L'étape 0 vérifie que ça marche sur l'iPhone.

---

## 8. Mise en place (côté utilisateur)

1. **GitHub** : créer un compte (si besoin) et un dépôt `tresorerie` → j'y pousse le code, GitHub Pages publie l'appli à `https://<pseudo>.github.io/tresorerie/`.
2. **Microsoft** : inscrire l'appli (gratuit) sur le portail Microsoft Entra avec votre compte Microsoft :
   - type « Application monopage (SPA) » ;
   - comptes : « Comptes Microsoft personnels » ;
   - adresse de retour : l'adresse GitHub Pages ;
   - noter l'**ID d'application (client)** et me le donner (ce n'est pas un secret).
   Je guiderai chaque écran au moment voulu.

---

## 9. Plan de développement

| Étape | Contenu | Résultat |
|---|---|---|
| 0 | Squelette PWA sur GitHub Pages + test de connexion OneDrive sur l'iPhone | On sait que la sauvegarde automatique marche |
| 1 | Stockage local, chèques/LCN (photo, statuts), récurrents, solde, Accueil, Échéances, alertes | Le cœur : anticiper les paiements |
| 2 | Sauvegarde OneDrive automatique + restauration + sauvegarde manuelle | Données protégées |
| 3 | Dépenses, catégories, statistiques du mois | Comprendre ses dépenses |
| 4 | Export Excel, rappels Calendrier (.ics), finitions | Version complète |


## 10. État d'avancement (28/11/2026)

| Étape | État |
|---|---|
| 0 — Squelette + test OneDrive | ✅ |
| 1 — Chèques/LCN, récurrents, solde, alertes, dépenses | ✅ |
| Lecture automatique des chèques (IA Claude) | ✅ |
| 2 — Sauvegarde OneDrive automatique, restauration, fichier de secours | ✅ |
| 4 — Export Excel, rappels Calendrier | ✅ (Calendrier à confirmer sur iPhone) |
| Améliorations (prélèvements automatiques, simulateur, échéancier, solde fin de mois, doublons, numéro suivant, actions rapides, montant d’un mois, recherche, budgets, verrouillage) | ✅ v0.8.0 |
| Dernière échéance des récurrents (crédits, abonnements) : reste à payer, alerte de fin, fin automatique, Calendrier jusqu’à la fin | ✅ v0.9.0 |
| Coût annuel des charges récurrentes, dépenses rapides (un tap, refaire), lecture des tickets de caisse, lecture des photos au choix | ✅ v0.10.0 |
| Dettes : liste par personne ou organisme, paiements liés (chèques, LCN, dépenses), reste à payer, export Excel ; Réglages en haut à droite | ✅ v0.11.0 |
| Multi-banque : comptes (intitulé, RIB, solde), banque sur chèques/LCN/récurrents/dépenses, filtre par banque, provision vérifiée banque par banque, virement entre comptes | ✅ v0.12.0 |
