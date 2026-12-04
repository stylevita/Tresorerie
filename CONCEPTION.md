# Trésorerie Perso — Conception

Application personnelle sur iPhone et Android pour **anticiper les paiements à venir** (chèques, LCN, charges récurrentes) et **comprendre ses dépenses** afin de les optimiser.

Maquette cliquable : https://claude.ai/artifact/J67ZvXHaSkvssiZSQoajW8 (fichier `maquette.html`)

---

## 1. Décisions prises

| Sujet | Décision |
|---|---|
| Plateforme | iPhone, sans Mac → **PWA** installée depuis Safari (« Sur l'écran d'accueil ») ; aussi Android (Chrome → « Installer l'application »), textes adaptés (empreinte au lieu de Face ID, Google Agenda) |
| Hébergement | **GitHub Pages** (gratuit, https) |
| Notifications | Pas de notifications push. **Centre d'alertes dans l'appli** + option **rappel dans le Calendrier iPhone** (fichier .ics avec alarme la veille) |
| Usage | Personnel, un seul compte bancaire, devise DH |
| Effets | Surtout **émis** ; **reçus** possibles |
| Photo | Photo du chèque / de la LCN, compressée |
| Catégories | Liste prédéfinie modifiable |
| Dépenses quotidiennes | **Déduites du solde** par défaut ; case « payé en espèces » pour les exclure |
| Sauvegarde | **Automatique sur Google Drive ou OneDrive** (au choix, un seul à la fois) + sauvegarde manuelle de secours |
| Export | Excel (.xlsx) |
| Lecture des chèques | **IA Claude** (`claude-opus-5-5`, vision + JSON structuré) à la prise de photo ; clé API saisie dans Réglages, stockée sur le téléphone ; l'utilisateur vérifie avant d'enregistrer |
| Priorité | Simplicité : 4 onglets + bouton d'ajout, ajout en 3 taps maximum |
| Dettes | Onglet dédié ; Réglages passe dans un bouton en haut à droite (5 éléments maximum dans la barre du bas) |
| Organisation (v0.16) | Chaque chose à un seul endroit : **Échéances** = ce qui arrive (y compris la liste des récurrents) ; **Mois** = ce qui s'est passé et ce qui est engagé, mois par mois (remplace « Dépenses » et la vue « Par mois ») ; **Gérer** = les réglages. Vocabulaire : « Payé » (au lieu de « Réglé »), « Mettre à jour » (au lieu de « Recaler ») |
| Paiement d'un récurrent | À chaque échéance, choix « Payé avec : banque(s) ou espèces », proposé selon l'habitude du récurrent ; case « Retenir pour les prochaines fois » |

---

## 2. Écrans

| Onglet | Contenu |
|---|---|
| **Accueil** | Solde actuel (« Mettre à jour »), **Disponible jusqu'à la fin du mois** (point le plus bas du solde bancaire prévu), 3 alertes au plus (« Voir les N alertes »), carte « <mois précédent> en bref » les 10 premiers jours du mois, à sortir / à recevoir (aujourd'hui · 7 j · 30 j), courbe du solde prévu sur 30 jours |
| **Échéances** | À venir uniquement. Liste groupée : en retard, aujourd'hui, 7 prochains jours, semaine suivante, dans le mois, plus tard. Filtres : tout, chèques, LCN, **récurrents** (la liste des récurrents, coût par mois et par an). Recherche sur tout : chèques, LCN, récurrents, dépenses, dettes |
| **+** | Chèque/LCN · Charge récurrente · Dépense du jour · Dette |
| **Mois** | Navigation ‹ › de mois en mois. **Mois passé** : bilan réel (récurrents, chèques et LCN, dépenses, entrées), chaque total ouvre son détail avec la répartition banque / espèces, dépenses par catégorie, poste en hausse. **Mois en cours** : déjà sorti, reste prévu, budgets, dépenses favorites, « Ajouter une dépense ». **Mois à venir** : déjà engagé (chèques et LCN, récurrents). Vue **Tous les mois** : une carte par mois |
| **Dettes** | Reste à payer total, liste des dettes en cours (envers qui, commentaire, reste, barre payé / à venir), dettes soldées. Fiche d'une dette : montants, paiements liés, « Ajouter un paiement » (chèque ou LCN, en plusieurs fois, dépense) |
| **Gérer** (bouton en haut) | Comptes (banques, espèces, mise à jour des soldes, dépôt / retrait), catégories et budgets, export (Excel, Calendrier), sécurité et sauvegarde (verrouillage, Google Drive ou OneDrive, fichier de secours) |

