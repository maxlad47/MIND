// Liaison et synchronisation Google Health (Fitbit, Pixel Watch). Même fonctionnement que la clé Garmin (shared/garmin/handlers.ts) :
// jetons chiffrés côté serveur, mêmes enregistrements `ir` (sorties) et `hd` (santé du jour),
// donc mêmes analyses dans l'app. Différences : liaison en un clic (OAuth Google) au lieu d'une clé à coller, et Google PRÉVIENT
// MIND dès qu'il y a du nouveau (webhook) en plus de la synchro toutes les 30 minutes et à l'ouverture de l'app.
import { runIdOf } from '../garmin/analysis.ts'
import { decryptSecret, encryptSecret } from '../garmin/crypto.ts'
import { isRunType, type GarminLink, type HealthDay, type ImportedRun } from '../garmin/types.ts'
import {
  authorizeUrl, exchangeCode, fetchHealth, fetchHeartRate, getIdentity, GoogleError, isForbidden, isRetryLater, isUnauthorized, listExercises,
  refreshTokens, revokeToken, SCOPES, withHeartRate, type Fetch, type OAuthConfig,
} from './api.ts'

/** Ligne de la table `google_health_integrations` (inaccessible à l'API publique) : jetons chiffrés. */
export interface GoogleIntegration {
  userId: string
  /** Identifiant Google Health : relie une notification (webhook) au compte MIND. */
  healthUserId?: string
  refreshEnc: string
  accessEnc?: string
  /** Fin de validité du jeton d'accès (ms). */
  accessExp?: number
  scopes: string[]
  lastSync?: string
  status: 'liee' | 'a_renouveler'
}

export interface Notif { id: string; title: string; body: string; link?: string }

export interface GoogleDeps {
  userFromJwt(jwt: string): Promise<{ id: string; role: 'coach' | 'client' } | null>
  getIntegration(userId: string): Promise<GoogleIntegration | null>
  userByHealthId(healthUserId: string): Promise<string | null>
  saveIntegration(i: GoogleIntegration): Promise<void>
  deleteIntegration(userId: string): Promise<void>
  listIntegrations(): Promise<GoogleIntegration[]>
  isAllowed(userId: string): Promise<boolean>
  setAllowed(userId: string, allowed: boolean): Promise<void>
  insertRunsIfMissing(runs: ImportedRun[]): Promise<void>
  existingRunIds(clientId: string, ids: string[]): Promise<Set<string>>
  upsertHealth(days: HealthDay[]): Promise<void>
  /** Statut affiché dans l'app (enregistrement `gh:<client>`, écrit par le serveur seul). */
  writeLink(link: GarminLink): Promise<void>
  coachIds(): Promise<string[]>
  firstName(userId: string): Promise<string>
  notify(userId: string, n: Notif): Promise<void>
  /** Secret AES (base64, 32 octets) : chiffre les jetons et signe le `state` OAuth. */
  secret: string
  oauth: OAuthConfig
  /** Adresse de l'app (ex. https://maxlad47.github.io/MIND/), pour revenir dans MIND après l'écran Google. */
  appUrl: string
  fetch: Fetch
  now(): number
}

const DAY = 86400000
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const addDays = (iso: string, n: number) => isoDay(Date.parse(iso + 'T00:00:00Z') + n * DAY)
export const FIRST_SYNC_DAYS = 14
export const LOOKBACK_DAYS = 2
/** Ouverture de l'app ou notification Google : au plus une synchro par minute et par compte. */
export const MIN_GAP_MS = 60 * 1000
const ACCESS_MARGIN_MS = 5 * 60 * 1000

export interface Reply { status: number; body: Record<string, unknown> }
const reply = (status: number, error?: string, message?: string, extra: Record<string, unknown> = {}): Reply => ({ status, body: error ? { error, message, ...extra } : { ok: true, ...extra } })
const linkOf = (clientId: string, allowed: boolean, state: GarminLink['state'], i?: GoogleIntegration, message?: string): GarminLink => ({ id: clientId, clientId, allowed, state, lastSyncAt: i?.lastSync, message })

// ------------------------------------------------------------------ state OAuth signé (aucun stockage)

