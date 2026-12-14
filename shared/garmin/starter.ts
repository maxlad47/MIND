// Accès officiel Garmin « Starter » (Garmin Connect Developer Program, OAuth2 PKCE, mode push).
// Seule méthode de liaison Garmin : un clic sur la page Garmin, puis Garmin ENVOIE les données à MIND (garmin-push).
// Toute la logique est ici, avec des dépendances injectées (base, réseau, horloge) : les Edge Functions garmin-connect, garmin-callback
// et garmin-push ne sont que des branchements, et les tests tournent sans Garmin ni Supabase.
//
// VÉRIFIÉ dans la spécification officielle « OAuth2.0 PKCE Specification » (developerportal.garmin.com/sites/default/files/OAuth2PKCE.pdf) :
//   - autorisation : GET https://connect.garmin.com/oauth2Confirm (response_type=code, client_id, code_challenge, code_challenge_method=S256,
//     redirect_uri et state facultatifs) ; vérificateur PKCE de 43 à 128 caractères [A-Za-z0-9-._~] ;
//   - jeton : POST https://connectapi.garmin.com/di-oauth2-service/oauth/token, formulaire (grant_type, client_id, client_secret, code,
//     code_verifier, redirect_uri) ; réponse JSON access_token, expires_in (86400), refresh_token, refresh_token_expires_in (~90 jours) ;
//     Garmin conseille de retirer 600 s à la durée ; chaque renouvellement renvoie un NOUVEAU refresh_token (à garder) ;
//   - pas d'identifiant d'utilisateur dans le jeton : GET https://apis.garmin.com/wellness-api/rest/user/id → {"userId": "…"} ;
//   - permissions accordées : GET …/user/permissions (ACTIVITY_EXPORT, HEALTH_EXPORT…) ; leurs changements arrivent par notification ;
//   - DELETE …/user/registration : OBLIGATOIRE quand l'utilisateur délie ou supprime son compte depuis MIND.
// TODO(garmin) : à relire dans la documentation Health API / Activity API du portail (pas publique) :
//   - forme des notifications (noms des champs de `activities`, `activityFiles`, `dailies`, `sleeps`, `deregistrations`,
//     `userPermissionsChange`) : les lecteurs ci-dessous essaient les noms connus et ignorent le reste sans planter ;
//   - adresses de rattrapage (backfill) appelées après la liaison.
import { runIdOf } from './analysis.ts'
import { decryptSecret, encryptSecret } from './crypto.ts'
import { parseFitFile } from './fit.ts'
import { isRunType, type ActivityType, type GarminLink, type HealthDay, type ImportedRun, type RunData } from './types.ts'
import { removeFromGarmin, WORKOUT_PERMISSION, type WorkoutLink } from './training.ts'

export const STARTER = {
  authorizeUrl: 'https://connect.garmin.com/oauth2Confirm',
  tokenUrl: 'https://connectapi.garmin.com/di-oauth2-service/oauth/token',
  api: 'https://apis.garmin.com/wellness-api/rest',
}
/** Sans l'export des activités, la liaison n'a pas de sens (on refuse, comme pour Google). La santé (pas, sommeil) est un plus. */
export const REQUIRED_PERMISSION = 'ACTIVITY_EXPORT'
/**
 * Après une liaison (ou une nouvelle autorisation pour ajouter « Workout Import »), une désinscription reçue pendant ce délai est vérifiée
 * auprès de Garmin avant de tout effacer : elle peut viser l'ANCIEN accès, remplacé par le nouveau.
 */
export const RELINK_GRACE_MS = 15 * 60 * 1000
/** Jours rattrapés juste après la liaison (pas, sommeil, dépense : l'historique de « selon ma dépense »). */
export const BACKFILL_DAYS = 15
/** Le jeton de renouvellement vit ~90 jours : on le renouvelle dès qu'il lui reste moins que ça (une réception par jour suffit à le garder vivant). */
const REFRESH_KEEPALIVE_MS = 30 * 86400000

export interface StarterConfig {
  clientId: string
  clientSecret: string
  /** Adresse de garmin-callback, identique à celle déclarée sur le portail Garmin. */
  redirectUri: string
  /** Adresse de l'app (ex. https://maxlad47.github.io/MIND/), pour revenir dans MIND après l'écran Garmin. */
  appUrl: string
  /** Secret présent dans l'adresse de notification configurée chez Garmin (Garmin ne signe pas ses envois). */
  pushSecret: string
  /**
   * Verrou de l'envoi des séances sur la montre, pendant les essais : comptes MIND autorisés (secret GARMIN_WORKOUTS_USERS,
   * identifiants séparés par des virgules, ou `*` pour tous). Absent = personne.
   */
  workoutUsers?: string[] | '*'
}
export const workoutsAllowed = (cfg: Pick<StarterConfig, 'workoutUsers'>, userId: string): boolean =>
  cfg.workoutUsers === '*' || (Array.isArray(cfg.workoutUsers) && cfg.workoutUsers.includes(userId))
/** Lecture du secret GARMIN_WORKOUTS_USERS. */
export function parseWorkoutUsers(v: string | undefined): StarterConfig['workoutUsers'] {
  const t = (v ?? '').trim()
  if (t === '*') return '*'
  const list = t.split(',').map((x) => x.trim()).filter(Boolean)
  return list.length ? list : undefined
}