---

## 3. Modèle de données

**Effet** (chèque ou LCN)
`id, type (cheque|lcn), sens (emis|recu), montant, dateEcheance, tiers, numero?, note?, photoId?, statut (avenir|reporte|debite|rejete), dateStatut?, detteId?, creeLe, modifieLe`

**Recurrent**
`id, libelle, categorieId, montant, estime (bool), sens (sortie|entree), frequence (hebdo|mensuel|trimestriel|annuel), jour, dateDebut, dateFin?, actif, auto (bool), espece (bool), banque?, detteId?, creeLe, modifieLe`
`espece` : payé ou reçu en espèces (jamais automatique, hors prévisions bancaires). `detteId` : récurrent qui rembourse une dette (sorties seulement).

**Occurrence** (seulement quand une échéance récurrente est réglée, sautée ou ajustée ; clé `recurrentId|AAAA-MM-JJ`)
`id, statut (debite = réglée | annule = sautée ou n'a pas eu lieu | prevu), montant?, auto (bool), confirme (bool), espece (bool), banque?, detteId?, rouvert (bool), regleLe?`
L'échéance réglée garde l'endroit d'où l'argent est sorti (espèces ou banque) et la dette remboursée : l'annulation remet l'argent au bon endroit, même si le récurrent a changé depuis.

**Depense**
`id, montant, categorieId, date, note?, espece (bool), detteId?, creeLe, modifieLe`

**Dette** (base locale version 2)
`id, creancier (personne ou organisme), montant (initial), date, note? (commentaire), creeLe, modifieLe`
Un chèque ou une LCN **émis**, ou une dépense, rembourse une dette quand il porte son `detteId` (liste déroulante « Lier à une dette » dans les formulaires).

**Categorie**
`id, nom, couleur, ordre, archivee`

**Compte**
`banques [{ id, nom, rib, solde, recalage }], solde (total), especes, recalage, autoDepuis, retardDepuis`
`retardDepuis` : date à partir de laquelle une échéance non automatique non réglée est « en retard » (jour de la mise à jour v0.13.0 pour les données existantes).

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
- **Automatique** : appliqué au solde le lendemain de l'échéance (prélèvement, virement de salaire).
- **Non automatique ou en espèces** : chaque échéance se marque « payée » (en choisissant banque ou espèces) (✓ rapide, ou depuis sa fiche avec le montant réel). Tant qu'elle ne l'est pas, une échéance passée est **en retard** : elle compte aujourd'hui dans les prévisions et déclenche une alerte. Elle peut aussi être ignorée (n'a pas eu lieu) ; une échéance future peut être sautée.
- **Espèces** : le règlement sort des espèces ; ces échéances ne comptent pas dans le solde bancaire prévu ni dans la vue d'une banque.
- **Annuler un règlement** remet l'argent là d'où il est sorti ; l'échéance redevient à payer.
- **Modifier un récurrent** sans changer son calendrier garde sa date de départ (les mois passés ne bougent pas). Si la fréquence ou le jour change et qu'il a déjà un historique, l'ancien s'arrête la veille et un nouveau prend le relais.

**Dettes**
```
Payé     = chèques/LCN liés débités + dépenses liées + échéances de récurrent réglées
À venir  = chèques/LCN liés « à venir » ou « reporté »
Reste    = montant initial − payé − à venir
```
Les échéances futures d'un récurrent lié ne sont pas déduites : elles comptent une fois réglées. Le formulaire propose le nombre d'échéances pour solder et la date de la dernière (ajustée au reste). Une alerte signale une dette soldée dont le récurrent est encore actif.
Un chèque ou une LCN rejeté ne compte plus. « Couverte » : reste ≤ 0 mais des effets restent à débiter. « Soldée » : payé ≥ montant initial. Supprimer une dette garde ses paiements (sans lien). La dette elle-même ne change pas le solde : seuls ses paiements le font.