const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const unb64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=')), (c) => c.charCodeAt(0))
async function hmac(secret: string, msg: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('google-health.' + secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return b64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(msg))))
}
const STATE_TTL_MS = 15 * 60 * 1000
/** Chemin de retour accepté : une route de l'app (routeur à dièse, ex. `/app/profile`), jamais une autre adresse. */
const safePath = (p: unknown): string => (typeof p === 'string' && /^\/[A-Za-z0-9/_-]*$/.test(p) && !p.startsWith('//') ? p : '/')

export async function signState(userId: string, returnPath: string, secret: string, now: number): Promise<string> {
  const payload = b64url(new TextEncoder().encode(JSON.stringify({ u: userId, r: safePath(returnPath), e: now + STATE_TTL_MS, n: b64url(crypto.getRandomValues(new Uint8Array(9))) })))
  return `${payload}.${await hmac(secret, payload)}`
}
export async function verifyState(state: string, secret: string, now: number): Promise<{ userId: string; returnPath: string } | null> {
  const [payload, sig] = state.split('.')
  if (!payload || !sig || (await hmac(secret, payload)) !== sig) return null
  try {
    const o = JSON.parse(new TextDecoder().decode(unb64url(payload))) as { u?: string; r?: string; e?: number }
    if (!o.u || !o.e || o.e < now) return null
    return { userId: o.u, returnPath: safePath(o.r) }
  } catch { return null }
}
/** PKCE : le vérificateur se déduit du `state` (jamais stocké). */
const verifierOf = (state: string, secret: string) => hmac(secret, `pkce.${state}`)
async function challengeOf(verifier: string): Promise<string> {
  return b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))
}

// ------------------------------------------------------------------ liaison

export type LinkRequest =
  | { action: 'connect'; returnPath?: string }
  | { action: 'unlink' }
  | { action: 'allow'; clientId: string; allowed: boolean }

export async function handleLink(deps: GoogleDeps, jwt: string | undefined, req: LinkRequest): Promise<Reply> {
  const user = jwt ? await deps.userFromJwt(jwt) : null
  if (!user) return reply(401, 'unauthorized', 'Connecte-toi pour continuer.')

  if (req.action === 'allow') {
    if (user.role !== 'coach') return reply(403, 'forbidden', 'Seul le coach peut autoriser la liaison.')
    if (typeof req.clientId !== 'string' || !req.clientId) return reply(400, 'invalid', 'Client inconnu.')
    await deps.setAllowed(req.clientId, !!req.allowed)
    const i = await deps.getIntegration(req.clientId)
    await deps.writeLink(linkOf(req.clientId, !!req.allowed, i ? i.status : 'non_liee', i ?? undefined))
    return reply(200)
  }

  // pas d'autorisation du coach : tout compte connecté peut lier sa montre
  const allowed = true

  if (req.action === 'unlink') {
    const i = await deps.getIntegration(user.id)
    if (i) { try { await revokeToken(deps.fetch, await decryptSecret(i.refreshEnc, deps.secret)) } catch { /* au mieux */ } }
    await deps.deleteIntegration(user.id) // les jetons disparaissent du serveur
    await deps.writeLink(linkOf(user.id, allowed, 'non_liee'))
    return reply(200)
  }

  if (req.action !== 'connect') return reply(400, 'invalid', 'Action inconnue.')
  const state = await signState(user.id, req.returnPath ?? '/', deps.secret, deps.now())
  return reply(200, undefined, undefined, { redirectUrl: authorizeUrl(deps.oauth, state, await challengeOf(await verifierOf(state, deps.secret))) })
}