/** Ligne `integrations` d'une liaison Starter (provider = 'garmin'). Jetons chiffrés ; `permissions` voyage dans le même champ chiffré. */
export interface StarterIntegration {
  userId: string
  /** Identifiant Garmin de l'utilisateur (le même pour toujours) : relie une notification au compte MIND. */
  garminUserId: string
  refreshEnc: string
  accessEnc?: string
  /** Fin de validité du jeton d'accès (ms, marge de 10 min déjà retirée). */
  accessExp?: number
  /** Fin de validité du jeton de renouvellement (ms). */
  refreshExp: number
  permissions: string[]
  lastSync?: string
  status: 'liee' | 'a_renouveler'
  /** Moment de la dernière autorisation sur l'écran Garmin (ms). */
  linkedAt?: number
}

/** Santé du jour à fusionner (jamais à remplacer : pas, sommeil et sports arrivent séparément). `sport` : une activité, comptée une fois. */
export interface HealthPatch {
  id: string
  clientId: string
  date: string
  patch: Partial<Pick<HealthDay, 'steps' | 'sleepMinutes' | 'sleepScore' | 'sleepPhases' | 'kcalTotal' | 'kcalActive'>>
  sport?: { id: string; kcal?: number; type: ActivityType }
}

export type HttpFetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; text(): Promise<string>; json(): Promise<unknown>; arrayBuffer(): Promise<ArrayBuffer> }>

/** Erreur d'appel Garmin ; `status` 0 = réseau. */
export class GarminError extends Error {
  constructor(public status: number, message?: string) { super(message ?? `Garmin ${status}`) }
}

/** Type d'activité Garmin (ex. `TRAIL_RUNNING`) → type MIND (seules les courses sont rattachées ; le reste sert aux sports du jour). */
export function typeFromKey(key?: string): ActivityType | undefined {
  if (!key) return undefined
  const k = key.toLowerCase()
  if (k.includes('treadmill')) return 'tapis'
  if (k.includes('trail')) return 'trail'
  if (k.includes('track')) return 'piste'
  if (k.includes('run')) return 'route'
  if (k.includes('cycl') || k.includes('bik')) return 'velo'
  if (k.includes('walk') || k.includes('hik')) return 'marche'
  if (k.includes('strength')) return 'muscu'
  return 'autre'
}

/** Notification déposée dans l'app (boîte de réception). */
export interface Notif { id: string; title: string; body: string; link?: string }

export interface StarterDeps {
  /** Utilisateur du jeton de session Supabase, ou null. */
  userFromJwt(jwt: string): Promise<{ id: string; role: 'coach' | 'client' } | null>
  /** Efface la liaison (jetons chiffrés) du serveur. */
  deleteIntegration(userId: string): Promise<void>
  /**
   * Efface les données reçues de Garmin : courses (source « garmin ») et santé du jour (pas, sommeil, kcal).
   * La santé est gardée si Google Health est lié (elle vient aussi de Google). Les .fit importés à la main restent.
   */
  deleteGarminData(userId: string): Promise<void>
  /** Écrit les activités qui n'existent pas encore (jamais d'écrasement : le client a pu les rattacher). */
  insertRunsIfMissing(runs: ImportedRun[]): Promise<void>
  existingRunIds(clientId: string, ids: string[]): Promise<Set<string>>
  writeLink(link: GarminLink): Promise<void>
  /** Dépose une notification dans l'app ; sans doublon pour un même id. */
  notify(userId: string, n: Notif): Promise<void>
  /** Secret de chiffrement des jetons (GARMIN_KEY_SECRET). */
  secret: string
  now(): number
  fetch: HttpFetch
  /** Attente (tests : instantanée). */
  sleep?: (ms: number) => Promise<void>
  getStarter(userId: string): Promise<StarterIntegration | null>
  saveStarter(i: StarterIntegration): Promise<void>
  userByProviderId(garminUserId: string): Promise<string | null>
  mergeHealth(patches: HealthPatch[]): Promise<void>
  /** Séances envoyées sur la montre (table garmin_workouts, jamais lisible depuis l'app). */
  getWorkoutLinks(userId: string): Promise<WorkoutLink[]>
  /** Réserve la création d'une séance, contre les doublons : faux si une autre synchro l'a déjà réservée. */
  reserveWorkoutLink(userId: string, sessionId: string, date: string): Promise<boolean>
  saveWorkoutLink(l: WorkoutLink): Promise<void>
  deleteWorkoutLink(userId: string, sessionId: string): Promise<void>
  deleteWorkoutLinks(userId: string): Promise<void>
}

export interface Reply { status: number; body: Record<string, unknown> }
const reply = (status: number, error?: string, message?: string, extra: Record<string, unknown> = {}): Reply => ({ status, body: error ? { error, message, ...extra } : { ok: true, ...extra } })
export const linkOf = (clientId: string, state: GarminLink['state'], i?: StarterIntegration, message?: string): GarminLink =>
  ({ id: clientId, clientId, allowed: true, state, via: 'starter', lastSyncAt: i?.lastSync, message, ...(i ? { workouts: i.permissions.includes(WORKOUT_PERMISSION) } : {}) })
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10)

// ------------------------------------------------------------------ state OAuth signé et PKCE (aucun stockage)

