// Liaison et synchronisation de la clé personnelle Garmin — RETIRÉE (plus aucune fonction en ligne ne l'utilise depuis le passage à Starter) ;
// gardé pour les types partagés (`Deps`) et l'effacement des données. Liaison actuelle : starter.ts. Toute la logique est ici, avec des dépendances injectées
// (base de données, réseau, horloge, secret) : l'Edge Function n'est qu'un mince branchement, et les tests tournent sans Garmin ni Supabase.
import { decryptSecret, encryptSecret } from './crypto.ts'
import { fetchActivity, fetchDailyKcal, fetchHealth, GarminError, isRetryLater, isUnauthorized, listActivities, requestToken, typeFromKey, type Fetch } from './personal.ts'
import { runIdOf } from './analysis.ts'
import { isRunType, type GarminLink, type HealthDay, type ImportedRun } from './types.ts'

/** Ligne de la table `integrations` (inaccessible à l'API publique) : clé et jeton sont chiffrés. */
export interface Integration {
  userId: string
  /** `garmin` = accès officiel Starter (voir starter.ts) : jamais synchronisé ici. */
  provider: 'garmin_personal' | 'garmin'
  keyEnc: string
  tokenEnc?: string
  /** Fin de validité du jeton (ms). */
  tokenExp?: number
  /** Date d'expiration de la clé, AAAA-MM-JJ. */
  expiresAt: string
  lastSync?: string
  status: 'liee' | 'a_renouveler'
  /** Rappels déjà envoyés : 'j10', 'j2'. */
  notified: string[]
}

export interface Notif { id: string; title: string; body: string; link?: string }

export interface Deps {
  /** Utilisateur du jeton de session Supabase, ou null. */
  userFromJwt(jwt: string): Promise<{ id: string; role: 'coach' | 'client' } | null>
  getIntegration(userId: string): Promise<Integration | null>
  saveIntegration(i: Integration): Promise<void>
  deleteIntegration(userId: string): Promise<void>
  /**
   * Efface les données reçues de Garmin : courses importées par la synchro (source « garmin ») et santé du jour (pas, sommeil, kcal).
   * La santé est gardée si Google Health est lié (elle vient aussi de Google). Les .fit importés à la main restent.
   */
  deleteGarminData(userId: string): Promise<void>
  listIntegrations(): Promise<Integration[]>
  isAllowed(userId: string): Promise<boolean>
  setAllowed(userId: string, allowed: boolean): Promise<void>
  /** Écrit les activités qui n'existent pas encore (jamais d'écrasement : le client a pu les rattacher). */
  insertRunsIfMissing(runs: ImportedRun[]): Promise<void>
  existingRunIds(clientId: string, ids: string[]): Promise<Set<string>>
  upsertHealth(days: HealthDay[]): Promise<void>
  writeLink(link: GarminLink): Promise<void>
  coachIds(): Promise<string[]>
  firstName(userId: string): Promise<string>
  /** Dépose une notification dans l'app ; sans doublon pour un même id. */
  notify(userId: string, n: Notif): Promise<void>
  secret: string
  fetch: Fetch
  now(): number
}

const DAY = 86400000
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const addDays = (iso: string, n: number) => isoDay(Date.parse(iso + 'T00:00:00Z') + n * DAY)
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY)
export const VALID_DURATIONS = [30, 90, 180, 365]
export const FIRST_SYNC_DAYS = 14
/** Ouverture de l'app / relance automatique après une sortie : au plus une synchro par minute. */
export const OPEN_SYNC_MIN_GAP_MS = 60 * 1000
/** Fenêtre minimale relue à chaque synchro : une sortie dont le fichier n'était pas prêt est retentée pendant ce temps. */
export const LOOKBACK_DAYS = 2
/** Jours de santé relus à chaque synchro (pas, sommeil, dépense) : l'historique du mode « selon ma dépense » (14 jours + aujourd'hui). */
export const HEALTH_DAYS = 15
const TOKEN_REUSE_MARGIN_MS = 60 * 60 * 1000

export interface Reply { status: number; body: Record<string, unknown> }
const reply = (status: number, error?: string, message?: string, extra: Record<string, unknown> = {}): Reply => ({ status, body: error ? { error, message, ...extra } : { ok: true, ...extra } })

const linkOf = (clientId: string, allowed: boolean, state: GarminLink['state'], i?: Integration, message?: string): GarminLink => ({
  id: clientId, clientId, allowed, state, expiresAt: i?.expiresAt, lastSyncAt: i?.lastSync, message,
})

