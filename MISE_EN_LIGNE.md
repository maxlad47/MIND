# Mettre MIND en ligne (GitHub Pages + Supabase)

Résultat : une adresse `https://<ton-compte>.github.io/MIND/` que les utilisateurs ouvrent sur leur iPhone.
Ils créent un compte, et tu vois leurs programmes et leurs séances dans ton espace coach, en temps réel.

## 1. Supabase (la base de données et les comptes) — 10 min

1. Crée un compte sur https://supabase.com puis **New project** (nom : `mind`, région : `West EU (Paris)` si disponible, note le mot de passe de la base).
2. **Authentication → Providers → Email** : laisse **« Confirm email »** activé (chaque nouvel inscrit valide son adresse : personne ne peut créer un compte avec l'email d'un autre). Voir aussi l'étape 6.
3. **SQL Editor → New query** : ouvre `supabase/setup.sql`, remplace `TON-EMAIL@exemple.com` par **l'email avec lequel tu créeras ton compte coach**, colle tout, **Run**.
4. **Project Settings → API** : copie **Project URL** et la clé **anon public**.
   (Ne copie jamais la clé `service_role`.)
5. **Sécurité (inscription sur invitation)** : **SQL Editor → New query**, colle tout `supabase/securite.sql`, **Run**. Ensuite, seules les personnes qui ont ton **code d'invitation** (onglet Clients de l'app coach, bouton « Inviter quelqu'un ») peuvent créer un compte. Le script protège aussi la boîte de notifications et les enregistrements (voir l'en-tête du fichier).
6. **Mails de l'app** (confirmation d'inscription, mot de passe oublié) : **Authentication → URL Configuration** → *Site URL* = `https://<ton-compte>.github.io/MIND/`, et ajoute la même adresse dans *Redirect URLs*. Puis **Authentication → Providers → Email** : active **« Confirm email »** (chaque nouvel inscrit valide son adresse par un lien) et, si proposé, une longueur minimale de mot de passe de **8**.
7. **Supprimer des profils** (bouton « Supprimer le profil » de la fiche client) : **SQL Editor → New query**, colle tout `supabase/suppression.sql`, **Run** → *« Success. No rows returned »*. Une seule fois ; sans ça, l'app affiche « Suppression pas encore activée sur le serveur ». Le même fichier active aussi **« Supprimer mon compte »** (Profil → Mes données) pour chaque client : si tu l'avais déjà exécuté avant le 10 décembre 2026, relance-le une fois.

## 2. Brancher le site — 2 min

Ouvre le fichier `.env.production` et colle les deux valeurs :

```
VITE_SUPABASE_URL=https://xxxx.supabase.co
VITE_SUPABASE_ANON_KEY=eyJ...
```

Ces deux valeurs sont publiques par conception : la protection des données vient des règles de sécurité (RLS) créées à l'étape 1.

## 3. Publier sur GitHub Pages — 3 min

1. Sur GitHub, dans le dépôt : **Settings → Pages → Build and deployment → Source : GitHub Actions**.
2. Envoie le projet (une fois, ou à chaque mise à jour) :
   ```bash
   git add -A && git commit -m "Mise à jour" && git push
   ```
3. Onglet **Actions** : attends le ✅ (1 à 2 min). Le site est en ligne.

## 4. Premier lancement

1. Ouvre l'adresse dans **Safari** sur ton iPhone, **crée ton compte avec l'email coach** : tu arrives dans l'espace coach.
2. Envoie l'adresse aux personnes qui vont utiliser l'app. Elles créent leur compte, remplissent le formulaire, et apparaissent dans ta liste de clients.
3. Sur iPhone : Partager → **Sur l'écran d'accueil**.

## Ce qui est inclus / pas encore

- ✅ Comptes, programmes, séances, charges saisies, commentaires, alertes, suivi coach, temps réel.
- ✅ Utilisable sans réseau (salle en sous-sol) : les saisies partent dès que le réseau revient.
- ⏳ Notifications push serveur et personnalisation par l'IA : demandent des fonctions serveur Supabase supplémentaires (voir le README). L'app marche très bien sans : le moteur de règles fait tout le travail.

---

## Garmin : clé API personnelle (retirée)
La liaison par clé personnelle a été remplacée par l'accès officiel « Starter » (section suivante) : fonctions `garmin-personal-*`, tâche
`mind-garmin-sync` et passage par les États-Unis supprimés. Les données de montre ne sont jamais envoyées à l'IA.

## Garmin officiel (« Starter ») : liaison en un clic, Garmin envoie les données