const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const unb64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=')), (c) => c.charCodeAt(0))
async function hmac(secret: string, msg: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('garmin-starter.' + secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return b64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(msg))))
}
/** Comparaison à durée constante (secret de l'adresse de notification). */
export function sameSecret(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false
  let d = 0
  for (let k = 0; k < a.length; k++) d |= a.charCodeAt(k) ^ b.charCodeAt(k)
  return d === 0
}
/**
 * Secret de l'adresse de notification. Garmin RETIRE les paramètres (`?…`) de l'adresse configurée (vu en production le 11/12/2026) :
 * le secret est donc le dernier segment du chemin, `…/functions/v1/garmin-push/<secret>`. `?token=` reste accepté (tests à la main).
 */
export function pushSecretOf(url: string): string | undefined {
  const u = new URL(url)
  const m = u.pathname.match(/\/garmin-push\/([^/]+)\/?$/)
  return m?.[1] ?? u.searchParams.get('token') ?? undefined
}
/**
 * Porte d'entrée de garmin-push, décidée AVANT de lire le corps (seule l'adresse est regardée).
 * - mauvais secret → 401 ;
 * - en Europe (`SB_REGION` commence par `eu-`) → traitement ;
 * - ailleurs (Garmin appelle depuis les États-Unis, et Supabase lance alors la fonction là-bas) → refus immédiat, sans lire ni relayer :
 *   307 vers la même adresse + `forceFunctionRegion=eu-west-1`. C'est Garmin qui renvoie (ou non) sa notification en Irlande ;
 *   MIND n'envoie rien. Si l'adresse porte déjà `forceFunctionRegion` (jamais de boucle) ou si la région est inconnue → 503.
 */
export type PushGate = { action: 'traiter' } | { action: 'refuser'; status: 401 | 503 } | { action: 'europe'; location: string }
export function pushGate(publicUrl: string, region: string, pushSecret: string): PushGate {
  const token = pushSecretOf(publicUrl)
  if (!token || !sameSecret(token, pushSecret)) return { action: 'refuser', status: 401 }
  if (region.startsWith('eu-')) return { action: 'traiter' }
  const u = new URL(publicUrl)
  if (!region || u.searchParams.has('forceFunctionRegion')) return { action: 'refuser', status: 503 }
  u.searchParams.set('forceFunctionRegion', 'eu-west-1')
  return { action: 'europe', location: u.toString() }
}
const STATE_TTL_MS = 15 * 60 * 1000
/** Chemin de retour accepté : une route de l'app (routeur à dièse), jamais une autre adresse. */
const safePath = (p: unknown): string => (typeof p === 'string' && /^\/[A-Za-z0-9/_-]*$/.test(p) && !p.startsWith('//') ? p : '/')

export async function signState(userId: string, returnPath: string, secret: string, now: number): Promise<string> {
  const payload = b64url(new TextEncoder().encode(JSON.stringify({ u: userId, r: safePath(returnPath), e: now + STATE_TTL_MS, n: b64url(crypto.getRandomValues(new Uint8Array(9))) })))
  return `${payload}.${await hmac(secret, payload)}`
}
export async function verifyState(state: string, secret: string, now: number): Promise<{ userId: string; returnPath: string } | null> {
  const [payload, sig] = state.split('.')
  if (!payload || !sig || !sameSecret(await hmac(secret, payload), sig)) return null
  try {
    const o = JSON.parse(new TextDecoder().decode(unb64url(payload))) as { u?: string; r?: string; e?: number }
    if (!o.u || !o.e || o.e < now) return null
    return { userId: o.u, returnPath: safePath(o.r) }
  } catch { return null }
}
/** PKCE : le vérificateur (43 caractères base64url) se déduit du `state`, il n'est jamais stocké. */
export const codeVerifierOf = (state: string, secret: string) => hmac(secret, `pkce.${state}`)
export async function codeChallengeOf(verifier: string): Promise<string> {
  return b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))
}

export async function buildAuthorizeUrl(cfg: StarterConfig, secret: string, userId: string, returnPath: string, now: number): Promise<string> {
  const state = await signState(userId, returnPath, secret, now)
  const challenge = await codeChallengeOf(await codeVerifierOf(state, secret))
  const q = new URLSearchParams({ response_type: 'code', client_id: cfg.clientId, code_challenge: challenge, code_challenge_method: 'S256', redirect_uri: cfg.redirectUri, state })
  return `${STARTER.authorizeUrl}?${q}`
}

// ------------------------------------------------------------------ appels Garmin

/** Début de la réponse d'erreur, pour les journaux (jamais de jeton : Garmin ne les renvoie pas dans ses erreurs). */
const snippet = async (res: { text(): Promise<string> }) => { try { return (await res.text()).replace(/\s+/g, ' ').slice(0, 200) } catch { return '' } }

export interface Tokens { access: string; refresh: string; accessExp: number; refreshExp: number }

async function tokenRequest(deps: Pick<StarterDeps, 'fetch' | 'now'>, cfg: StarterConfig, params: Record<string, string>): Promise<Tokens> {
  const body = new URLSearchParams({ ...params, client_id: cfg.clientId, client_secret: cfg.clientSecret }).toString()
  let res
  try { res = await deps.fetch(STARTER.tokenUrl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body }) } catch { throw new GarminError(0, 'Garmin injoignable') }
  if (!res.ok) throw new GarminError(res.status, `jeton : HTTP ${res.status} ${await snippet(res)}`)
  const j = (await res.json()) as { access_token?: string; refresh_token?: string; expires_in?: number; refresh_token_expires_in?: number }
  if (!j.access_token || !j.refresh_token) throw new GarminError(502, 'Réponse de jeton incomplète')
  const now = deps.now()
  return {
    access: j.access_token, refresh: j.refresh_token,
    accessExp: now + Math.max(60, (j.expires_in ?? 86400) - 600) * 1000,
    refreshExp: now + (j.refresh_token_expires_in ?? 7775998) * 1000,
  }
}

