# MIND

Application web (PWA) qui réunit **l'entraînement et tout son suivi au même endroit** : programmes de musculation, de course à pied, des deux ou d'aucun, puis le poids, la diète, la récupération et les records.
Elle s'installe sur l'écran d'accueil de l'iPhone et s'utilise comme une app native. Interface 100 % en français (kg, km, min/km).

## Pourquoi MIND

**D'où elle vient.** MIND est né d'un besoin simple : avoir un programme prêt avant chaque séance, et un seul endroit où ranger tout le reste (musculation, course, pesée quotidienne, diète) au lieu de plusieurs apps et notes. D'autres personnes avec le même besoin l'utilisent depuis, et leurs retours font évoluer l'app.

**L'objectif.** N'importe qui doit pouvoir utiliser MIND pour :
- choisir, sport par sport, ce que MIND accompagne : un programme de course, de muscu ou des deux, avec ses propres séances pour l'autre sport (ex. marathon MIND + muscu libre), ou suivre entièrement son propre programme (mode libre) ;
- suivre tout le reste au même endroit : poids, diète, récupération, records, montre.

**Le compte « coach » est une vue d'administrateur, pas du coaching.** Il ne sert pas à faire des retours aux utilisateurs. Il permet de voir ce que font les comptes et d'aider quelqu'un quand quelque chose bloque. Dans le code et dans ce README, « coach » et « client » désignent seulement ces deux rôles.

**Depuis le 2026-12-11, l'admin a la même app que tout le monde** (Aujourd'hui, Programme, Progrès, Profil). Sa partie admin est dans **Profil** : l'étiquette « Admin », puis « Utilisateurs » (`/admin`, `src/pages/Admin.tsx`) avec le code d'invitation et la fiche de chaque compte (`/coach/client/:id`, adresse gardée pour les anciennes notifications). Ce qu'on peut y faire : voir les données, modifier le programme ou le formulaire, changer l'accompagnement de chaque sport, supprimer le compte. **Plus aucune alerte de suivi** : ni statut « en retard / décroche », ni page Alertes, ni notification « Douleur signalée » / « Motivation en baisse » envoyée à l'admin (la douleur sert seulement à adapter la séance).

**Où en est le projet.** MIND est utilisé par un petit groupe de personnes et continue d'évoluer. L'ambition est d'en faire le meilleur produit possible. Les étapes envisagées pour l'ouvrir plus largement sont une app sur l'App Store et un accès Garmin officiel pour tout le monde, sans clé personnelle. Ce n'est pas pour tout de suite.

**Confidentialité (RGPD).** Chaque client accepte un écran d'accord avant d'utiliser l'app (`src/pages/Consent.tsx`, record `cs`, `CONSENT_VERSION` à augmenter si le texte change sur le fond). Profil → Mes données : export JSON, suppression du compte (`supabase/suppression.sql`), liens vers `public/confidentialite.html` et `public/conditions.html`. Délier Garmin efface les données reçues. Aucune donnée de montre vers l'IA, même en total (`weekStatsForAI`). Toute nouvelle donnée ou nouveau prestataire doit apparaître dans la politique et dans l'écran d'accord.