// ------------------------------------------------------------------ liaison

export type LinkRequest =
  | { action: 'link'; apiKey: string; durationDays?: number }
  | { action: 'unlink' }
  | { action: 'allow'; clientId: string; allowed: boolean }

export async function handleLink(deps: Deps, jwt: string | undefined, req: LinkRequest): Promise<Reply> {
  const user = jwt ? await deps.userFromJwt(jwt) : null
  if (!user) return reply(401, 'unauthorized', 'Connecte-toi pour continuer.')

  if (req.action === 'allow') {
    if (user.role !== 'coach') return reply(403, 'forbidden', 'Seul le coach peut autoriser la liaison.')
    await deps.setAllowed(req.clientId, !!req.allowed)
    const i = await deps.getIntegration(req.clientId)
    await deps.writeLink(linkOf(req.clientId, !!req.allowed, i ? (i.status === 'liee' ? 'liee' : 'a_renouveler') : 'non_liee', i ?? undefined))
    return reply(200)
  }

  // pas d'autorisation du coach : tout compte connecté peut lier sa montre
  const allowed = true

  if (req.action === 'unlink') {
    await deps.deleteIntegration(user.id) // la clé disparaît du serveur
    await deps.deleteGarminData(user.id) // et les données reçues de Garmin avec elle
    await deps.writeLink(linkOf(user.id, allowed, 'non_liee'))
    return reply(200)
  }

  // Le copier-coller sur téléphone ajoute parfois des caractères invisibles (espace insécable, espace de largeur nulle) :
  // envoyés à Garmin, ils faisaient planter la requête (« Garmin ne répond pas »). On les retire, et on refuse tout caractère non ASCII.
  const apiKey = typeof req.apiKey === 'string' ? req.apiKey.replace(/[\s\u00A0\u200B-\u200D\u2060\uFEFF]/g, '') : ''
  if (apiKey.length < 8 || apiKey.length > 512 || !/^[!-~]+$/.test(apiKey)) return reply(400, 'invalid_key', 'Cette clé ne ressemble pas à une clé Garmin. Copie-la en entier, sans espace.')
  const days = VALID_DURATIONS.includes(Number(req.durationDays)) ? Number(req.durationDays) : 365

  let token
  try { token = await requestToken(apiKey, deps.fetch, deps.now()) } catch (e) {
    if (isUnauthorized(e) || (e instanceof GarminError && e.status >= 400 && e.status < 500 && e.status !== 429)) return reply(400, 'invalid_key', 'Garmin refuse cette clé. Vérifie qu\'elle est complète, qu\'elle n\'a pas expiré et que c\'est bien la dernière créée.')
    console.warn(`garmin link ${user.id} : ${e instanceof Error ? e.message : String(e)}`) // jamais la clé : seulement le code et la réponse de Garmin
    return reply(503, 'garmin_unavailable', 'Garmin ne répond pas pour le moment. Réessaie dans quelques minutes.')
  }

  const now = deps.now()
  const integration: Integration = {
    userId: user.id, provider: 'garmin_personal', keyEnc: await encryptSecret(apiKey, deps.secret),
    tokenEnc: await encryptSecret(token.token, deps.secret), tokenExp: token.expiresAt,
    expiresAt: addDays(isoDay(now), days), status: 'liee', notified: [],
  }
  await deps.saveIntegration(integration)
  await deps.writeLink(linkOf(user.id, allowed, 'liee', integration))
  const res = await syncUser(deps, integration) // première synchro tout de suite
  return reply(200, undefined, undefined, { expiresAt: integration.expiresAt, state: res.state, imported: res.imported })
}

// ------------------------------------------------------------------ synchronisation

/** `waiting` : sorties vues chez Garmin dont le fichier n'est pas encore prêt (retentées au tour suivant). */
export interface SyncResult { state: 'liee' | 'a_renouveler' | 'reessai' | 'ignoree'; imported: number; health: number; waiting?: number; message?: string; retryAt?: number }

/** Pause avant le prochain essai automatique : longue si Garmin nous freine (insister prolonge le blocage), courte sinon. */
export const RETRY_AFTER_429_MS = 60 * 60 * 1000
export const RETRY_AFTER_ERROR_MS = 15 * 60 * 1000
/** Clé refusée au moment de demander un jeton : 401, mais aussi 400 ou 403 (clé expirée, révoquée ou remplacée). */
const keyRefused = (e: unknown) => isUnauthorized(e) || (e instanceof GarminError && (e.status === 400 || e.status === 403))
const statusOf = (e: unknown) => (e instanceof GarminError ? e.status : -1)
export function explainGarmin(e: unknown): string {
  const s = statusOf(e)
  if (s === 429) return 'Garmin limite les demandes de MIND (code 429)'
  if (s === 0) return 'Garmin est injoignable'
  if (s >= 500) return `Garmin est en panne (code ${s})`
  return `Garmin a répondu une erreur${s > 0 ? ` (code ${s})` : ''}`
}