**Bilan d'un mois (onglet Mois)**
- Récurrents = échéances (sorties) du mois **payées** (marquées payées, prélevées automatiquement, ou antérieures au suivi = « sans suivi »). En retard, à venir et ignorées : affichées en gris, non comptées.
- Chèques et LCN = effets émis dont l'**échéance** tombe dans le mois, **débités**. En retard, à venir, rejetés : affichés, non comptés.
- Dépenses = dépenses saisies du mois.
- Entrées = échéances de revenus reçues + effets reçus encaissés.
- Chaque ligne indique comment elle a été payée (banque ou espèces) ; un récurrent payé compte sur la banque ou les espèces choisies au paiement.
- Avec le filtre par banque, seul ce qui est passé par cette banque est compté.
- Hausse signalée : catégorie à +30 % ou plus vs mois précédent (si ≥ 100 DH le mois précédent).

**Disponible jusqu'à la fin du mois (Accueil)** = le point le plus bas du solde bancaire prévu entre aujourd'hui et la fin du mois.

---

## 5. Alertes (calculées à chaque ouverture)

| Niveau | Alerte |
|---|---|
| Rouge | Effet en retard (échéance passée, non confirmé) |
| Rouge | Échéance de récurrent non automatique en retard (regroupées par récurrent) |
| Rouge | Provision insuffisante : premier jour où le solde prévu passe sous 0 dans les 30 jours, avec le plus gros manque sur la période |
| Orange | À payer aujourd'hui (nombre + total) |
| Orange | Récurrent automatique estimé prélevé dans les 7 derniers jours : montant réel à confirmer |
| Bleu | Dette soldée alors qu'un récurrent la rembourse encore |
| Bleu | Sauvegarde : dernière sauvegarde réussie il y a plus de 7 jours, ou connexion Google Drive / OneDrive à renouveler |

---

## 6. Sauvegarde automatique (Google Drive ou OneDrive)

- Service au choix dans Réglages → Sauvegarde (`lib/cloud.js` aiguille vers `lib/gdrive.js` ou `lib/onedrive.js`, même interface). Une connexion réussie à un service déconnecte l'autre.
- **Google Drive** : connexion Google une fois (OAuth 2.0, flux « jeton » par redirection, sans serveur). Droit demandé : `drive.file` → l'appli ne voit que les fichiers qu'elle a créés, dans le dossier visible `Trésorerie Perso` de Mon Drive (retrouvé par une propriété cachée, même renommé ou déplacé). Pas de jeton de renouvellement : le jeton dure 1 h, puis aller-retour discret chez Google (`prompt=none`) à l'ouverture ou au retour dans l'appli, jamais pendant une saisie. Si Google refuse (session fermée), alerte « Reconnectez Google Drive », sans nouvel essai automatique.
- **OneDrive** : connexion Microsoft une fois (flux PKCE, sans serveur). Droit demandé : **dossier de l'application uniquement** (`Files.ReadWrite.AppFolder`) → l'appli ne voit que `OneDrive/Applications/Trésorerie Perso/`.
- Changement de service : l'état de sauvegarde retient le service (`meta.backup.provider`) ; au premier envoi sur le nouveau, l'appli cherche une sauvegarde existante (conflit → restaurer ou remplacer) et renvoie toutes les photos.
- Déclenchement : à l'ouverture et quelques secondes après chaque modification (si en ligne).
- Fichiers :
  - `donnees.json` : toutes les données (hors photos), écrasé à chaque fois ;
  - `historique/AAAA-MM-JJ.json` : une copie par jour, les 30 dernières conservées ;
  - `photos/<id>.jpg` : envoyées une seule fois.