> **Deux modes.** Sans clés Supabase : mode local (démo, données sur l'appareil). Avec `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` : comptes et données en ligne, avec synchronisation (`src/lib/remote.ts`) et vue coach en temps réel.
> **Pour publier : suis [MISE_EN_LIGNE.md](MISE_EN_LIGNE.md)** (GitHub Pages + Supabase, `supabase/setup.sql`).

---

## 1. Lancer l'app sur ton ordinateur

Il faut [Node.js](https://nodejs.org) (version 20 ou plus). Dans un terminal, depuis le dossier du projet :

```bash
npm install      # une seule fois
npm run dev      # lance l'app
```

Le terminal affiche deux adresses :

- `Local` → pour ouvrir sur l'ordinateur (ex. `http://localhost:5180`) ;
- `Network` → pour ouvrir **sur l'iPhone** (ex. `http://192.168.1.67:5180`). L'iPhone doit être sur le même Wi-Fi que l'ordinateur.

### Comptes de démonstration

Sur l'écran de connexion, deux boutons ouvrent la démo :

| Compte | Email | Mot de passe |
|---|---|---|
| Coach (administrateur) | `coach@mind.app` | `mind1234` |
| Client (Camille, muscu + semi-marathon) | `camille@demo.mind` | `mind1234` |
| Client en **mode libre** (Nina, PPL 4×/semaine en rotation) | `nina@demo.mind` | `mind1234` |

Les autres comptes de démo sont visibles dans Profil → Utilisateurs : Hugo (force, douleur à l'épaule), Léa (marathon), Nina (mode libre) et Théo.
N'importe qui peut aussi **créer un compte** : il apparaît automatiquement dans Profil → Utilisateurs du compte admin.
Le bouton « Réinitialiser les données de démo » (Profil) remet tout à zéro.

## 2. Ajouter MIND à l'écran d'accueil de l'iPhone

1. Ouvre l'adresse de l'app dans **Safari**.
2. Touche le bouton **Partager** (carré avec une flèche vers le haut).
3. Choisis **« Sur l'écran d'accueil »**, puis **Ajouter**.
4. Ouvre MIND depuis l'icône : elle s'affiche en plein écran, sans barre Safari.

> Les **notifications** sur iPhone demandent iOS 16.4 ou plus, l'app ajoutée à l'écran d'accueil, et une adresse en **HTTPS** (donc l'app déployée en ligne, pas l'adresse locale `http://`).

## 3. Les tests du moteur

```bash
npm test           # moteur (bibliothèque, allures, 5 profils types, adaptations), mode libre (dont course libre), formats, renfo, minuteur, store, synchronisation
npm run typecheck  # vérification TypeScript
```

Profils testés : débutant hypertrophie 3×/sem · intermédiaire force 4×/sem avec douleur à l'épaule · marathon dans 16 semaines (4 sorties, 3:45) · 10 km dans 5 semaines (préparation trop courte) · mixte 3 muscu + 2 course, priorité course · 5 km daté · 10 km sans date (course test) · garder la forme.

### Objectif de course

« Qu'est-ce que tu prépares ? » : **5 km, 10 km, semi, marathon** ou **Garder la forme**. La date de course est facultative (« As-tu déjà une date ? ») :

- **avec une date** : le plan se cale dessus (phases Base → Affûtage, jour de course) ;
- **distance sans date** : plan de la durée idéale (`PREP[distance].idealMax`, ex. 10 semaines pour un 10 km), terminé par une **course test en solo** le jour de la sortie longue ; `Program.raceDate` reste vide ;
- **Garder la forme** (`run.forme`) : cycle de 8 semaines sans course ni affûtage, phase `Base`, volume stable autour du volume actuel, une semaine allégée toutes les 4, **une seule séance rythmée** qui alterne fartlek, côtes et seuil. Les étapes « objectif chrono » et « volume au pic » sont sautées.

Un plan sans course datée repart pour un nouveau cycle : bouton « Générer le cycle suivant » (le carnet du sport géré par le client suit le nouveau cycle).

## 4. Comment ça marche

```
src/engine/    Moteur de règles (TypeScript pur, sans interface) — fonctionne seul, sans IA
  exercises.ts   ~100 exercices de salle (muscle, schéma de mouvement, zones contre-indiquées, alternatives)
  strength.ts    split, volumes par muscle, reps, double progression, cycle de 8 semaines
  running.ts     allures (VMA, Riegel), phases Base→Affûtage, volumes ≤ +10 %/sem, séances détaillées
  combine.ts     placement dans la semaine + règles anti-conflit muscu/course
  adapt.ts       séances manquées, charges selon les reps réussies, allures, fatigue/douleur, analyse hebdo
  guardrails.ts  limites absolues (jamais dépassées, même par l'IA)
src/lib/       Données (store local), IA, notifications
src/pages/     Écrans
shared/        Code IA partagé avec les Edge Functions
supabase/      Schéma SQL, sécurité (RLS), fonctions serveur
```

### Accompagnement sport par sport

Deux questions ouvrent le formulaire (`src/pages/Onboarding.tsx`) :
1. **« Sur quoi veux-tu que MIND t'accompagne ? »** Musculation, Course à pied, Les deux, ou « Rien, j'ai déjà mon programme » (mode libre).
2. Si un seul sport est accompagné, **« Et la musculation ? » / « Et la course ? »** : « J'en fais, avec mes propres séances » ou « Je n'en fais pas ».

- **Données** : `q.programType` = sports accompagnés, `q.ownSport` = sport géré par le client à côté (ex. `programType: 'course', ownSport: 'muscu'`), `mode: 'libre'` = rien d'accompagné. Lecture et écriture : `coachingOf` / `withCoaching` (`src/engine/libre.ts`). Le programme MIND porte alors un **carnet** (`program.libre`) pour l'autre sport : mêmes séances modèles, plannings et « Mes séances » que le mode libre. `syncFree` le place dans les semaines du programme sans toucher aux séances de MIND ; MIND ne déplace, n'allège ni ne personnalise jamais une séance du carnet (`isCarnet`), et ses bilans ne s'appuient que sur les séances qu'il accompagne.
- **Avertissement, jamais de déplacement** (`src/engine/mix.ts`) : jambes chargées (≥ 6 séries hors mollets) le jour ou le lendemain de la sortie longue, ou la veille d'une sortie longue ou d'une séance de qualité ; côté course libre, une sortie longue ou de qualité collée de la même façon à une grosse séance de jambes de MIND. Affiché sous la séance dans l'agenda, et dans l'aperçu du planning (« MIND te prévient »).
- **Profil → Mon accompagnement** (`src/ui/coaching.tsx`, aussi sur la fiche d'un client) : une ligne par sport. « Mes propres séances » et « Je n'en fais pas » s'appliquent tout de suite (`setCoaching`, avec « Partir de mon programme actuel / de zéro » pour la muscu) ; « MIND m'accompagne » ouvre le formulaire (`/onboarding?edit=1&mind=muscu|course`). Le carnet d'un sport repassé sous MIND est gardé en sommeil.
- **Ancien format** « J'ai déjà mon programme + plan de course MIND » (mode libre avec `type: 'mixte'`) : converti en place au lancement (`migrateLegacyMix`, tâches du jour) en programme de course MIND + muscu dans le carnet, séances et historique gardés ; un ancien formulaire est compris de la même façon (`normalizeCoaching`).

### Mode libre (« Rien, j'ai déjà mon programme »)

En mode libre, MIND ne génère rien : il sert de carnet d'entraînement, pour la muscu comme pour la course.

- **Séances modèles** (Push, Pull, Legs…) : exercices ordonnés par glisser-déposer, séries, reps min–max, repos, poids de départ et note facultatifs. Exercices perso possibles (ids `custom:…`, suivis comme les autres, sans alternatives automatiques).
- **Planning** : *jours fixes* (un modèle par jour) ou *à la suite* (jours cochés + ordre des modèles, MIND enchaîne A → B → C → A…). En rotation, une séance manquée ne consomme pas son tour.
- Les séances sont de vraies `Session` dans `Program.weeks` (phase `Musculation`), sur une **fenêtre glissante** de 4 semaines prolongée à chaque ouverture (`runDailyJobs`). Modifier un modèle ou le planning ne met à jour que les séances futures prévues sans aucune série saisie.
- **Course libre** (« Mes séances » → partie Course) : séances de course modèles (`SessionTemplate` avec `sport: 'course'` et `run`) de type EF, sortie longue, fractionné / VMA, seuil, tempo, fartlek, côtes ou récup. Le type préremplit la séance (ex. 10 × 400 m récup 60 s), tout reste modifiable : échauffement, **blocs** (répétitions, distance ou durée, allure de référence ou perso, récup et type de récup), retour au calme, note. Ex. « 10 × 400 m », « 10 km tous les samedis ».
- **Planning de course** (`libre.runPlanning`) : indépendant de celui de la muscu, *jours fixes* ou *à la suite* (« 2 fois par semaine : fractionné → EF »). Les deux plannings s'affichent dans **le même agenda** (muscu et course possibles le même jour). Supprimer une sortie de l'agenda ne bloque que la course ce jour-là (`runRemoved`).
- **Allures de la course libre** (carte « Mes allures ») : **celles de la montre en priorité** (`vmaFromWatch` : meilleure sortie d'au moins 3 km des 120 derniers jours, ramenée au 10 km par Riegel puis à la VMA), sinon la VMA saisie (`manualVma`), sinon une valeur par défaut. Les séances futures sont recalculées à chaque synchronisation. Les fractionnés perso sont comparés aux tours de la montre comme ceux du plan MIND.
- **Fin de séance** : si la séance diffère de son modèle, MIND propose de garder les changements. **Séance en plus** (bouton sur Aujourd'hui) : n'avance pas la rotation ; un modèle de muscu ou de course, une séance vide, ou une sortie de course libre (km, temps, ressenti).
- **Suggestions de charge** (Profil, désactivées par défaut) : double progression du moteur (`nextLoad`, `src/engine/adapt.ts`).
- **Course MIND + muscu libre, muscu MIND + course libre** : voir « Accompagnement sport par sport » ci-dessus. Un programme MIND garde aussi le bouton « Sortie libre » sur Aujourd'hui (km, temps, ressenti).
- Aucun décalage automatique, aucune semaine allégée, aucun remplacement d'exercice. Restent actifs : alertes douleur / « décroche » / commentaires, et un bilan du dimanche sans suggestion de structure.
- **Passer d'un mode à l'autre** (Profil, ou fiche client côté coach) : l'ancien programme est archivé, l'historique (`lastPerformance`, Progrès) est conservé.
- **Données** : tout vit dans l'enregistrement `Program` (`mode`, `libre`), donc synchronisé avec le coach comme le reste ; aucune migration SQL. Code : `src/engine/libre.ts` (pur), écrans `src/ui/free.tsx`.

### Formats de séance, minuteur de repos et renfo coureur

Un exercice n'est plus limité à « N séries identiques » (qui reste le cas par défaut : un ancien programme, un ancien modèle ou un ancien `SetLog` s'affichent et se saisissent exactement comme avant).

- **Séries différentes et parties enchaînées** (`plan` sur `SessionExercise` / `TemplateExercise`, facultatif) : chaque série prévue a ses parties (reps ou durée, charge en **kg** (prioritaire) ou **relative en %** de la partie lourde, `restAfterSec` : 0 = enchaîné, 15 s en rest-pause). `SetLog` reçoit `part` et `seconds`. Le sélecteur **« Format »** préremplit : Classique · Pyramide (12/10/8/6) · Série lourde + séries allégées · Dégressive · Rest-pause · **Combo** (défaut : 1 rep lourde → 6 reps à −20 %, 3 séries). La charge relative se précalcule depuis la partie lourde saisie (arrondi 0,5 kg, modifiable).
- **Groupes d'exercices** (`Session.groups`, `SessionTemplate.groups`) : superset, triset, circuit, EMOM, AMRAP, chrono, avec tours, repos entre exercices, repos entre tours et durée. L'écran guide l'ordre (« Superset · Tour 2/4 », « A2 puis B2, puis repos » ; « Tour 2/3 · 3/5 Fentes arrière » ; « Minute 4/12 · Pogo jumps ×20 » ; décompte AMRAP et chronomètre qui survivent à un rechargement : tout se déduit d'un horodatage de départ). Étiquettes **A1/A2, B1/B2** (lettre = exercice, chiffre = tour) et liseré de couleur par type de groupe.
- **Minuteur de repos** (`src/lib/rest.ts`, bandeau `src/ui/rest.tsx`) : démarre à la validation d'une série, d'une partie ou d'un tour avec le bon repos (`restAfter` dans `src/engine/formats.ts`) ; enchaîné = signal « Enchaîne » sans minuteur. Il se base sur un **horodatage de fin** (écran verrouillé, retour d'arrière-plan, rechargement), −15 s / +15 s / Passer, son court à la fin si l'app est au premier plan (réglage dans le Profil), vibration seulement si elle existe (iOS Safari n'en a pas).
- **Génération (`strength.ts`)** : séance courte (≤ 60 min) dont le volume ne tient pas → supersets d'exercices opposés (jamais squat + soulevé de terre) ; hypertrophie intermédiaire / avancé → dégressive sur la dernière série d'1 ou 2 isolations (pas en semaine allégée) ; force intermédiaire / avancé → série lourde + séries allégées sur l'exercice principal ; **débutant : séries classiques uniquement** ; EMOM, AMRAP et chrono ne sont jamais générés. Progression d'une série lourde / combo / dégressive : toutes les parties atteignent leurs reps cibles → +2,5 kg sur la partie lourde (+1 kg haltères ou isolation) ; la double progression reste réservée aux séries classiques.
- **Renfo coureur** (`src/engine/renfo.ts`) : question « Ajouter du renfo coureur ? » (Non / 1 / 2 fois par semaine, matériel : sans matériel / élastique et haltères / salle ; désactivé pour un programme existant, 1 fois par semaine proposé pour un nouveau). Course seule : un **circuit de 20 à 30 min** (échauffement mobilité, 4 à 6 exercices × 2 à 4 tours) qui suit les phases (Base : gainage et force ; Développement : + 1 à 2 pliométries ; Spécifique : entretien ; Affûtage : volume ÷ 2, **aucune pliométrie à moins de 10 jours de la course, aucun renfo dans les 3 derniers jours**), +1 tour ou reps/durée en hausse toutes les 2 semaines, allégé avec les semaines allégées. Placement (`combine.ts`) : après une séance de qualité le même jour, ou un jour sans course ; **jamais la veille de la sortie longue ni d'une séance de qualité** (sinon la séance saute avec un `PlanWarning`). Programme mixte : pas de séance à part, 2 ou 3 exercices de coureur ajoutés à la fin des séances de muscu (bas du corps, full body), sans dépasser `maxMinutes`. Course en mode libre : deux modèles « Renfo coureur » tout faits dans « Mes séances ».
- **Données** : tout vit dans les enregistrements JSON existants (`Program`, `Session`, `SessionTemplate`), aucune migration SQL. La bibliothèque compte ~20 exercices de plus (`unit` secondes, `perSide`, `Equipment` « elastique », `renfo: true` = jamais choisi par le générateur de muscu) ; `supabase/seed.sql` est régénéré par `scripts/gen-seed.ts`.

### Garmin et courses importées

Une course peut arriver de trois façons, et suit toujours **le même chemin** : rattachement automatique à la séance prévue, puis un **bilan en deux réponses** (séance respectée ? effort RPE ?).

- **Sans montre liée** : sur une séance de course, « Fait comme prévu » (une touche), « Saisie rapide » (distance + temps) ou « Importer depuis ma montre (.FIT) » (le `.fit` ou le `.zip` de « Exporter l'original » de Garmin Connect).
- **Garmin lié** : seule méthode, l'accès officiel Starter (OAuth2 PKCE, Garmin envoie les données à `garmin-push`), activé par `VITE_GARMIN_ENABLED` ; mise en service dans [MISE_EN_LIGNE.md](MISE_EN_LIGNE.md). Délier, suppression du compte, désinscription ou permission retirée depuis Garmin : données Garmin effacées automatiquement.
- **Tout en Europe** : toutes les fonctions serveur sont forcées en Irlande (`eu-west-1`). `garmin-push` : secret dans le chemin (Garmin retire les `?…`) ; hors d'Europe, refus immédiat sans lire le message (307 vers l'Irlande). Pas de notifications Google (elles arriveraient aux États-Unis) : synchro Google à l'ouverture de l'app et toutes les 30 minutes.

```
shared/garmin/   types, lecture .fit/.zip (fit-file-parser + fflate), chiffrement AES-GCM, Starter (starter.ts : liaison, notifications, effacement), filtre « pas d'IA »
src/engine/runs.ts   rattachement (même jour → veille/lendemain ±30 % → sortie en plus), fractionné (src/engine/intervals.ts), allure par km, zones de FC, pré-réponse
src/engine/adapt.ts  règles du bilan (toujours proposées) : « trop difficile » ×2 en 14 j, motivation ×3 en 21 j, RPE ≤ 3 ×2
src/ui/runs.tsx, runcharts.tsx, watch.tsx   rapport de séance, bilan, import .FIT, Profil → Montre
supabase/functions/garmin-*   fonctions ; supabase/garmin.sql   table `integrations` (jetons chiffrés, sans accès API), fusion de la santé du jour
```

- **Données** : un nouveau `kind` dans les enregistrements existants (`ir` activité, `hd` santé du jour, `gs` FC max, `gl` statut de liaison écrit par le serveur). Aucune migration pour les activités ; seule `integrations` (jetons chiffrés) demande `supabase/garmin.sql`.
- **Zones de FC** : % de la FC max (Z1 < 70, Z2 70–80, Z3 80–87, Z4 87–93, Z5 > 93). FC max : celle du profil, sinon la plus haute vue sur 6 mois, sinon 220 − âge (« estimation »).
- **Pas d'IA** : les activités Garmin / .fit et la santé du jour sont retirées de toute entrée envoyée à Claude (`shared/garmin/ai-filter.ts`, appliqué dans `handleAI`).
- **Tests** : `npm test` (Vitest, réponses Garmin simulées), `npm run test:deno` (lecture .fit, chiffrement et renvoi en Europe sous Deno, l'environnement des Edge Functions), `node scripts/e2e7.mjs` (parcours navigateur ; `scripts/make-fit-fixture.mjs` fabrique le .fit d'exemple).

### Diète « selon ma dépense » (maintien seulement)

Interrupteur dans Diète → Objectifs → Calories, proposé en **maintien** quand une montre envoie des données (sèche, prise de masse et reverse gardent un objectif fixe). Il remplace « Varier selon les jours ».

- **Calcul** (`spendBonus`, `src/engine/nutrition.ts`) : bonus du jour = (activité du jour jusqu'ici − activité habituelle des 14 jours d'avant) × 50 %, entre 0 et +400 kcal, **en direct** (l'objectif monte dans la journée). Il ne descend jamais sous 0 (le matin, la journée commence à peine) ; à la place, la base baisse de la moyenne des bonus passés, pour que la semaine reste au maintien. Il faut 5 jours de données, sinon objectif fixe.
- **Activité d'un jour** : la dépense active de la montre (`kcalActive`) ; à défaut, une estimation pas + calories des activités (`sportKcal`).
- **Garmin** : la synchro lit aussi le résumé du jour (`/usersummary-service/v2/dailysummaries`, **point d'accès et noms de champs non vérifiés**) et les calories de chaque activité de la liste (tous sports). La santé est relue sur 15 jours à chaque synchro (`HEALTH_DAYS`), pour l'historique ; les courses ne sont téléchargées que sur la période habituelle. Un échec n'arrête rien. Le serveur écrit un diagnostic sans valeur (`GarminLink.kcalProbe` : statut + noms des champs reçus), visible sous l'interrupteur tant que les kcal de la montre ne sont pas lues.
- **Jours d'entraînement** (mode entraînement / repos) : un sport vu par la montre (padel, vélo, muscu… pas la marche) compte désormais comme un jour d'entraînement.
- **Tests** : `npm test`, `node scripts/e2e10.mjs` (navigateur, mode local).

### Records

Profil → **Records** (`/records`, et `/records/:id` en lecture seule depuis la fiche client du coach) : deux onglets.

- **Course** : 3 km, 5 km, 10 km, semi, marathon. Les records se calculent à la volée (`src/engine/records.ts`) depuis toutes les sorties : une sortie entière dont la distance colle (−1 % à +8 %, temps ramené à la distance exacte), ou le meilleur enchaînement de kilomètres consécutifs (splits de la montre) dans une sortie plus longue. « Fait comme prévu » (`ImportedRun.asPlanned`) et les allures sous 2:30/km ne comptent pas. Chrono saisi à la main possible, avec l'étiquette « Course officielle ». Touche une distance : la progression du record.
- **Musculation** : le client choisit ses mouvements (par défaut développé couché, squat, soulevé de terre, développé militaire ; exercices perso compris). Pour chacun : 1RM, 3RM, 5RM, 10RM (charge la plus lourde sur au moins N répétitions), 1RM estimé (Epley, séries de 1 à 12 répétitions) et sa courbe. Tout vient du carnet ; une perf peut être ajoutée à la main. Fin de séance : « nouveau 5RM à … kg » pour les mouvements suivis.
- **Allures** : un record de course de moins de 60 jours qui suppose une VMA plus haute d'au moins 0,2 km/h que celle du plan de course MIND crée une **suggestion** (« Recalculer toutes les allures futures ? »), jamais appliquée seule. Une seule fois par record, même refusée.
- **Données** : deux nouveaux `kind` dans `records`, `rk` (records saisis à la main) et `rs` (mouvements suivis). Aucune migration SQL.

### La couche IA (Claude)

L'IA personnalise le programme (note du coach pour chaque semaine, remplacements d'exercices) et produit l'analyse du dimanche avec des suggestions que le client ou le coach **accepte ou refuse**.

- Elle est appelée **uniquement côté serveur** : jamais de clé dans le navigateur.
- **L'IA est fermée par défaut** : elle ne répond qu'aux comptes listés dans le secret Supabase `AI_ALLOWED_USERS` (ids de comptes séparés par des virgules). Secret absent ou vide → **personne** ne peut faire de requête IA, même connecté et même si les fonctions sont déployées ; l'analyse automatique du dimanche (`daily-cron`) est coupée aussi. L'app utilise alors le moteur de règles.
- Pour les comptes autorisés, les fonctions IA exigent en plus la **session d'un compte connecté** (la clé publique du site ne suffit pas), refusent les requêtes de plus de 32 Ko et appliquent un quota : 20 appels par compte et 300 au total sur 24 h (`shared/ai-guard.ts`, table `ai_calls` créée par `supabase/ia.sql`). `daily-cron` n'accepte que la tâche planifiée (clé `service_role`).
- En local, le relais IA du serveur de développement ne répond qu'à l'ordinateur lui-même, pas aux autres appareils du Wi-Fi.
- Ses réponses sont validées par un schéma (Zod) puis par les garde-fous du moteur. Si elle échoue, le résultat du moteur de règles est conservé.
- En local, crée un fichier `.env.local` à la racine avec `ANTHROPIC_API_KEY=sk-ant-...` : le serveur de développement relaie les appels à Claude (modèle `claude-sonnet-5-5`). Sans clé, l'app marche normalement avec le moteur de règles.

## 5. Mettre en ligne

### a) Supabase (base de données, comptes, fonctions serveur)

1. Crée un compte sur [supabase.com](https://supabase.com) puis un **nouveau projet**.
2. Dans **SQL Editor**, exécute dans l'ordre : `supabase/migrations/0001_schema.sql`, `0002_rls.sql`, puis `supabase/seed.sql` (bibliothèque d'exercices).
3. Dans `0001_schema.sql`, remplace `REMPLACER@VOTRE-EMAIL.COM` par **ton email de coach** : le compte qui s'inscrit avec cet email reçoit le rôle `coach`, tous les autres sont `client`.
4. **Authentication → Providers** : active Email (mot de passe + lien magique).
5. Installe la [CLI Supabase](https://supabase.com/docs/guides/cli), puis :
   ```bash
   supabase login
   supabase link --project-ref <PROJECT_REF>
   supabase secrets set ANTHROPIC_API_KEY=sk-ant-... VAPID_PUBLIC_KEY=... VAPID_PRIVATE_KEY=... COACH_EMAIL=ton@email.com
   supabase functions deploy ai-personalize ai-weekly-analysis daily-cron --import-map supabase/functions/deno.json
   ```
   Pour ouvrir l'IA à un compte précis (et à lui seul) : `supabase secrets set AI_ALLOWED_USERS=<id du compte>`. Sans ce secret, l'IA reste fermée à tout le monde.
   Avant ce déploiement, exécute `supabase/ia.sql` dans le SQL Editor (table des quotas de l'IA).
   Les clés VAPID se génèrent avec `npx web-push generate-vapid-keys`.
6. Active les tâches planifiées avec `supabase/migrations/0003_cron.sql` (rappels de séance, analyse du dimanche soir).

### b) Variables d'environnement

Copie `.env.example` vers `.env.local` et remplis :

| Variable | Où | Rôle |
|---|---|---|
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | front (publiques) | connexion à Supabase |
| `VITE_VAPID_PUBLIC_KEY` | front (publique) | abonnement aux notifications |
| `ANTHROPIC_API_KEY` | serveur uniquement | appels à Claude |
| `AI_ALLOWED_USERS` | Edge Functions uniquement | comptes autorisés à utiliser l'IA (vide = personne) |
| `VAPID_PRIVATE_KEY`, `VAPID_PUBLIC_KEY` | Edge Functions uniquement | envoi des notifications |
| `COACH_EMAIL` | Edge Functions / base | email du coach |

La clé `service_role` de Supabase et la clé Anthropic ne doivent **jamais** apparaître dans le front.

### c) Le site (GitHub Pages)

Le site est publié par GitHub Actions (`.github/workflows/deploy.yml`) à chaque envoi sur `main` : `npm ci`, `npm test`, `npm run build`, puis mise en ligne du dossier `dist`. Si un test échoue, rien n'est publié. Le pas à pas complet est dans [MISE_EN_LIGNE.md](MISE_EN_LIGNE.md).

- Le front est branché sur Supabase : `src/lib/remote.ts` synchronise la copie locale (`src/lib/store.ts`) avec la table `records`.
- GitHub Pages ne permet pas d'ajouter des en-têtes HTTP de sécurité (CSP, etc.) : seuls ceux de GitHub s'appliquent (HTTPS forcé, HSTS). La politique de référent est fixée par une balise `<meta>` dans `index.html`.

### d) Hors ligne et mises à jour (service worker)

`src/sw.ts` garde l'app dans le cache du téléphone :

- les fichiers de l'app sont mis en cache à l'installation ; les écrans de démarrage iOS et `icon-300.png` ne le sont pas (`vite.config.ts`, `globIgnores`) ;
- à l'ouverture, la page est demandée au réseau pendant 4 s au plus, sinon la version en cache s'affiche (salle en sous-sol, réseau lent) ;
- une nouvelle version garde les fichiers inchangés de la précédente, et seuls les deux derniers caches sont conservés ;
- une erreur du serveur (404, 500…) n'est jamais mise en cache.

## 6. Design (refonte « Apple Music »)

- **Tokens** dans `src/index.css` : couleurs (sombre = référence, clair automatique ou choisi dans Profil), rayons, ombres, classes de typographie (`t-large` 34 px, `t-title2`…), verre dépoli (`.glass`, `.glass-strong`), retour au tap (`.tap`), zones tactiles élargies à 44 px (`.hit`), squelettes (`.skeleton`).
- **Kit** `src/ui/kit.tsx` : `Page` (gros titre → titre centré dans la barre au scroll, option `hero` pour une pochette pleine largeur), `TabBar` (icônes pleines quand actives), `Sheet` (feuille qui se tire par la poignée), `Button`, `Chip`, `Segmented`, `Ring` (anneaux), `StatTile`, `Toggle`, `EmptyState`/`PageSkeleton`, `SportIcon` (haltère + coureur).
- **Deux thèmes** (Profil → Thème, attribut `data-look` sur `<html>`) : **Thème 1 « Vermillon »** (encre Midnight, noir, orange Vermilion) et **Thème 2 « Kinetic bleu »** (bleu Sky, blanc, rose Hot Pink), chacun en sombre et en clair. Couleurs dans `src/index.css` ; icône d'écran d'accueil et écrans de démarrage changent avec le thème (`src/ui/look.ts`).
- **Pochettes** `src/ui/cover.ts` : six compositions générées par code (aurore, soleil, anneaux, rayures, orbes, éventail), déterministes à partir de l'id, aux couleurs du thème choisi, grain léger. `<Cover seed sports>` les affiche.
- **Mouvement** `src/ui/motion.tsx` : écran de démarrage animé (une fois par session), glissement iOS vers les écrans de détail (`PagePush`), fondu entre onglets (`PageFade`). Les animations respectent « Réduire les animations » d'iOS.
- **Icône d'app et écrans de démarrage iOS** : `public/icon.svg`, puis `node scripts/icons.mjs` et `node scripts/splash.mjs`.
- **Contrôles visuels** : `node scripts/shots2.mjs dark|light` (captures dans `/tmp/shots/d`), `node scripts/shots3.mjs` (feuilles, glisser-déposer), `node scripts/audit-ui.mjs` (pas de scroll horizontal, zones tactiles ≥ 44 px). Ces scripts écrivent dans `/tmp` et visent un Mac : chemins à adapter sous Windows.

## 7. V2 prévue (non bloquée)

Import Strava / Apple Santé, mensurations, export PDF, vidéos d'exercices, autres distances et objectifs. (Déjà faits depuis : import Garmin et Google Health, suivi du poids, minuteur de repos, diète, ouverture hors réseau.)

- **RIR** : plus saisi ni affiché dans l'interface ; le champ reste en base (compatibilité) et vaut la cible de l'exercice, donc la progression ne dépend que des reps réussies.