async function api(deps: Pick<StarterDeps, 'fetch'>, token: string, pathOrUrl: string, method = 'GET', accept = 'application/json') {
  const url = pathOrUrl.startsWith('https://') ? pathOrUrl : STARTER.api + pathOrUrl
  let res
  try { res = await deps.fetch(url, { method, headers: { Authorization: `Bearer ${token}`, Accept: accept } }) } catch { throw new GarminError(0, 'Garmin injoignable') }
  if (!res.ok) throw new GarminError(res.status, `${new URL(url).pathname} : HTTP ${res.status} ${await snippet(res)}`)
  return res
}

export async function fetchUserId(deps: Pick<StarterDeps, 'fetch'>, token: string): Promise<string> {
  const j = (await (await api(deps, token, '/user/id')).json()) as { userId?: unknown }
  if (typeof j?.userId !== 'string' || !j.userId) throw new GarminError(502, 'Identifiant Garmin absent')
  return j.userId
}
/** La documentation montre un tableau de chaînes (son exemple est mal formé) : on accepte un tableau, ou le premier tableau d'un objet. */
export function parsePermissions(json: unknown): string[] {
  const list = Array.isArray(json) ? json : json && typeof json === 'object' ? Object.values(json as Record<string, unknown>).find(Array.isArray) ?? [] : []
  return (list as unknown[]).filter((p): p is string => typeof p === 'string')
}
export async function fetchPermissions(deps: Pick<StarterDeps, 'fetch'>, token: string): Promise<string[]> {
  return parsePermissions(await (await api(deps, token, '/user/permissions')).json())
}
/**
 * Juste après l'accord, Garmin met quelques secondes à enregistrer la liaison : /user/permissions répond 403
 * « partner_registration_not_found » (vu en production le 10/12/2026). On réessaie un peu ; `null` = toujours pas prêt.
 */
export async function permissionsWhenReady(deps: Pick<StarterDeps, 'fetch' | 'sleep'>, token: string, tries = 5, delayMs = 1500): Promise<string[] | null> {
  for (let k = 0; k < tries; k++) {
    try { return await fetchPermissions(deps, token) } catch (e) {
      if (!(e instanceof GarminError && e.status === 403)) throw e
      if (k < tries - 1) await (deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))))(delayMs)
    }
  }
  return null
}
/** Désinscription chez Garmin (obligatoire quand l'utilisateur délie ou supprime son compte depuis MIND). */
export async function deregister(deps: Pick<StarterDeps, 'fetch'>, token: string): Promise<void> {
  await api(deps, token, '/user/registration', 'DELETE')
}

/**
 * Rattrapage juste après la liaison : Garmin renvoie ensuite les données par notification (garmin-push). Au mieux : un échec ne bloque rien.
 * TODO(garmin) : chemins et paramètres à confirmer dans la documentation (backfill/<type>?summaryStartTimeInSeconds&summaryEndTimeInSeconds).
 */
export async function backfill(deps: Pick<StarterDeps, 'fetch' | 'now'>, token: string, days = BACKFILL_DAYS): Promise<void> {
  const end = Math.floor(deps.now() / 1000)
  const q = new URLSearchParams({ summaryStartTimeInSeconds: String(end - days * 86400), summaryEndTimeInSeconds: String(end) })
  for (const type of ['dailies', 'sleeps', 'activities']) {
    try { await api(deps, token, `/backfill/${type}?${q}`) } catch (e) { console.warn(`garmin backfill ${type} : ${e instanceof Error ? e.message : String(e)}`) }
  }
}

// ------------------------------------------------------------------ jetons d'un compte

/** Jeton d'accès valable (renouvelé si besoin, ou si le jeton de renouvellement approche de sa fin). `null` : accès perdu, liaison à refaire. */
export async function accessFor(deps: StarterDeps, cfg: StarterConfig, i: StarterIntegration): Promise<{ token: string; i: StarterIntegration } | null> {
  const now = deps.now()
  if (i.status === 'a_renouveler') return null
  if (i.accessEnc && (i.accessExp ?? 0) > now && i.refreshExp - now > REFRESH_KEEPALIVE_MS) return { token: await decryptSecret(i.accessEnc, deps.secret), i }
  let t: Tokens
  try { t = await tokenRequest(deps, cfg, { grant_type: 'refresh_token', refresh_token: await decryptSecret(i.refreshEnc, deps.secret) }) } catch (e) {
    if (e instanceof GarminError && (e.status === 400 || e.status === 401)) { await renew(deps, i); return null }
    if (i.accessEnc && (i.accessExp ?? 0) > now) return { token: await decryptSecret(i.accessEnc, deps.secret), i } // panne passagère : l'ancien jeton vaut encore
    throw e
  }
  const next: StarterIntegration = { ...i, refreshEnc: await encryptSecret(t.refresh, deps.secret), accessEnc: await encryptSecret(t.access, deps.secret), accessExp: t.accessExp, refreshExp: t.refreshExp }
  await deps.saveStarter(next)
  return { token: t.access, i: next }
}