/** Garmin ne répond pas ou nous freine : on le dit (code compris), on note quand réessayer, et on ne touche pas à la dernière synchro réussie. */
async function later(deps: Deps, i: Integration, e: unknown): Promise<SyncResult> {
  const retryAt = deps.now() + (statusOf(e) === 429 ? RETRY_AFTER_429_MS : RETRY_AFTER_ERROR_MS)
  const message = `${explainGarmin(e)} : MIND réessaie tout seul.`
  console.warn(`garmin sync ${i.userId} : ${e instanceof Error ? e.message : String(e)}`)
  await deps.writeLink({ ...linkOf(i.userId, true, 'liee', i, message), retryAt })
  return { state: 'reessai', imported: 0, health: 0, message, retryAt }
}

async function renew(deps: Deps, i: Integration, why: string): Promise<SyncResult> {
  const next: Integration = { ...i, status: 'a_renouveler', tokenEnc: undefined, tokenExp: undefined }
  await deps.saveIntegration(next)
  const allowed = true
  await deps.writeLink(linkOf(i.userId, allowed, 'a_renouveler', next, why))
  const name = await deps.firstName(i.userId)
  await deps.notify(i.userId, { id: `n-garmin-renew-${i.userId}-${i.expiresAt}`, title: 'Ta clé Garmin est à renouveler', body: `${why} Crée-en une nouvelle dans Garmin Connect et colle-la dans MIND (Profil → Montre).`, link: '/app/profile' })
  for (const c of await deps.coachIds()) if (c !== i.userId) await deps.notify(c, { id: `n-garmin-renew-${i.userId}-${i.expiresAt}-${c}`, title: 'Clé Garmin à renouveler', body: `${name} doit renouveler sa clé Garmin : la synchro est arrêtée.`, link: `/coach/client/${i.userId}` })
  return { state: 'a_renouveler', imported: 0, health: 0 }
}

async function remind(deps: Deps, i: Integration, today: string): Promise<Integration> {
  const left = daysBetween(today, i.expiresAt)
  const due = left <= 2 ? 'j2' : left <= 10 ? 'j10' : undefined
  if (!due || i.notified.includes(due)) return i
  const date = i.expiresAt.split('-').reverse().join('/')
  const name = await deps.firstName(i.userId)
  await deps.notify(i.userId, { id: `n-garmin-${due}-${i.userId}-${i.expiresAt}`, title: 'Ta clé Garmin va expirer', body: `Ta clé Garmin expire le ${date} : crée-en une nouvelle et colle-la ici.`, link: '/app/profile' })
  for (const c of await deps.coachIds()) if (c !== i.userId) await deps.notify(c, { id: `n-garmin-${due}-${i.userId}-${i.expiresAt}-${c}`, title: 'Clé Garmin bientôt expirée', body: `La clé Garmin de ${name} expire le ${date}.`, link: `/coach/client/${i.userId}` })
  const next = { ...i, notified: [...new Set([...i.notified, due, ...(due === 'j2' ? ['j10'] : [])])] }
  await deps.saveIntegration(next)
  return next
}

