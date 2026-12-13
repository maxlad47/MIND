# Audit MIND – nuit du 12 au 13 décembre 2026

Audit complet de l'app (PWA musculation et course), sous 10 angles, mené seul pendant la nuit. Règle suivie : corriger et optimiser sans changer ni le design, ni les fonctionnalités, ni les comportements voulus. Ce qui demande ta décision est dans « À valider ».

Point de départ : commit `32bfed5`. Point d'arrivée : le commit qui ajoute ce fichier.

## Résumé

1. **🔴 Perte de données possible, corrigée** : quand le stockage du téléphone était plein (Safari, environ 5 Mo), l'app ne pouvait plus enregistrer sa copie locale, sans rien dire. Au lancement suivant, cette copie périmée pouvait écraser les données du serveur. Corrigé et couvert par des tests (`905d240`).
2. **Aucun secret** dans le code ni dans l'historique git (recherche sur tous les commits) : rien à révoquer. `.env.production` ne contient que des valeurs publiques.
3. **Hors ligne plus fiable et plus léger** : le service worker n'enregistre plus les pages d'erreur, ouvre l'app depuis le cache après 4 s de réseau lent, et met 2,2 Mo de moins en cache (`90b44bb`).
4. **Plus rapide** : la couche IA et la page Admin ne sont plus chargées au démarrage. Lighthouse mobile (build local) : performance 32 → 40, temps de blocage 1 990 → 960 ms (`2f3e42c`).
5. **Restent à décider** : la connexion forcée par lien (faille F-03 de l'audit de sécurité du 6 décembre), une vérification côté serveur, les contrastes du mode clair et le zoom bloqué. Voir « À valider ».

État final : **490 tests réussis** (482 au départ), typecheck et build sans erreur, parcours local réussi dans les 2 thèmes, en sombre et en clair (48 écrans, 0 erreur).

## Notes par angle (/10)

| Angle | Avant | Après | En une ligne |
|---|---|---|---|
| 1. Regard du sportif | 7 | 7,5 | Durée « 1 h 60 » corrigée, zones tactiles, étapes lisibles en mode clair |
| 2. Cybersécurité | 6 | 7 | Données reçues vérifiées, redirections https seulement ; F-03 et CSP à décider |
| 3. Développeur | 6,5 | 7,5 | Code mort supprimé, IA et Admin chargées à la demande |
| 4. Données et persistance | 5 | 8 | Faille de perte de données corrigée, copie locale abîmée gardée à part |
| 5. PWA, hors ligne, compatibilité | 6,5 | 8 | Service worker réécrit, testé hors ligne, réseau lent et mises à jour |
| 6. Accessibilité | 6 | 6,5 | Toutes les cibles ≥ 44 px ; contrastes du mode clair et zoom à décider |
| 7. Cohérence design et textes | 7,5 | 8 | Couleurs des étapes alignées sur le thème ; vocabulaire déjà cohérent |
| 8. Vie privée (RGPD) | 8 | 8 | Export et suppression de compte présents ; attribution des données alimentaires à ajouter |
| 9. Fiabilité et maintenance | 7 | 8 | 8 tests ajoutés, README à jour, 0 `console.log` |
| 10. Dépôt et déploiement | 7 | 8 | `.gitignore` complété ; tests lancés avant chaque mise en ligne |

## Problèmes trouvés et corrections

Gravité : 🔴 critique · 🟠 important · 🟡 mineur.

### 1. Regard du sportif

- 🟡 Une étape de course de 1 h 59 min 50 s s'affichait « 1 h 60 ». **Corrigé** (`94b7789`), avec des tests sur les textes de durée et de distance.
- 🟡 Un champ numérique qui refusait une saisie (par exemple « 12,,5 ») gardait le texte faux à l'écran alors que l'app avait gardé l'ancienne valeur. Il réaffiche maintenant la valeur gardée quand on le quitte. **Corrigé** (`94b7789`).
- 🟡 En mode clair, les étapes « échauffement » (jaune) et « retour au calme » (bleu clair) du détail d'une sortie étaient presque invisibles (contraste 1,3 à 1,6). Elles utilisent maintenant les couleurs d'étapes déjà définies dans l'app. **Corrigé** (`988e752`).
- 🟡 Trois boutons faisaient moins de 44 px (« Tout voir », « + séance » du programme, flèches de jour de la diète). Zone tactile agrandie, rendu identique au pixel près. **Corrigé** (`988e752`).
- Vérifié sans problème : les dates sont calculées en UTC (pas d'effet du changement d'heure), la semaine commence le lundi, l'affichage est en français (`fr-FR`), arrondis des kg et des allures.
- **Non corrigé, à décider** : les cases de charge d'une séance acceptent un poids négatif (voir « À valider »).

### 2. Cybersécurité

- ✅ Aucun secret dans le code ni dans l'historique git (recherche de clés Anthropic, JWT, clés privées, clés Google et GitHub, secrets Supabase sur tous les commits).
- 🟠 L'app affichait toute ligne reçue du serveur, même au nom d'un autre client (faille F-01 de l'audit du 6 décembre, côté affichage). Elle ignore maintenant les lignes dont le propriétaire ne correspond pas, et un type de donnée inconnu ne bloque plus le chargement. **Corrigé côté app** (`bf6e392`). Le contrôle côté serveur reste à faire (« À valider »).
- 🟠 Les liaisons Garmin et Google suivaient n'importe quelle adresse de redirection renvoyée par le serveur. Elles n'acceptent plus que du `https://`. **Corrigé** (`bf6e392`).
- 🟡 Liens externes sans `rel="noopener noreferrer"` (connexion, accord, profil). **Corrigé** (`bf6e392`).
- 🟡 Politique de référent fixée par une balise `<meta>` (GitHub Pages ne permet pas d'en-têtes HTTP). **Fait** (`4d52464`).
- 🟡 `npm audit` : 0 faille dans les dépendances de l'app. 4 failles modérées dans l'outillage de build (`vite-plugin-pwa` → `workbox-build` → `glob`, `minimatch`), sans effet sur le site publié. La correction automatique casserait le build : **non corrigé**, attendre une mise à jour de `vite-plugin-pwa`.
- Pas de `innerHTML` ni de `dangerouslySetInnerHTML` avec des données utilisateur. Aucun script tiers chargé depuis un CDN (donc pas de SRI à ajouter).
- **Non corrigés, à décider** : F-03 (connexion forcée par lien), CSP, F-02 (suppressions diffusées en temps réel), MFA du compte admin.

### 3. Développeur

- 🟠 La couche IA (avec la bibliothèque Zod, environ 85 Ko) était chargée au démarrage alors qu'elle ne sert qu'après le formulaire d'inscription. Elle est chargée à la demande. La page Admin importait des fonctions depuis le Profil, ce qui la tirait dans le fichier principal : fonctions déplacées dans `store.ts`. **Corrigé** (`2f3e42c`).
- 🟡 Code mort supprimé : voir « Ce qui a été supprimé » (`3ac3ccc`).
- Vérifié : aucune régression des commits de la soirée (barre d'onglets, thèmes, écrans de démarrage). Chaque correction a été suivie des tests, du typecheck, du build et d'un parcours local.

### 4. Données et persistance

- 🔴 **Stockage plein = perte de données.** Sur iPhone, le stockage local est limité (environ 5 Mo). Les séries de fréquence cardiaque des courses et le cache de l'admin peuvent le remplir. L'enregistrement échouait alors sans rien dire. Au lancement suivant, l'app prenait la copie restée sur le téléphone, plus ancienne, pour des changements à envoyer, et **écrasait les données plus récentes du serveur**. Maintenant, si l'enregistrement échoue, la copie locale est effacée et l'app recharge tout depuis le serveur. **Corrigé** (`905d240`), avec un test qui échouait avant la correction.
- 🔴 Même risque si la liste de ce qui est déjà synchronisé (`mind.remote.synced.v1`) disparaissait ou était illisible : toute la copie locale aurait été renvoyée au serveur. Ce cas est traité de la même façon. **Corrigé** (`905d240`), avec un test.
- 🟠 Une copie locale abîmée (JSON illisible ou mauvais format) pouvait faire planter l'app au démarrage. Elle est maintenant vérifiée champ par champ, et une copie illisible est gardée à part (`mind.db.v2.illisible`) au lieu d'être perdue. **Corrigé** (`905d240`), avec 3 tests.
- Compatibilité : les anciennes sauvegardes se chargent toujours (les champs inconnus sont conservés, aucun changement de format, donc aucune migration).
- Export : Profil → Mes données exporte tout en JSON. Il n'existe pas de réimport (voir les idées).

### 5. PWA, hors ligne, compatibilité

- 🟠 Le service worker mettait en cache les réponses d'erreur (404, 500) : une erreur passagère pouvait rester affichée hors ligne. Il ne garde plus que les réponses valides. **Corrigé** (`90b44bb`).
- 🟠 Avec un réseau très lent (salle en sous-sol), l'ouverture de l'app pouvait attendre indéfiniment. Elle s'ouvre maintenant depuis le cache au bout de 4 s. **Corrigé** (`90b44bb`).
- 🟡 Les 7 écrans de démarrage iOS (2,2 Mo) étaient mis en cache sur tous les appareils, alors qu'iOS les lit à l'installation. Ils sont exclus. Une mise à jour ne retélécharge plus les fichiers inchangés, et seuls les deux derniers caches sont gardés. **Corrigé** (`90b44bb`).
- Testé en local (serveur de test qui renvoie de vraies 404 et 503, avec réseau coupé ou ralenti) : installation, ouverture hors ligne, réseau lent (cache servi en 4,0 s), mises à jour v1 → v2 → v3.
- Vérifié dans le code : marges des zones sûres (`safe-area`), hauteur d'écran corrigée pour iOS (`--app-h`). Les champs de saisie font 16 px par défaut (pas de zoom automatique d'iOS), sauf 6 champs réglés à 14 ou 15 px : voir « À valider ».

### 6. Accessibilité

- 🟡 Zones tactiles : 0 cible sous 44 × 44 px sur les 12 écrans principaux, dans les 4 combinaisons de thème (`988e752`).
- 🟡 Tous les boutons à icône ont un libellé lisible par VoiceOver (0 bouton sans libellé trouvé).
- ✅ « Réduire les animations » est respecté (framer-motion et CSS).
- ✅ **Contrastes du mode clair : corrigés le 13 décembre à ta demande** (`2194a8e`). Toutes les couleurs de texte atteignent 4,5:1 dans les deux thèmes, sur le contraste mesuré de chaque texte affiché, et le mode sombre est identique au pixel près. Mesures d'avant :
  - texte « faint » : 2,2 à 2,4 (Thème 1) et 1,9 à 2,2 (Thème 2), minimum demandé 4,5 ;
  - vert « ok » sur carte : 1,8 (Thème 1) et 1,9 (Thème 2) ;
  - Thème 2 clair : accent 3,5, texte secondaire 4,1 à 4,4, couleur course 3,6 (corrects pour les gros textes seulement).
  - Le mode sombre passe partout.
- 🟠 `user-scalable=no` empêche de zoomer avec deux doigts (Lighthouse le signale). Choix d'app native : à décider.
- 🟡 Les tailles de texte sont fixées en px : la taille de texte choisie dans les réglages de l'iPhone (Dynamic Type) n'est pas suivie.

### 7. Cohérence design et textes

- 🟡 Deux couleurs d'étapes étaient codées en dur au lieu d'utiliser celles du thème. **Corrigé** (`988e752`).
- Vocabulaire cohérent : « séance » est utilisé partout (212 occurrences), « entraînement » seulement dans des expressions comme « jour d'entraînement ». Le mot « coach » apparaît encore pour le message de l'admin sur l'accueil (« Message de ton coach ») : voir « À valider ».

### 8. Vie privée (RGPD)

- ✅ Données collectées et prestataires (Supabase en UE, Open Food Facts, Anthropic seulement si l'IA est activée, GitHub Pages) déclarés dans `public/confidentialite.html`, ce qui correspond aux appels faits par l'app.
- ✅ Écran d'accord, export JSON, suppression du compte par l'utilisateur lui-même, déliaison Google à la suppression.
- 🟡 Pas de mention de la source des données alimentaires : la table Ciqual (ANSES, Licence Ouverte) et Open Food Facts (licence ODbL) demandent une attribution. À ajouter (« À valider »).
- 🟡 Ton adresse e-mail apparaît dans les métadonnées des commits (F-13, déjà connu), et volontairement dans les pages légales.

### 9. Fiabilité et maintenance

- 8 tests ajoutés (482 → 490) : stockage plein, liste de synchronisation perdue, lignes au nom d'un autre client, copie locale abîmée, textes de durée et de distance.
- `ErrorBoundary` en place, 0 `console.log`, 4 `TODO` légitimes (formats Garmin et Google non publiés).
- README mis à jour : publication sur GitHub Pages au lieu de Vercel/Netlify, mention fausse « brancher le front sur Supabase » retirée, section hors ligne, deux thèmes, liste V2 (`4d52464`).
- Pas d'outil de lint ni de formatage configuré dans le projet : rien à lancer.

### 10. Dépôt et déploiement

- 🟡 `.gitignore` complété (fichiers d'environnement locaux, dossier `audit/` qui contient des comptes de test). **Corrigé** (`a42b577`).
- ✅ Le déploiement (`.github/workflows/deploy.yml`) lance les tests avant le build : un test qui échoue bloque la mise en ligne.
- ✅ Licences : toutes les dépendances sont MIT ou Apache-2.0. Aucune police externe (police système). Icônes et images faites pour le projet.
- 🟡 `maquettes/accueil.html` (pistes pour l'écran d'accueil) était non suivi. Il a clairement sa place à côté des trois autres maquettes déjà suivies dans `maquettes/` : **commité** (`cc7e8b5`).
- Les scripts de captures (`scripts/shots*.mjs`, `audit-ui.mjs`) visent un Mac (chemin de Chrome, `/tmp`) : signalé dans le README.

## Mesures de performance

| Mesure | Avant (`32bfed5`) | Après |
|---|---|---|
| Fichier JS principal | 1 338,91 Ko (404,31 Ko gzip) | 1 246,07 Ko (377,12 Ko gzip) |
| Cache hors ligne (build de production) | 45 fichiers, 5 157 Kio | 34 fichiers, 2 998 Kio |
| Lighthouse performance (mobile simulé) | 32 | 40 |
| First Contentful Paint | 6,5 s | 6,0 s |
| Largest Contentful Paint | 8,8 s | 7,3 s |
| Total Blocking Time | 1 990 ms | 960 ms |
| Poids de la page de connexion | 1 117 Kio | 1 028 Kio |
| Lighthouse accessibilité / bonnes pratiques | 94 / 96 | 94 / 96 |

Lighthouse 12 a été lancé 3 fois sur chaque version, en local et sans compression : les valeurs absolues sont donc plus lentes qu'en ligne, où GitHub Pages compresse les fichiers. Seule la comparaison compte. Pour la version d'après, la première mesure a donné 33 et les deux suivantes 40.

## Ce qui a été supprimé (et pourquoi)

Chaque élément a été cherché dans tout le dépôt : il était défini mais utilisé nulle part (`3ac3ccc`). Le message du commit annonce 31 éléments ; le compte exact est 29 fonctions, composants ou types, plus 1 animation CSS.

- **Cartes d'accueil abandonnées** : `NutritionCard`, `RecoveryCard`, `WeightCard` (l'accueil ne les affiche plus), `SessionTile` et `Carousel` (ancien carrousel), `ErrorState` (jamais branché).
- **Calculs jamais appelés** : `parseTime`, `vmaFromTest6`, `sessionsOn`, `updateVmaFromRecent`, `isQualityRun`, `targetSuffix`, `liftName`, `splitLabel`, `muscleLabel`, `nameOf`, `runPlanningOf`, `coverBackground`, `doubleTick`, `fmtG`.
- **Constantes et types orphelins** : `PACE_LABEL`, `PACE_SHORT`, `PACE_REFS`, `MAX_LONG_RUN_MINUTES`, `SPORT_LABEL`, `PhasePlan`, `Target`, `PersonalizeResult`, `WeeklyResult`.
- **CSS** : animation `float-in` (classe utilisée nulle part).
- Les imports devenus inutiles après ces suppressions.

**Gardés volontairement** : `analyzeWeek` (`src/lib/ai.ts`) et `setGoogleHealthAllowed` (`src/lib/garmin.ts`). Ils ne sont pas appelés, mais ils appellent des fonctions serveur qui existent : probablement prévus pour plus tard.

Dépendances et fichiers de `public/` : tous utilisés, rien supprimé.

## À valider (par priorité)

1. 🟠 **F-03, connexion forcée par lien** : un lien `…/#access_token=…&refresh_token=…` connecte n'importe qui au compte de l'auteur du lien, sans rien lui demander (`src/lib/remote.ts:597` et `:650`). La correction propre est de passer Supabase en flux PKCE, ce qui change les liens des e-mails (mot de passe oublié, confirmation) : à tester avec de vrais e-mails.
2. 🟠 **F-01 côté serveur** : ajouter au déclencheur `records_guard` (`supabase/securite.sql`) une vérification que `data.clientId` (ou l'id pour `dr:`) correspond à `client_id`. L'app filtre déjà à l'affichage, mais un client peut encore écrire une ligne trompeuse. Migration SQL à lancer à la main.
3. ✅ ~~Contrastes du mode clair~~ : **corrigé** (`2194a8e`, 13 décembre).
4. 🟠 **Zoom bloqué** (`user-scalable=no`) : le retirer aide les personnes malvoyantes, mais un double-tap peut alors zoomer par erreur.
5. 🟠 **F-02** : chaque suppression est diffusée en temps réel à tous les comptes connectés avec son identifiant. Changement côté Supabase (publication Realtime).
6. 🟠 **MFA du compte admin** (F-09) : il voit toutes les données de santé avec un simple mot de passe.
7. 🟡 **CSP** : impossible en en-tête sur GitHub Pages. Une balise `<meta>` ajoutée au build seulement est possible, mais elle doit autoriser Supabase (https et websocket), Open Food Facts, Garmin et Google, sinon l'app casse. À tester en ligne.
8. 🟡 **Attribution des données alimentaires** : ajouter dans les conditions (ou sous la recherche d'aliments) « Données : table Ciqual (ANSES, Licence Ouverte) et Open Food Facts (ODbL) ».
9. 🟡 **Poids négatifs** dans les cases de charge d'une séance (`src/pages/SessionPage.tsx:39`) : peut-être voulu pour les exercices assistés (tractions et dips assistés), donc pas touché.
10. 🟡 **Déconnexion avec des changements non envoyés** : à la déconnexion, la copie locale est effacée, y compris des saisies faites hors réseau qui ne seraient pas encore parties. Prévenir avant de déconnecter ?
11. 🟡 **Mode local (démo)** : si le stockage est plein, l'enregistrement échoue sans prévenir (il n'y a pas de copie serveur). Afficher un message ?
12. 🟡 **Mot « coach »** encore visible côté client (« Message de ton coach ») alors que le README décrit l'admin comme « pas du coaching ».
13. 🟡 **`theme-color`** fixe (noir ou gris clair) : il ne suit pas le Thème 1 ou 2 choisi.
14. 🟡 **Tailles de texte** : Lighthouse juge 49 % du texte trop petit sur la page de connexion, et le texte ne suit pas Dynamic Type. Choix de design.
15. 🟡 **Champs à 14 ou 15 px** : sur iPhone, Safari peut zoomer quand on touche un champ de moins de 16 px. Concernés : date de naissance de la diète (`src/pages/Nutrition.tsx:180`), échauffement et retour au calme (`src/pages/SessionPage.tsx:818-819`), noms dans le mode libre (`src/ui/free.tsx:92` et `:234`), éditeur d'étapes (`src/ui/runsteps.tsx:158`). Passer à 16 px change un peu le rendu : pas touché.

## Trouvé mais non corrigé (et le risque)

| Problème | Risque | Pourquoi pas corrigé |
|---|---|---|
| F-03 connexion par lien | Moyen : quelqu'un saisit ses données dans le compte d'un autre sans le savoir | Change le flux de connexion et les e-mails |
| F-01 côté serveur | Faible : affichage trompeur chez l'admin | Migration SQL, à lancer à la main |
| F-02 suppressions en temps réel | Faible : les identifiants contiennent l'id d'autres comptes et des dates | Réglage Supabase |
| 4 failles npm modérées (outillage) | Très faible : build seulement | La correction casse le build |
| Pas de CSP | Moyen si une faille XSS apparaît un jour | Hébergeur sans en-têtes ; risque de casser l'app |
| Déconnexion qui efface le non-envoyé | Faible : rare (déconnexion hors réseau) | Demande un choix d'interface |

## Ce qui n'a pas pu être vérifié

- **Vrai iPhone** : app installée sur l'écran d'accueil, écrans de démarrage par modèle, zones sûres, clavier, rebond, rotation. Tout a été testé dans Chrome en simulation mobile (390 × 844), pas sur un appareil.
- **VoiceOver** et **Dynamic Type** : seuls les libellés ont été vérifiés dans le code et le DOM.
- **Supabase en ligne** : règles RLS réelles, fonctions serveur, temps réel. Testé uniquement avec les tests automatiques et le mode local.
- **Notifications push**, liaisons **Garmin** et **Google Health** réelles.
- **Lighthouse en ligne** sur GitHub Pages (compression, cache) : mesuré seulement en local.

## Idées d'amélioration (non codées)

1. **Réimporter un export** : Profil → Mes données sait exporter mais pas réimporter. Ce serait une vraie sauvegarde, utile aussi en mode local.
2. **Demander un stockage persistant** (`navigator.storage.persist()`) et passer les gros volumes (séries de fréquence cardiaque) dans IndexedDB : moins de risque que Safari vide les données ou que le stockage sature.
3. **Captures automatiques dans le déploiement** : faire tourner le parcours des 2 thèmes × sombre/clair et la vérification des zones tactiles à chaque mise en ligne, pour repérer une régression visuelle avant les utilisateurs.
4. **Prévenir avant la déconnexion** quand des saisies n'ont pas encore été envoyées (« 3 changements pas encore envoyés »).
5. **Écran « Données de la montre »** dans Profil, qui montre la place prise par chaque type de donnée et permet d'alléger les anciennes séries de fréquence cardiaque.

## Commits de cet audit

| Commit | Thème |
|---|---|
| `a42b577` | Dépôt : `.gitignore` |
| `905d240` | Données : la copie locale périmée n'écrase plus le serveur |
| `bf6e392` | Sécurité : données reçues vérifiées, https, noopener |
| `90b44bb` | Hors ligne : service worker |
| `2f3e42c` | Performance : IA et Admin chargées à la demande |
| `988e752` | Ergonomie : zones tactiles, étapes lisibles en clair |
| `94b7789` | Corrections : « 1 h 60 », champ numérique |
| `3ac3ccc` | Nettoyage : code mort |
| `4d52464` | Documentation : README, politique de référent |
| `cc7e8b5` | Maquettes : écran d'accueil |

Push sur `main` (sans `--force`) : fait juste après le commit de ce fichier. S'il échoue, une note est ajoutée ici.