/** Retour de l'écran Google : échange le code, enregistre les jetons chiffrés, puis première synchro. Renvoie l'adresse où revenir dans l'app. */
export async function handleCallback(deps: GoogleDeps, params: Record<string, string>): Promise<{ redirect: string; result: 'ok' | 'refus' | 'erreur' | 'compte' | 'portees' }> {
  const st = params.state ? await verifyState(params.state, deps.secret, deps.now()) : null
  // l'app utilise un routeur à dièse : `https://…/MIND/?google=ok#/app/profile`
  const back = (result: 'ok' | 'refus' | 'erreur' | 'compte' | 'portees', path = st?.returnPath ?? '/') => ({ redirect: `${deps.appUrl.split(/[?#]/)[0]}?google=${result}#${path}`, result })
  if (!st) return back('erreur', '/')
  if (params.error) return back('refus') // l'utilisateur a annulé sur l'écran Google
  if (!params.code) return back('erreur')

  let tokens
  try { tokens = await exchangeCode(deps.oauth, deps.fetch, params.code, await verifierOf(params.state, deps.secret), deps.now()) } catch { return back('erreur') }
  if (!tokens.refreshToken) return back('erreur')
  // l'utilisateur peut décocher des cases : sans pas/activités ni sommeil, la liaison n'a pas de sens
  if (!tokens.scopes.includes(SCOPES.activity) || !tokens.scopes.includes(SCOPES.sleep)) {
    await revokeToken(deps.fetch, tokens.refreshToken)
    return back('portees')
  }
  let healthUserId: string | undefined
  try { healthUserId = await getIdentity(tokens.accessToken, deps.fetch) } catch (e) {
    if (e instanceof GoogleError && e.reason === 'ACCOUNT_NOT_LINKED') { await revokeToken(deps.fetch, tokens.refreshToken); return back('compte') }
  }
  const integration: GoogleIntegration = {
    userId: st.userId, healthUserId, scopes: tokens.scopes, status: 'liee',
    refreshEnc: await encryptSecret(tokens.refreshToken, deps.secret),
    accessEnc: await encryptSecret(tokens.accessToken, deps.secret), accessExp: tokens.expiresAt,
  }
  await deps.saveIntegration(integration)
  await deps.writeLink(linkOf(st.userId, true, 'liee', integration))
  try { await syncUser(deps, integration) } catch { /* la synchro planifiée prendra le relais */ }
  return back('ok')
}

// ------------------------------------------------------------------ synchronisation

export interface SyncResult { state: 'liee' | 'a_renouveler' | 'reessai'; imported: number; health: number }

async function renew(deps: GoogleDeps, i: GoogleIntegration): Promise<SyncResult> {
  const next: GoogleIntegration = { ...i, status: 'a_renouveler', accessEnc: undefined, accessExp: undefined }
  await deps.saveIntegration(next)
  const allowed = true
  await deps.writeLink(linkOf(i.userId, allowed, 'a_renouveler', next, 'Google a retiré l\'accès de MIND.'))
  const name = await deps.firstName(i.userId)
  const tag = new Date(deps.now()).toISOString().slice(0, 10)
  await deps.notify(i.userId, { id: `n-google-renew-${i.userId}-${tag}`, title: 'Reconnecte Google Health', body: 'Google a retiré l\'accès de MIND : la synchro est arrêtée. Reconnecte ton compte dans Profil → Montre (un clic).', link: '/app/profile' })
  for (const c of await deps.coachIds()) if (c !== i.userId) await deps.notify(c, { id: `n-google-renew-${i.userId}-${tag}-${c}`, title: 'Google Health à reconnecter', body: `${name} doit reconnecter Google Health : la synchro est arrêtée.`, link: `/coach/client/${i.userId}` })
  return { state: 'a_renouveler', imported: 0, health: 0 }
}