/** Un tour de synchro pour un compte. Appels séquentiels ; `429` ou erreur serveur : on s'arrête et on réessaie au tour suivant (sans boucle). */
export async function syncUser(deps: Deps, integration: Integration): Promise<SyncResult> {
  let i = integration
  if (i.provider !== 'garmin_personal') return { state: 'ignoree', imported: 0, health: 0 }
  if (i.status === 'a_renouveler') return { state: 'a_renouveler', imported: 0, health: 0 }
  const now = deps.now()
  const today = isoDay(now)
  if (i.expiresAt < today) return renew(deps, i, 'Ta clé Garmin a expiré.')
  i = await remind(deps, i, today)

  const apiKey = await decryptSecret(i.keyEnc, deps.secret)
  let tokenErr: unknown
  const freshToken = async (): Promise<string | 'renew' | 'later'> => {
    try {
      const t = await requestToken(apiKey, deps.fetch, deps.now())
      i = { ...i, tokenEnc: await encryptSecret(t.token, deps.secret), tokenExp: t.expiresAt }
      await deps.saveIntegration(i)
      return t.token
    } catch (e) {
      // Avant, seul le 401 menait au renouvellement : une clé expirée refusée en 400/403 donnait « Garmin est lent » pour toujours.
      if (keyRefused(e)) { console.warn(`garmin token ${i.userId} : clé refusée (HTTP ${statusOf(e)})`); return 'renew' }
      tokenErr = e
      return 'later'
    }
  }
  let token: string
  if (i.tokenEnc && (i.tokenExp ?? 0) > now + TOKEN_REUSE_MARGIN_MS) token = await decryptSecret(i.tokenEnc, deps.secret)
  else {
    const t = await freshToken()
    if (t === 'renew') return renew(deps, i, 'Garmin a refusé ta clé (expirée ou remplacée).')
    if (t === 'later') return later(deps, i, tokenErr)
    token = t
  }

  /** Appel avec un seul nouvel essai de jeton sur 401 ; jamais d'autre nouvelle tentative. */
  let renewed = false
  const guard = async <T>(fn: (tk: string) => Promise<T>): Promise<{ ok: true; v: T } | { ok: false; res: SyncResult; limited?: boolean; err?: unknown }> => {
    try { return { ok: true, v: await fn(token) } } catch (e) {
      if (isUnauthorized(e) && !renewed) {
        renewed = true
        const t = await freshToken()
        if (t === 'renew') return { ok: false, res: await renew(deps, i, 'Garmin a refusé ta clé (expirée ou remplacée).') }
        if (t === 'later') return { ok: false, res: { state: 'reessai', imported: 0, health: 0 }, err: tokenErr }
        token = t
        return guard(fn)
      }
      if (isUnauthorized(e)) return { ok: false, res: await renew(deps, i, 'Garmin a refusé ta clé (expirée ou remplacée).') }
      if (isRetryLater(e)) return { ok: false, res: { state: 'reessai', imported: 0, health: 0 }, limited: e instanceof GarminError && e.status === 429, err: e }
      throw e
    }
  }

  // Début : la veille de la dernière synchro, et au moins LOOKBACK_DAYS en arrière (une sortie « pas prête » n'est jamais perdue).
  // Fin : demain, car `today` est en UTC alors que Garmin date en heure locale (une sortie à 0 h 30 à Paris serait sinon ratée).
  const minStart = addDays(today, -LOOKBACK_DAYS)
  const fromLast = i.lastSync ? addDays(i.lastSync.slice(0, 10), -1) : addDays(today, -FIRST_SYNC_DAYS)
  const range = { startDate: fromLast < minStart ? fromLast : minStart, endDate: addDays(today, 1) }
  let imported = 0, health = 0, waiting = 0
  const allowed = true

  // Santé (pas, sommeil, dépense, sports du jour) : toujours HEALTH_DAYS jours, pour que « selon ma dépense » ait son historique.
  // Même nombre d'appels (une page d'activités suffit d'habitude) ; seules les sorties de `range` sont téléchargées.
  const healthStart = addDays(today, -HEALTH_DAYS)
  const healthRange = { startDate: range.startDate < healthStart ? range.startDate : healthStart, endDate: range.endDate }
  let actFields: string[] = []
  const list = await guard((tk) => listActivities(tk, deps.fetch, healthRange, undefined, undefined, (f) => { actFields = f }))
  if (!list.ok) return list.res.state === 'reessai' ? later(deps, i, list.err) : list.res
  const inRange = (a: { startLocal?: string }) => !a.startLocal || a.startLocal.slice(0, 10) >= range.startDate
  const wanted = list.v.filter((a) => { const t = typeFromKey(a.typeKey); return inRange(a) && (t === undefined || isRunType(t)) }) // type connu et pas de la course : on ne télécharge rien
  const known = await deps.existingRunIds(i.userId, wanted.map((a) => runIdOf(`garmin:${a.id}`)))
  for (const ref of wanted) {
    if (known.has(runIdOf(`garmin:${ref.id}`))) continue // déjà reçue : on ne retélécharge pas
    // Juste après une sortie, Garmin liste l'activité avant que son fichier soit prêt (404, erreur serveur, ZIP vide ou incomplet).
    // Avant, cette erreur arrêtait toute la synchro ; désormais la sortie attend le tour suivant et le reste continue.
    let got
    try { got = await guard((tk) => fetchActivity(tk, deps.fetch, ref)) } catch { waiting++; continue }
    if (!got.ok) {
      if (got.res.state === 'a_renouveler') return got.res
      if (got.limited) return { ...got.res, imported, waiting: waiting + 1 } // Garmin nous freine : on s'arrête là pour ce tour
      waiting++
      continue
    }
    const d = got.v
    const run: ImportedRun = {
      ...d, id: runIdOf(d.externalId), clientId: i.userId, source: 'garmin', externalId: d.externalId,
      status: isRunType(d.activityType) ? 'a_rattacher' : 'ignoree', note: isRunType(d.activityType) ? undefined : 'Ce n\'est pas une course à pied.',
    }
    await deps.insertRunsIfMissing([run])
    imported++
  }

  // santé du jour : un échec ici (point d'accès non vérifié) ne bloque pas les courses
  // dépense du jour (résumé quotidien, point d'accès et champs NON VÉRIFIÉS) : un échec ici ne bloque rien, on garde un diagnostic sans valeur
  let kcal: Awaited<ReturnType<typeof fetchDailyKcal>> | undefined, kcalStatus = 'ok'
  try {
    const k = await guard((tk) => fetchDailyKcal(tk, deps.fetch, healthRange))
    if (k.ok) kcal = k.v
    else if (k.res.state === 'a_renouveler') return k.res
    else kcalStatus = 'réessai'
  } catch (e) { kcalStatus = e instanceof GarminError ? `HTTP ${e.status}` : 'illisible' }
  const withKcal = list.v.filter((a) => a.kcal !== undefined).length
  const kcalProbe = [
    `résumé du jour : ${kcal ? `${kcal.days.length} jour(s) avec kcal ; champs : ${kcal.fields.join(', ') || 'aucun'}` : kcalStatus}`,
    `activités : kcal sur ${withKcal}/${list.v.length} ; champs : ${actFields.join(', ') || 'aucun'}`,
  ].join(' | ')

  let message: string | undefined
  try {
    const h = await guard((tk) => fetchHealth(tk, deps.fetch, i.userId, healthRange, { kcal: kcal?.days, activities: list.v }))
    if (!h.ok) { if (h.res.state === 'a_renouveler') return h.res; message = 'Pas et sommeil momentanément indisponibles.' } else { await deps.upsertHealth(h.v); health = h.v.length }
  } catch { message = 'Pas et sommeil momentanément indisponibles.' }

  if (waiting) message = `${waiting > 1 ? `${waiting} sorties vues` : 'Sortie vue'} chez Garmin : détails en préparation, nouvel essai automatique.${message ? ' ' + message : ''}`
  i = { ...i, lastSync: new Date(now).toISOString(), status: 'liee' }
  await deps.saveIntegration(i)
  await deps.writeLink({ ...linkOf(i.userId, allowed, 'liee', i, message), ...(waiting ? { waiting } : {}), kcalProbe })
  return { state: 'liee', imported, health, ...(waiting ? { waiting } : {}) }
}

