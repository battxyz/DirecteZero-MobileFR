# DirecteZero Mobile

Client mobile alternatif léger, rapide et hors-ligne pour **ÉcoleDirecte**, conçu pour les élèves de collège et de lycée.

## Objectifs

- **Rapidité et sobriété** : interface minimaliste sans fonctions superflues.
- **Calcul des moyennes** : prise en compte des niveaux scolaires (*Collège*, *Seconde*, *Première*, *Terminale*), des modes de coefficients (*ED* / *Bac*), simulateur *What-If* et calcul d'objectif (*Sniper*).
- **Mode hors-ligne** : mise en cache locale des données (`localStorage`) pour consulter notes, devoirs et emploi du temps sans connexion active.
- **Respect de la vie privée** : communication directe avec l'API ÉcoleDirecte via `CapacitorHttp`, stockage local sur l'appareil, sans serveur intermédiaire ni suivi.

## Stack technique

- **Mobile** : Capacitor (`@capacitor/core`, `@capacitor/android`, `@capacitor/app`)
- **Frontend** : HTML / CSS / JavaScript vanilla
  - `www/js/ed_client.js` — authentification (GTK, 2FA, reconnexion), récupération des notes, devoirs, pièces jointes et emploi du temps
  - `www/js/grade_math.js` — calcul des moyennes, simulations et objectifs
  - `www/js/storage.js` — cache local, préférences, thèmes et éléments locaux
  - `www/js/app.js` — logique d'interface et navigation

## Build APK via GitHub Actions

Le workflow `.github/workflows/build-apk.yml` génère le projet Android et compile un APK debug automatiquement à chaque *push* sur la branche principale ou via lancement manuel (*workflow_dispatch*). L'archive contenant `app-debug.apk` est disponible dans l'onglet **Actions → Artifacts**.

## Statut

Projet open-source en développement actif.