/** Un tour de synchro pour un compte. Appels séquentiels ; `429` ou erreur serveur : on s'arrête, nouvel essai au tour suivant. */
export async function syncUser(deps: GoogleDeps, integration: GoogleIntegration): Promise<SyncResult> {
  let i = integration
  if (i.status === 'a_renouveler') return { state: 'a_renouveler', imported: 0, health: 0 }
  const now = deps.now()
  const later: SyncResult = { state: 'reessai', imported: 0, health: 0 }

  const freshToken = async (): Promise<string | 'renew' | 'later'> => {
    try {
      const t = await refreshTokens(deps.oauth, deps.fetch, await decryptSecret(i.refreshEnc, deps.secret), deps.now())
      i = { ...i, accessEnc: await encryptSecret(t.accessToken, deps.secret), accessExp: t.expiresAt, ...(t.refreshToken ? { refreshEnc: await encryptSecret(t.refreshToken, deps.secret) } : {}) }
      await deps.saveIntegration(i)
      return t.accessToken
    } catch (e) {
      // 400 invalid_grant / 401 : accès retiré par l'utilisateur, ou jeton expiré (app Google restée en mode « Testing »)
      if (e instanceof GoogleError && (e.status === 400 || e.status === 401)) return 'renew'
      return 'later'
    }
  }
  let token: string
  if (i.accessEnc && (i.accessExp ?? 0) > now + ACCESS_MARGIN_MS) token = await decryptSecret(i.accessEnc, deps.secret)
  else {
    const t = await freshToken()
    if (t === 'renew') return renew(deps, i)
    if (t === 'later') return later
    token = t
  }

  let refreshed = false
  const guard = async <T>(fn: (tk: string) => Promise<T>): Promise<{ ok: true; v: T } | { ok: false; res: SyncResult; forbidden?: boolean }> => {
    try { return { ok: true, v: await fn(token) } } catch (e) {
      if (isUnauthorized(e) && !refreshed) {
        refreshed = true
        const t = await freshToken()
        if (t === 'renew') return { ok: false, res: await renew(deps, i) }
        if (t === 'later') return { ok: false, res: later }
        token = t
        return guard(fn)
      }
      if (isUnauthorized(e)) return { ok: false, res: await renew(deps, i) }
      if (isRetryLater(e)) return { ok: false, res: later }
      if (isForbidden(e)) return { ok: false, res: later, forbidden: true }
      throw e
    }
  }

  // même fenêtre que Garmin : depuis la veille de la dernière synchro (au moins 2 jours), jusqu'à demain (heure locale ≠ UTC)
  const today = isoDay(now)
  const minStart = addDays(today, -LOOKBACK_DAYS)
  const fromLast = i.lastSync ? addDays(i.lastSync.slice(0, 10), -1) : addDays(today, -FIRST_SYNC_DAYS)
  // plafond : 30 jours en arrière (Google limite les cumuls de pas à 90 jours par appel)
  const maxBack = addDays(today, -30)
  const start = fromLast < minStart ? fromLast : minStart
  const range = { startDate: start < maxBack ? maxBack : start, endDate: addDays(today, 2) }
  let imported = 0, health = 0
  const notes: string[] = []

  // sorties : seules les courses sont importées (comme Garmin) ; la FC vient de la série `heart-rate`
  const list = await guard((tk) => listExercises(tk, deps.fetch, range))
  if (!list.ok) { if (list.res.state === 'a_renouveler' || !list.forbidden) return list.res; notes.push('Activités non partagées avec MIND.') }
  else {
    const runs = list.v.filter((x) => isRunType(x.activityType))
    const known = await deps.existingRunIds(i.userId, runs.map((x) => runIdOf(x.data.externalId)))
    for (const x of runs) {
      if (known.has(runIdOf(x.data.externalId))) continue
      if (x.data.km <= 0 || x.data.seconds <= 0) continue // sortie encore en cours d'envoi depuis la montre : au tour suivant
      let d = x.data
      if (x.startUtc && x.endUtc && i.scopes.includes(SCOPES.metrics)) {
        const hr = await guard((tk) => fetchHeartRate(tk, deps.fetch, x.startUtc!, x.endUtc!))
        if (!hr.ok && hr.res.state === 'a_renouveler') return hr.res
        if (hr.ok) d = withHeartRate(d, hr.v)
      }
      await deps.insertRunsIfMissing([{ ...d, id: runIdOf(d.externalId), clientId: i.userId, source: 'google', externalId: d.externalId, status: 'a_rattacher' }])
      imported++
    }
  }

  // santé du jour : un échec ici ne bloque pas les courses
  try {
    const h = await guard((tk) => fetchHealth(tk, deps.fetch, i.userId, range))
    if (!h.ok) { if (h.res.state === 'a_renouveler') return h.res; notes.push('Pas et sommeil momentanément indisponibles.') } else { await deps.upsertHealth(h.v); health = h.v.length }
  } catch { notes.push('Pas et sommeil momentanément indisponibles.') }

  i = { ...i, lastSync: new Date(now).toISOString(), status: 'liee' }
  await deps.saveIntegration(i)
  await deps.writeLink(linkOf(i.userId, true, 'liee', i, notes.join(' ') || undefined))
  return { state: 'liee', imported, health }
}

/** Tâche planifiée (toutes les 30 minutes) : filet de sécurité si une notification Google s'est perdue. */
export async function syncAll(deps: GoogleDeps): Promise<{ users: number; imported: number; failed: number }> {
  const all = (await deps.listIntegrations()).filter((x) => x.status === 'liee')
  let imported = 0, failed = 0
  for (const i of all) {
    try { imported += (await syncUser(deps, i)).imported } catch { failed++ }
  }
  return { users: all.length, imported, failed }
}