/** Jeton de renouvellement refusé (expiré après 90 jours sans données, ou révoqué) : on le dit, l'utilisateur relie en un clic. */
async function renew(deps: StarterDeps, i: StarterIntegration): Promise<void> {
  const next: StarterIntegration = { ...i, status: 'a_renouveler', accessEnc: undefined, accessExp: undefined }
  await deps.saveStarter(next)
  await deps.writeLink(linkOf(i.userId, 'a_renouveler', next, 'Garmin demande de relier la montre.'))
  const tag = isoDay(deps.now())
  await deps.notify(i.userId, { id: `n-garmin-relink-${i.userId}-${tag}`, title: 'Relie ta montre Garmin', body: 'Garmin demande de confirmer la liaison : la réception est arrêtée. Profil → Montre, un clic suffit.', link: '/app/profile' })
}

// ------------------------------------------------------------------ liaison (garmin-connect)

export type ConnectRequest = { action: 'connect'; returnPath?: string } | { action: 'unlink'; clientId?: string }

export async function handleConnect(deps: StarterDeps, cfg: StarterConfig, jwt: string | undefined, req: ConnectRequest): Promise<Reply> {
  const user = jwt ? await deps.userFromJwt(jwt) : null
  if (!user) return reply(401, 'unauthorized', 'Connecte-toi pour continuer.')
  if (req?.action === 'connect') return reply(200, undefined, undefined, { redirectUrl: await buildAuthorizeUrl(cfg, deps.secret, user.id, req.returnPath ?? '/', deps.now()) })
  if (req?.action === 'unlink') {
    // le coach délie un client avant de supprimer son compte ; un client ne délie que lui-même
    const target = req.clientId && req.clientId !== user.id ? (user.role === 'coach' ? req.clientId : null) : user.id
    if (!target) return reply(403, 'forbidden', 'Seul le coach peut délier un autre compte.')
    await unlink(deps, cfg, target, 'app')
    return reply(200)
  }
  return reply(400, 'invalid', 'Action inconnue.')
}

/**
 * Délie et efface, quelle que soit l'origine : depuis MIND (« Délier », suppression du compte), depuis Garmin Connect (notification de
 * désinscription) ou par retrait d'une permission. Depuis MIND, Garmin est prévenu (DELETE registration), au mieux.
 */
export async function unlink(deps: StarterDeps, cfg: StarterConfig, userId: string, why: 'app' | 'garmin' | 'permissions'): Promise<void> {
  const i = await deps.getStarter(userId)
  if (i && why !== 'garmin') {
    try {
      const a = await accessFor(deps, cfg, i)
      if (a) {
        // « Délier » depuis MIND : les séances de MIND quittent aussi le calendrier Garmin (au mieux), tant que l'accès est encore valable
        if (why === 'app' && i.permissions.includes(WORKOUT_PERMISSION)) await removeAllWorkouts(deps, a.token, userId)
        await deregister(deps, a.token)
      }
    } catch (e) { console.warn(`garmin deregister ${userId} : ${e instanceof Error ? e.message : String(e)}`) }
  }
  await deps.deleteWorkoutLinks(userId)
  await deps.deleteIntegration(userId) // jetons effacés du serveur
  await deps.deleteGarminData(userId) // et les données reçues de Garmin avec eux
  const message = why === 'garmin' ? 'Accès retiré depuis Garmin Connect : les données Garmin ont été effacées.' : why === 'permissions' ? 'Permission retirée dans Garmin Connect : les données Garmin ont été effacées.' : undefined
  await deps.writeLink(linkOf(userId, 'non_liee', undefined, message))
  if (why !== 'app') {
    const tag = isoDay(deps.now())
    await deps.notify(userId, { id: `n-garmin-off-${userId}-${tag}`, title: 'Garmin déliée', body: `${message} Pour relier ta montre : Profil → Montre.`, link: '/app/profile' })
  }
}

/** Retire de Garmin toutes les séances envoyées par MIND, au mieux (une erreur n'empêche pas de délier). */
async function removeAllWorkouts(deps: StarterDeps, token: string, userId: string): Promise<void> {
  for (const l of await deps.getWorkoutLinks(userId)) {
    try { await removeFromGarmin(deps.fetch, token, l) } catch (e) { console.warn(`garmin séance ${l.sessionId} : ${e instanceof Error ? e.message : String(e)}`) }
  }
}

/**
 * Désinscription reçue juste après une nouvelle autorisation : on demande à Garmin si l'accès actuel répond encore.
 * Oui → la désinscription visait l'ancien accès, on garde tout. Non, ou le moindre doute (panne, jeton refusé) → on délie et on efface.
 */
async function stillLinked(deps: StarterDeps, cfg: StarterConfig, userId: string): Promise<boolean> {
  const i = await deps.getStarter(userId)
  if (!i || i.status !== 'liee' || !i.linkedAt || deps.now() - i.linkedAt > RELINK_GRACE_MS) return false
  try {
    const a = await accessFor(deps, cfg, i)
    if (!a) return false
    await fetchPermissions(deps, a.token)
    return true
  } catch { return false }
}

// ------------------------------------------------------------------ retour d'autorisation (garmin-callback)