/** Tâche planifiée (toutes les 30 minutes) : tous les comptes liés, l'un après l'autre. Une erreur sur un compte ne bloque pas les autres. */
export async function syncAll(deps: Deps): Promise<{ users: number; imported: number; failed: number }> {
  const all = (await deps.listIntegrations()).filter((x) => x.status === 'liee')
  let imported = 0, failed = 0
  for (const i of all) {
    try { imported += (await syncUser(deps, i)).imported } catch { failed++ }
  }
  return { users: all.length, imported, failed }
}

/** Synchro demandée par le client : bouton « Synchroniser » (toujours), ouverture ou relance automatique (au plus une fois par minute). */
export async function handleSync(deps: Deps, jwt: string | undefined, reason: 'open' | 'manual' = 'manual'): Promise<Reply> {
  const user = jwt ? await deps.userFromJwt(jwt) : null
  if (!user) return reply(401, 'unauthorized', 'Connecte-toi pour continuer.')
  const i = await deps.getIntegration(user.id)
  if (!i) return reply(404, 'not_linked', 'Aucune montre liée.')
  if (i.provider !== 'garmin_personal') return reply(200, undefined, undefined, { skipped: true, state: 'liee' }) // Starter : Garmin envoie lui-même
  if (reason === 'open' && i.lastSync && deps.now() - Date.parse(i.lastSync) < OPEN_SYNC_MIN_GAP_MS) return reply(200, undefined, undefined, { skipped: true })
  const res = await syncUser(deps, i)
  return reply(200, undefined, undefined, { ...res })
}