/** Synchro demandée par l'app : bouton « Synchroniser » (toujours) ou ouverture (au plus une fois par minute). */
export async function handleSync(deps: GoogleDeps, jwt: string | undefined, reason: 'open' | 'manual' = 'manual'): Promise<Reply> {
  const user = jwt ? await deps.userFromJwt(jwt) : null
  if (!user) return reply(401, 'unauthorized', 'Connecte-toi pour continuer.')
  const i = await deps.getIntegration(user.id)
  if (!i) return reply(404, 'not_linked', 'Aucun compte Google Health lié.')
  if (reason === 'open' && i.lastSync && deps.now() - Date.parse(i.lastSync) < MIN_GAP_MS) return reply(200, undefined, undefined, { skipped: true })
  return reply(200, undefined, undefined, { ...(await syncUser(deps, i)) })
}

// ------------------------------------------------------------------ notifications Google (webhook)

/** Comparaison à temps constant du secret envoyé par Google dans `Authorization`. */
function sameSecret(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false
  let diff = 0
  for (let k = 0; k < a.length; k++) diff |= a.charCodeAt(k) ^ b.charCodeAt(k)
  return diff === 0
}

/**
 * Réception d'une notification Google. Le contrôle d'origine est le secret configuré sur l'abonné (`endpointAuthorization`).
 * Vérification de l'adresse : Google envoie `{type:'verification'}` avec le secret (→ 200) puis sans (→ 401).
 * La synchro se fait APRÈS la réponse (Google veut une réponse rapide), en Europe.
 */
export interface WebhookTarget { userId: string; /** Sortie ou nuit : synchro immédiate, même juste après une autre. */ urgent: boolean }

/**
 * Premier temps, sans rien lire en base : contrôle du secret et accusé de réception. Google peut appeler MIND depuis les États-Unis ;
 * la fonction qui reçoit l'appel tourne alors là-bas. Elle ne fait donc que ce contrôle et passe la liste brute (identifiants Google,
 * types de données, aucune donnée de santé) à `google-health-sync` forcée en Europe, qui fait tout le reste (voir `targetsFromNotifications`).
 */
export function webhookAck(webhookSecret: string, req: { authorization?: string; body: unknown }): { status: number; notifications: unknown[] | null } {
  if (!sameSecret(req.authorization ?? '', webhookSecret)) return { status: 401, notifications: null }
  if (!Array.isArray(req.body)) return { status: 200, notifications: null } // vérification de l'adresse (ou corps inattendu) : accusé de réception
  return { status: 204, notifications: req.body }
}

/** Second temps, en Europe : comptes MIND à synchroniser d'après les notifications reçues. */
export async function targetsFromNotifications(deps: Pick<GoogleDeps, 'userByHealthId'>, items: unknown[]): Promise<WebhookTarget[]> {
  const byId = new Map<string, boolean>()
  for (const item of items as { data?: { healthUserId?: unknown; dataType?: unknown } }[]) {
    const id = item?.data?.healthUserId
    const type = String(item?.data?.dataType ?? '')
    if (typeof id !== 'string' || !id || !['steps', 'sleep', 'exercise'].includes(type)) continue
    byId.set(id, (byId.get(id) ?? false) || type !== 'steps')
  }
  const targets: WebhookTarget[] = []
  for (const [id, urgent] of byId) { const u = await deps.userByHealthId(id); if (u) targets.push({ userId: u, urgent }) }
  return targets
}

/** Les deux temps d'un coup (tests). */
export async function handleWebhook(deps: Pick<GoogleDeps, 'userByHealthId'>, webhookSecret: string, req: { authorization?: string; body: unknown }): Promise<{ status: number; targets: WebhookTarget[] }> {
  const ack = webhookAck(webhookSecret, req)
  return { status: ack.status, targets: ack.notifications ? await targetsFromNotifications(deps, ack.notifications) : [] }
}

/** Synchro déclenchée par une notification. Pas seuls : au plus une par minute (ils arrivent par rafales). Sortie ou nuit : tout de suite. */
export async function syncFromWebhook(deps: GoogleDeps, t: WebhookTarget): Promise<SyncResult | null> {
  const i = await deps.getIntegration(t.userId)
  if (!i || i.status !== 'liee') return null
  if (!t.urgent && i.lastSync && deps.now() - Date.parse(i.lastSync) < MIN_GAP_MS) return null
  return syncUser(deps, i)
}