/** `sans_seances` : liée, mais l'import de séances n'a pas été coché sur l'écran Garmin. */
export type CallbackResult = 'ok' | 'sans_seances' | 'refus' | 'erreur' | 'portees' | 'deja'

export async function handleCallback(deps: StarterDeps, cfg: StarterConfig, params: Record<string, string>): Promise<{ redirect: string; result: CallbackResult }> {
  const st = params.state ? await verifyState(params.state, deps.secret, deps.now()) : null
  // l'app utilise un routeur à dièse : `https://…/MIND/?garmin=ok#/app/profile`
  const back = (result: CallbackResult, path = st?.returnPath ?? '/') => ({ redirect: `${cfg.appUrl.split(/[?#]/)[0]}?garmin=${result}#${path}`, result })
  if (!st) return back('erreur', '/')
  if (params.error || !params.code) return back('refus') // annulé sur l'écran Garmin

  let t: Tokens, garminUserId: string, perms: string[] | null
  try {
    t = await tokenRequest(deps, cfg, { grant_type: 'authorization_code', code: params.code, code_verifier: await codeVerifierOf(params.state, deps.secret), redirect_uri: cfg.redirectUri })
    garminUserId = await fetchUserId(deps, t.access)
    perms = await permissionsWhenReady(deps, t.access)
  } catch (e) {
    console.warn(`garmin callback : ${e instanceof Error ? e.message : String(e)}`)
    return back('erreur')
  }
  // permissions pas encore lisibles chez Garmin : on lie quand même, elles seront lues à la première réception (et une permission
  // retirée arrive de toute façon par notification)
  if (perms === null) console.warn('garmin callback : permissions pas encore disponibles chez Garmin, lues plus tard')
  const permissions = perms ?? []
  if (perms !== null && !permissions.includes(REQUIRED_PERMISSION)) {
    try { await deregister(deps, t.access) } catch { /* au mieux */ }
    return back('portees')
  }
  const other = await deps.userByProviderId(garminUserId)
  if (other && other !== st.userId) return back('deja') // ce compte Garmin est déjà lié à un autre compte MIND : on n'y touche pas

  // nouvelle autorisation sur un compte déjà lié (ex. pour ajouter « Workout Import ») : la liaison et les données restent
  const prev = await deps.getStarter(st.userId)
  const same = prev?.garminUserId === garminUserId
  if (prev && !same) await deps.deleteWorkoutLinks(st.userId) // autre compte Garmin : les séances envoyées ne sont pas chez lui
  const i: StarterIntegration = {
    userId: st.userId, garminUserId, permissions, status: 'liee', linkedAt: deps.now(), lastSync: same ? prev.lastSync : undefined,
    refreshEnc: await encryptSecret(t.refresh, deps.secret), refreshExp: t.refreshExp,
    accessEnc: await encryptSecret(t.access, deps.secret), accessExp: t.accessExp,
  }
  await deps.saveStarter(i)
  await deps.writeLink(linkOf(st.userId, 'liee', i))
  // rattrapage des jours passés : seulement si Garmin l'autorise (sinon 412 « required HISTORICAL_DATA_EXPORT »)
  if (permissions.includes('HISTORICAL_DATA_EXPORT')) await backfill(deps, t.access)
  // « sans_seances » seulement pour les comptes qui ont l'envoi de séances (verrou) : les autres ne sont pas concernés
  return back(perms !== null && !permissions.includes(WORKOUT_PERMISSION) && workoutsAllowed(cfg, st.userId) ? 'sans_seances' : 'ok')
}

// ------------------------------------------------------------------ notifications (garmin-push)

type Obj = Record<string, unknown>
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : typeof v === 'number' ? String(v) : undefined)
const dateOf = (v: unknown): string | undefined => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : undefined)
const minutes = (sec: number | undefined) => (sec === undefined ? undefined : Math.round(sec / 60))
const localOf = (o: Obj): string | undefined => {
  const s = num(o.startTimeInSeconds)
  return s === undefined ? undefined : new Date((s + (num(o.startTimeOffsetInSeconds) ?? 0)) * 1000).toISOString().slice(0, 19)
}

/** Résumé d'activité (notification `activities`). Champs attendus : activityId/summaryId, activityType, startTimeInSeconds, startTimeOffsetInSeconds, durationInSeconds, distanceInMeters, averageHeartRateInBeatsPerMinute, maxHeartRateInBeatsPerMinute, totalElevationGainInMeters, activeKilocalories, manual. */
export function parseStarterActivity(payload: unknown): RunData & { externalId: string } {
  const o = (payload ?? {}) as Obj
  const id = str(o.activityId) ?? str(o.summaryId)
  const startAt = localOf(o)
  if (id === undefined || startAt === undefined) throw new Error('Activité Garmin illisible.')
  const km = Math.round(((num(o.distanceInMeters) ?? 0) / 1000) * 1000) / 1000
  const seconds = Math.round(num(o.durationInSeconds) ?? 0)
  return {
    externalId: `garmin:${id}`, startAt, km, seconds, avgPaceSec: km > 0 ? Math.round(seconds / km) : 0,
    avgHr: num(o.averageHeartRateInBeatsPerMinute), maxHr: num(o.maxHeartRateInBeatsPerMinute), elevationGain: num(o.totalElevationGainInMeters),
    activityType: typeFromKey(typeof o.activityType === 'string' ? o.activityType : undefined) ?? 'autre',
  }
}