Le client touche « Lier ma montre Garmin », accepte sur la page Garmin, et c'est tout : plus de clé à créer ni à renouveler.
Garmin **envoie** ensuite à MIND, après chaque synchro de la montre avec Garmin Connect : le fichier .FIT de chaque activité
(même détail qu'avant : tours, km par km, FC), les pas et la dépense du jour, les nuits. Tout est reçu et traité en Irlande.
- **Délier** dans MIND : Garmin est prévenu (désinscription obligatoire), jetons et données Garmin effacés. Pareil quand un compte est supprimé.
- **Accès retiré depuis Garmin Connect**, ou une permission décochée : Garmin prévient MIND, qui efface **automatiquement** les données Garmin du compte.
- Une saisie manuelle dans Garmin Connect (pas de fichier) crée quand même la sortie, à partir de son résumé.

### Clés et secrets (ne jamais les coller dans une conversation)
`.env.garmin.local` (ignoré par Git) contient `GARMIN_KEY_SECRET` (déjà en ligne), `GARMIN_PUSH_SECRET` (généré) et deux lignes à remplir :
`GARMIN_CLIENT_ID` et `GARMIN_CLIENT_SECRET` (portail Garmin, page de l'app). Puis :
```bash
npx supabase secrets set --env-file .env.garmin.local
```

### Avant tout : Garmin accepte-t-il nos serveurs d'Europe ?
```bash
npx supabase functions deploy garmin-probe --no-verify-jwt --import-map supabase/functions/deno.json
```
Claude appelle ensuite `garmin-probe` région par région (`?forceFunctionRegion=eu-west-1`, `eu-west-3`, `us-east-1`…). Attendu : des
codes 400/401 (une fausse demande refusée normalement). Un 500, un 403 ou une page HTML depuis l'Europe = Garmin bloque ces serveurs : ne pas
brancher Starter. Après le test : `npx supabase functions delete garmin-probe`.

### Mise en service
1. SQL Editor : coller le **BLOC 3** de `supabase/garmin.sql` → **Run**.
2. Déployer :
```bash
npx supabase functions deploy garmin-connect --import-map supabase/functions/deno.json
npx supabase functions deploy garmin-callback --no-verify-jwt --import-map supabase/functions/deno.json
npx supabase functions deploy garmin-push --no-verify-jwt --import-map supabase/functions/deno.json
```
3. Portail Garmin, **Endpoint Configuration** : même adresse pour tous les types utilisés (copiée dans le presse-papier, jamais affichée) :
```bash
echo "https://awlpnsqphnmtzhbkadiy.supabase.co/functions/v1/garmin-push?token=$(grep '^GARMIN_PUSH_SECRET=' .env.garmin.local | cut -d= -f2-)&forceFunctionRegion=eu-west-1" | tr -d '\n' | pbcopy
```
   Activer : *Activity Files* (ping), *Activities*, *Dailies*, *Sleeps* (push), *Deregistrations*, *User Permissions*. Le reste : désactivé (*on hold*).
   La fin `&forceFunctionRegion=eu-west-1` garde le traitement en Irlande : ne pas l'enlever.
4. `VITE_GARMIN_ENABLED=true` dans `.env.production`, puis pousser (l'app se republie).
5. Chacun : Profil → Montre → « Lier ma montre Garmin », tout accepter sur la page Garmin.

### Retrait des clés personnelles (fait après le passage de tout le monde)
Fonctions `garmin-personal-*` supprimées (`npx supabase functions delete …`), BLOC 4 de `supabase/garmin.sql` (tâche `mind-garmin-sync`
arrêtée, clés effacées), `GARMIN_REGION` et `VITE_GARMIN_PERSONAL` retirés, politique et écran d'accord sans transfert vers les États-Unis.
Chacun supprime aussi sa clé dans Garmin Connect (Réglages → Personal API).

## Google Health (Fitbit, Pixel Watch) : liaison en un clic

Même fonctionnement que Garmin : le client la lie une fois dans **Profil → Montre** (aucune autorisation du coach), et ses **pas, sa nuit et ses courses** arrivent tout seuls, dans les mêmes écrans et avec les mêmes analyses. Différences :
- **pas de clé à copier** : le client touche « Lier mon compte Google Health », se connecte à Google et accepte. C'est tout ;
- **plus rapide** : Google prévient MIND dès qu'il y a du nouveau (une course, une nuit). La synchro toutes les 30 minutes, à l'ouverture et au bouton « Synchroniser » sert de filet de sécurité ;
- **pas de score de sommeil** : Google ne le fournit pas. Durée et phases s'affichent, le score n'apparaît simplement pas.

> **Limite Google** : tant que l'app n'a pas passé l'audit de sécurité de Google, **100 comptes maximum**, et un écran « application non validée » au moment de la liaison (le client touche *Paramètres avancés → Accéder à MIND*). Largement suffisant pour MIND.

### 1. Côté Google (une seule fois, ~15 min) — sur https://console.cloud.google.com
1. **Nouveau projet** : nom `MIND`. Note son **numéro de projet** (tableau de bord du projet, « Project number » : des chiffres).
2. **API et services → Bibliothèque** : cherche **Google Health API** → **Activer**.
3. **Google Auth Platform → Branding** : nom de l'app `MIND`, ton e-mail, page de confidentialité `https://<ton-compte>.github.io/MIND/confidentialite.html`.
4. **Audience** : type **Externe**, puis **Publier l'application** (statut « En production »). ⚠️ Important : en mode « Test », Google coupe l'accès **tous les 7 jours** et chacun devrait se relier chaque semaine.
5. **Accès aux données → Ajouter des champs d'application** : coche les trois en **lecture seule** :
   `googlehealth.activity_and_fitness.readonly`, `googlehealth.sleep.readonly`, `googlehealth.health_metrics_and_measurements.readonly`.
6. **Clients → Créer un client** : type **Application Web**, *URI de redirection autorisés* :
   `https://awlpnsqphnmtzhbkadiy.supabase.co/functions/v1/google-health-callback`
   → Google affiche un **ID client** et un **code secret** : garde la fenêtre ouverte pour l'étape suivante.

### 2. Côté Supabase — dans le Terminal, depuis le dossier du projet
1. **Créer un fichier `.env.google.local`** (il est ignoré par Git, comme `.env.garmin.local`) avec ces 4 lignes :
   ```
   GOOGLE_HEALTH_CLIENT_ID=<ID client de l'étape 1.6>
   GOOGLE_HEALTH_CLIENT_SECRET=<code secret de l'étape 1.6>
   GOOGLE_HEALTH_WEBHOOK_SECRET=Bearer <résultat de : openssl rand -hex 32>
   APP_URL=https://<ton-compte>.github.io/MIND/
   ```
   puis `npx supabase secrets set --env-file .env.google.local` → *« Finished supabase secrets set. »* (le secret de chiffrement `GARMIN_KEY_SECRET` déjà envoyé sert aussi à Google).
2. **Créer les tables** : SQL Editor → colle le **BLOC 1** de `supabase/google-health.sql` → **Run**.
3. **Déployer les fonctions** (les deux dernières sans contrôle de session : c'est Google qui les appelle, elles sont protégées autrement) :
   `npx supabase functions deploy google-health-link google-health-sync --import-map supabase/functions/deno.json`
   `npx supabase functions deploy google-health-callback google-health-webhook --no-verify-jwt --import-map supabase/functions/deno.json`
   (`google-health-webhook` ne fait que contrôler le secret et relayer vers `google-health-sync` forcée en Irlande : aucune donnée de santé n'est traitée hors d'Europe, même si Google appelle depuis les États-Unis.)
   (avec le CLI Supabase 3.x, `--import-map` est obligatoire, sinon : « Relative import path "@supabase/supabase-js" not prefixed… »)
4. **Synchro de secours** : SQL Editor → **BLOC 2** de `supabase/google-health.sql` (mêmes remplacements que pour Garmin) → **Run**.

### 3. Notifications en direct (recommandé)
Sans cette étape, tout marche quand même (ouverture de l'app, toutes les 30 min, bouton). Avec, une course arrive dans MIND quelques instants après la synchro de la montre.
Dans la console Google, ouvre **Cloud Shell** (icône `>_` en haut à droite) et colle, en remplaçant `<NUMERO_PROJET>` et `<SECRET>` (la valeur **complète** de `GOOGLE_HEALTH_WEBHOOK_SECRET`, « Bearer » compris) :
```bash
curl -X POST "https://health.googleapis.com/v4/projects/<NUMERO_PROJET>/subscribers?subscriberId=mind" \
  -H "Authorization: Bearer $(gcloud auth print-access-token)" -H "Content-Type: application/json" \
  -d '{"endpointUri":"https://awlpnsqphnmtzhbkadiy.supabase.co/functions/v1/google-health-webhook",
       "subscriberConfigs":[{"dataTypes":["steps","sleep","exercise"],"subscriptionCreatePolicy":"AUTOMATIC"}],
       "endpointAuthorization":{"secret":"<SECRET>"}}'
```
Réponse attendue : `"state": "ACTIVE"`. (Google vérifie l'adresse en l'appelant deux fois, avec et sans le secret : la fonction répond comme il faut.)

### 4. Afficher la liaison dans l'app
Ajoute `VITE_GOOGLE_HEALTH=true` dans `.env.production`, pousse sur GitHub (le site se reconstruit), puis :
- **toi** : rien à faire, chaque compte peut lier sa montre ; la fiche du client affiche l'état de la liaison (rubrique **Montre**) ;
- **le client** : Profil → **Montre** → **Lier mon compte Google Health** → compte Google → accepter. Il doit avoir ouvert l'app Google Health (ou Fitbit) au moins une fois avec ce compte.

### Problèmes
- Le client a retiré l'accès dans son compte Google (ou l'app Google est restée en mode Test) : statut **« à reconnecter »**, le client et toi êtes prévenus ; un clic sur la ligne orange suffit.
- Le client a décoché « activité » ou « sommeil » sur l'écran Google : MIND refuse la liaison et lui dit quoi cocher. S'il décoche seulement « mesures », ses courses arrivent quand même, sans courbe de fréquence cardiaque.
- Points à confirmer avec une vraie Fitbit (non publiés en exemple par Google) : le détail **km par km** des sorties. Voir `TODO(google)` dans `shared/google/api.ts`.