- Restauration : après réinstallation, « Restaurer depuis Google Drive ou OneDrive » → choix de la version (dernière ou une date).
- Si la connexion expire : alerte « Reconnectez … » (un tap). Les modifications restent sur le téléphone et partent à la reconnexion.
- Secours : sauvegarde manuelle (fichier via la feuille de partage → Drive, OneDrive, Fichiers…) et import d'un fichier.
- Restauration et import **tout ou rien** : les données sont remplacées en une seule transaction (une erreur ne laisse rien à moitié effacé). Une copie des données d'avant est gardée sur le téléphone (`meta.avantImport`, hors sauvegarde) : Réglages → Sauvegarde → « Revenir à ces données ».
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
| Connexion Google Drive | OAuth 2.0 (jeton par redirection) écrit à la main (`lib/gdrive.js`) + API Drive v3 |
| Export Excel | Générateur .xlsx maison (`lib/xlsx.js`, sans bibliothèque) |
| Rappels Calendrier | Fichiers .ics (`lib/ics.js`), alarme la veille à 9 h, récurrents en événements répétés ; sur Android, liens « nouvel événement » de Google Agenda |
| Hébergement | GitHub Pages, publié depuis la branche `main` |

**Limite connue** : pour une appli web, Microsoft limite le jeton de renouvellement à 24 h, et Google n'en donne pas (jeton d'1 h). Au-delà, l'appli fait un aller-retour discret chez Microsoft ou chez Google (sans saisie si la session est ouverte). L'étape 0 vérifie que ça marche sur l'iPhone.

---

## 8. Mise en place (côté utilisateur)

1. **GitHub** : créer un compte (si besoin) et un dépôt `tresorerie` → j'y pousse le code, GitHub Pages publie l'appli à `https://<pseudo>.github.io/tresorerie/`.
2. **Microsoft** : inscrire l'appli (gratuit) sur le portail Microsoft Entra avec votre compte Microsoft :
   - type « Application monopage (SPA) » ;
   - comptes : « Comptes Microsoft personnels » ;
   - adresse de retour : l'adresse GitHub Pages ;
   - noter l'**ID d'application (client)** et me le donner (ce n'est pas un secret).
   Je guiderai chaque écran au moment voulu.
3. **Google** (pour Google Drive) : créer un « ID client OAuth » de type Application Web dans Google Cloud (étapes dans le README) et me le donner (pas un secret non plus).

---

## 9. Plan de développement

| Étape | Contenu | Résultat |
|---|---|---|
| 0 | Squelette PWA sur GitHub Pages + test de connexion OneDrive sur l'iPhone | On sait que la sauvegarde automatique marche |
| 1 | Stockage local, chèques/LCN (photo, statuts), récurrents, solde, Accueil, Échéances, alertes | Le cœur : anticiper les paiements |
| 2 | Sauvegarde OneDrive automatique + restauration + sauvegarde manuelle | Données protégées |
| 3 | Dépenses, catégories, statistiques du mois | Comprendre ses dépenses |
| 4 | Export Excel, rappels Calendrier (.ics), finitions | Version complète |


## 10. État d’avancement (04/12/2026)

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
| Récurrents : échéance réglée / en retard, paiement en espèces, lien à une dette, annuler un règlement, sauter une échéance, historique ; corrections (montant ajusté, historique gardé à la modification, échéancier sur la bonne banque, saisie des montants, restauration, photo remplacée) | ✅ v0.13.0 |
| Solde à découvert (bouton ±), historique complet d’un récurrent avec totaux, restauration et import « tout ou rien » avec retour aux données d’avant | ✅ v0.14.0 |
| Android : textes adaptés (empreinte, partage, Google Agenda) ; sauvegarde automatique au choix sur Google Drive ou OneDrive | ✅ v0.15.0 · ID client Google ajouté en v0.15.1 |
| Réorganisation : onglet Mois (bilan mensuel des mois passés avec détail, mois en cours, mois à venir, tous les mois), récurrents dans Échéances, recherche sur tout, « Payé avec » banque ou espèces pour les récurrents, Disponible jusqu'à la fin du mois, Gérer | ✅ v0.16.0 |