/** Pas et dépense du jour (notification `dailies`) : calendarDate, steps, activeKilocalories, bmrKilocalories. */
export function dailyPatch(o: Obj): HealthPatch['patch'] & { date?: string } {
  const active = num(o.activeKilocalories), bmr = num(o.bmrKilocalories)
  return {
    date: dateOf(o.calendarDate), steps: num(o.steps),
    kcalActive: active !== undefined ? Math.max(0, Math.round(active)) : undefined,
    kcalTotal: active !== undefined && bmr !== undefined ? Math.round(active + bmr) : undefined,
  }
}

/** Nuit (notification `sleeps`) : calendarDate, durationInSeconds, deep/light/rem/awake, overallSleepScore.value. */
export function sleepPatch(o: Obj): HealthPatch['patch'] & { date?: string } {
  const deep = num(o.deepSleepDurationInSeconds), light = num(o.lightSleepDurationInSeconds), rem = num(o.remSleepInSeconds) ?? num(o.remSleepDurationInSeconds), awake = num(o.awakeDurationInSeconds)
  const asleep = [deep, light, rem].some((v) => v !== undefined) ? (deep ?? 0) + (light ?? 0) + (rem ?? 0) : num(o.durationInSeconds)
  const score = o.overallSleepScore && typeof o.overallSleepScore === 'object' ? num((o.overallSleepScore as Obj).value) : num(o.overallSleepScore)
  const phases = { deepMin: minutes(deep), lightMin: minutes(light), remMin: minutes(rem), awakeMin: minutes(awake) }
  return { date: dateOf(o.calendarDate), sleepMinutes: minutes(asleep), sleepScore: score, sleepPhases: Object.values(phases).some((v) => v !== undefined) ? phases : undefined }
}

const clean = <T extends Obj>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T

export interface PushOutcome { status: number; received: number; background?: Promise<void> }

/** Adresse de téléchargement donnée par Garmin : on n'y envoie notre jeton que si c'est bien Garmin (jamais ailleurs). */
const garminUrl = (u: unknown): string | undefined => {
  if (typeof u !== 'string') return undefined
  try { const x = new URL(u); return x.protocol === 'https:' && x.hostname === 'apis.garmin.com' ? x.toString() : undefined } catch { return undefined }
}

/**
 * Réception d'une notification Garmin. Chaque type arrive à la même adresse, sous sa propre clé (`activities`, `dailies`…).
 * Les données sont écrites tout de suite (réponse rapide) ; ce qui demande un téléchargement chez Garmin (fichiers .fit, mode « ping »)
 * part en arrière-plan (`background`). Un compte inconnu est ignoré, et la réponse est 200 pour que Garmin ne renvoie pas en boucle.
 */
export async function handlePush(deps: StarterDeps, cfg: StarterConfig, req: { token?: string; body: unknown }): Promise<PushOutcome> {
  if (!req.token || !sameSecret(req.token, cfg.pushSecret)) return { status: 401, received: 0 }
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>
  const users = new Map<string, string | null>()
  const userOf = async (gid: unknown): Promise<string | null> => {
    const id = str(gid)
    if (!id) return null
    if (!users.has(id)) users.set(id, await deps.userByProviderId(id))
    return users.get(id)!
  }
  const touched = new Set<string>()
  const patches: HealthPatch[] = []
  const runs: ImportedRun[] = []
  const later: (() => Promise<void>)[] = []
  let received = 0

  for (const [type, value] of Object.entries(body)) {
    if (!Array.isArray(value)) continue
    for (const raw of value) {
      if (!raw || typeof raw !== 'object') continue
      const o = raw as Obj
      const userId = await userOf(o.userId)
      if (!userId) continue
      received++

      if (type === 'deregistrations') {
        if (await stillLinked(deps, cfg, userId)) { console.warn(`garmin : désinscription ignorée pour ${userId}, l'accès renouvelé répond`); continue }
        await unlink(deps, cfg, userId, 'garmin'); touched.delete(userId); continue
      }
      if (type === 'userPermissionsChange') {
        const i = await deps.getStarter(userId)
        if (!i) continue
        const now = Array.isArray(o.permissions) ? parsePermissions(o.permissions) : []
        const lost = i.permissions.filter((p) => !now.includes(p))
        // export des activités absent, ou une permission de données retirée : on délie et on efface, comme « Délier »
        if (!now.includes(REQUIRED_PERMISSION) || lost.some((p) => p !== WORKOUT_PERMISSION)) { await unlink(deps, cfg, userId, 'permissions'); touched.delete(userId); continue }
        const next = { ...i, permissions: now }
        await deps.saveStarter(next)
        await deps.writeLink(linkOf(userId, i.status, next))
        // seul l'import de séances est retiré : la liaison et les données restent, MIND arrête simplement d'envoyer des séances
        if (lost.includes(WORKOUT_PERMISSION)) {
          await deps.deleteWorkoutLinks(userId)
          await deps.notify(userId, { id: `n-garmin-seances-off-${userId}-${isoDay(deps.now())}`, title: 'Séances sur la montre arrêtées', body: 'Tu as retiré l\'import de séances dans Garmin Connect : MIND n\'envoie plus tes séances. Les séances déjà envoyées restent dans ton calendrier Garmin. Tes sorties, pas et nuits arrivent toujours.', link: '/app/profile' })
        }
        continue
      }
      touched.add(userId)

      // mode « ping » : Garmin donne seulement une adresse où télécharger
      const url = garminUrl(o.callbackURL)
      if (type === 'activityFiles') {
        if (url && (str(o.fileType) ?? 'FIT').toUpperCase() === 'FIT') later.push(() => importFile(deps, cfg, userId, o, url))
        continue
      }
      if (url && ['activities', 'manuallyUpdatedActivities', 'dailies', 'sleeps'].includes(type) && num(o.startTimeInSeconds) === undefined && o.calendarDate === undefined) {
        later.push(() => fetchPing(deps, cfg, userId, type, url))
        continue
      }

      if (type === 'activities' || type === 'manuallyUpdatedActivities') {
        let d
        try { d = parseStarterActivity(o) } catch { continue }
        const id = d.externalId.slice('garmin:'.length)
        patches.push({ id: `${userId}-${d.startAt.slice(0, 10)}`, clientId: userId, date: d.startAt.slice(0, 10), patch: {}, sport: clean({ id, kcal: num(o.activeKilocalories) !== undefined ? Math.round(num(o.activeKilocalories)!) : undefined, type: d.activityType }) })
        // les courses enregistrées par la montre arrivent avec leur fichier (.fit, bien plus détaillé) ; une saisie à la main n'en a pas
        if (o.manual === true && isRunType(d.activityType)) runs.push({ ...d, id: runIdOf(d.externalId), clientId: userId, source: 'garmin', status: 'a_rattacher' })
      } else if (type === 'dailies' || type === 'sleeps') {
        const { date, ...patch } = type === 'dailies' ? dailyPatch(o) : sleepPatch(o)
        if (date) patches.push({ id: `${userId}-${date}`, clientId: userId, date, patch: clean(patch) })
      }
    }
  }

  if (runs.length) await deps.insertRunsIfMissing(runs) // idempotent : une sortie déjà reçue n'est jamais réécrite
  if (patches.length) await deps.mergeHealth(patches)
  for (const userId of touched) await markReceived(deps, cfg, userId)
  const background = later.length ? (async () => { for (const job of later) { try { await job() } catch (e) { console.warn(`garmin push : ${e instanceof Error ? e.message : String(e)}`) } } })() : undefined
  return { status: 200, received, background }
}

/** « Dernière réception » visible dans l'app. */
async function markReceived(deps: StarterDeps, cfg: StarterConfig, userId: string): Promise<void> {
  let i = await deps.getStarter(userId)
  if (!i || i.status !== 'liee') return
  // jeton de renouvellement proche de sa fin (aucun téléchargement depuis longtemps) : on le renouvelle ici, au mieux
  if (i.refreshExp - deps.now() < REFRESH_KEEPALIVE_MS) { try { const a = await accessFor(deps, cfg, i); if (!a) return; i = a.i } catch { /* prochaine réception */ } }
  // permissions pas encore lues à la liaison : on les lit maintenant, au mieux
  if (!i.permissions.length) { try { const a = await accessFor(deps, cfg, i); if (a) i = { ...a.i, permissions: await fetchPermissions(deps, a.token) } } catch { /* prochaine réception */ } }
  const next = { ...i, lastSync: new Date(deps.now()).toISOString() }
  await deps.saveStarter(next)
  await deps.writeLink(linkOf(userId, 'liee', next))
}

/** Fichier d'une activité (notification `activityFiles`) : on le télécharge et on le lit comme un .fit importé (tours, km par km, FC). */
async function importFile(deps: StarterDeps, cfg: StarterConfig, userId: string, o: Obj, url: string): Promise<void> {
  const gid = str(o.activityId) ?? str(o.summaryId)
  if (gid && (await deps.existingRunIds(userId, [runIdOf(`garmin:${gid}`)])).size) return // déjà reçue : rien à télécharger
  const i = await deps.getStarter(userId)
  const a = i && (await accessFor(deps, cfg, i))
  if (!a) return
  const res = await api(deps, a.token, url, 'GET', 'application/octet-stream, application/zip, */*')
  const data = await parseFitFile(new Uint8Array(await res.arrayBuffer()), gid ? `${gid}.fit` : undefined, { localStartAt: localOf(o) })
  const externalId = gid ? `garmin:${gid}` : data.externalId ?? `garmin:${data.startAt}`
  await deps.insertRunsIfMissing([{
    ...data, id: runIdOf(externalId), clientId: userId, source: 'garmin', externalId,
    status: isRunType(data.activityType) ? 'a_rattacher' : 'ignoree', note: isRunType(data.activityType) ? undefined : 'Ce n\'est pas une course à pied.',
  }])
}

/** Mode « ping » d'un résumé : on va chercher la liste à l'adresse donnée, puis même traitement qu'une notification « push ». */
async function fetchPing(deps: StarterDeps, cfg: StarterConfig, userId: string, type: string, url: string): Promise<void> {
  const i = await deps.getStarter(userId)
  const a = i && (await accessFor(deps, cfg, i))
  if (!a) return
  const json = await (await api(deps, a.token, url)).json()
  const list = Array.isArray(json) ? json : []
  const out = await handlePush(deps, cfg, { token: cfg.pushSecret, body: { [type]: list.map((x) => ({ ...(x as Obj), userId: a.i.garminUserId, callbackURL: undefined })) } })
  await out.background
}
