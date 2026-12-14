// Liaison montre côté app (Garmin par l'accès officiel, Google Health par compte Google) : appels aux Edge Functions et tâches de fond.
// Aucun jeton n'est gardé ici : ils restent chiffrés sur le serveur. Garmin envoie lui-même les données (garmin-push) ; Google est synchronisé.
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { todayISO } from '@/engine/utils'
import { useHydrations } from './remote'
import { allSessions } from '@/engine/adapt'
import { wantedWorkouts } from '@/engine/garminworkout'
import { resolveMaxHr } from '@/engine/runs'
import { attachPendingRuns, googleLinkOf, linkOf, maxHrSettingOf, programOf, questionnaireOf, runsOf, useDB, type DB } from './store'
import { REMOTE, supabase } from './supabase'

/** Accès officiel Garmin Starter (OAuth, Garmin envoie les données) : actif quand VITE_GARMIN_ENABLED=true. */
export const GARMIN_STARTER = import.meta.env.VITE_GARMIN_ENABLED === 'true'
/** Google Health (Fitbit, Pixel Watch) : liaison en un clic, active quand VITE_GOOGLE_HEALTH=true. */
export const GOOGLE_HEALTH = import.meta.env.VITE_GOOGLE_HEALTH === 'true'

const base = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anon = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export interface CallResult { ok: boolean; status: number; message?: string; data: Record<string, unknown> }

/**
 * Région où tournent les fonctions serveur : toujours l'Irlande (eu-west-1), où est la base.
 */
export const EU_REGION = 'eu-west-1'
export const regionOf = (_fn: string) => `?forceFunctionRegion=${EU_REGION}`

/** Appel d'une Edge Function avec la session de l'utilisateur. */
export async function callFunction(fn: string, body: object): Promise<CallResult> {
  if (!supabase || !base) return { ok: false, status: 0, message: 'Cette fonction demande l\'app en ligne.', data: {} }
  try {
    const { data } = await supabase.auth.getSession()
    const token = data.session?.access_token
    if (!token) return { ok: false, status: 401, message: 'Connecte-toi pour continuer.', data: {} }
    const res = await fetch(`${base}/functions/v1/${fn}${regionOf(fn)}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, ...(anon ? { apikey: anon } : {}) }, body: JSON.stringify(body) })
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>
    return { ok: res.ok, status: res.status, message: typeof json.message === 'string' ? json.message : res.ok ? undefined : 'Une erreur est survenue. Réessaie.', data: json }
  } catch {
    return { ok: false, status: 0, message: 'Pas de connexion : réessaie dans un instant.', data: {} }
  }
}

/** Adresse d'autorisation renvoyée par le serveur : seulement une page https (jamais `javascript:` ou autre schéma). */
const isHttps = (u: unknown): u is string => typeof u === 'string' && /^https:\/\//i.test(u)

// ------------------------------------------------------------------ Google Health
/** Ouvre l'écran de consentement Google ; Google renvoie ensuite sur la même page avec `?google=ok|refus|erreur|compte|portees`. */
export async function connectGoogleHealth(): Promise<CallResult> {
  const r = await callFunction('google-health-link', { action: 'connect', returnPath: window.location.hash.replace(/^#/, '').split('?')[0] || '/' })
  if (r.ok && isHttps(r.data.redirectUrl)) window.location.href = r.data.redirectUrl
  return r
}
export const unlinkGoogleHealth = () => callFunction('google-health-link', { action: 'unlink' })
/** Coach : autorise (ou non) la liaison Google Health pour un client. */
export const setGoogleHealthAllowed = (clientId: string, allowed: boolean) => callFunction('google-health-link', { action: 'allow', clientId, allowed })
export const syncGoogleHealth = (reason: 'open' | 'manual' = 'manual') => callFunction('google-health-sync', { reason })

/** Message affiché au retour de l'écran Google. */
export const GOOGLE_RETURN: Record<string, string> = {
  ok: 'Google Health lié. Tes pas, ton sommeil et tes sorties arrivent tout seuls.',
  refus: 'Liaison annulée sur l\'écran Google.',
  portees: 'Coche au moins « activité » et « sommeil » sur l\'écran Google, puis réessaie.',
  compte: 'Ce compte Google n\'a pas de profil Google Health : ouvre l\'app Google Health (ou Fitbit) une fois, puis réessaie.',
  erreur: 'La liaison Google Health a échoué. Réessaie dans un instant.',
}

const OPEN_KEY = 'mind.garmin.openSync'
const OPEN_GAP_MS = 60 * 1000
/** À l'ouverture de l'app (ou au retour dedans) : au plus une synchro par minute (le serveur applique la même limite). */
export async function syncOnOpen(now = Date.now()): Promise<void> {
  try {
    const last = Number(localStorage.getItem(OPEN_KEY) ?? 0)
    if (now - last < OPEN_GAP_MS) return
    localStorage.setItem(OPEN_KEY, String(now))
  } catch { /* stockage indisponible : le serveur limite quand même */ }
  await syncGoogleHealth('open') // Garmin n'a rien à synchroniser : il envoie lui-même
}

/** « il y a 12 min » */
export function fmtAgo(iso: string | undefined, now = Date.now()): string {
  if (!iso) return 'jamais'
  const min = Math.max(0, Math.round((now - Date.parse(iso)) / 60000))
  if (min < 1) return 'à l\'instant'
  if (min < 60) return `il y a ${min} min`
  const h = Math.round(min / 60)
  return h < 48 ? `il y a ${h} h` : `il y a ${Math.round(h / 24)} j`
}

/** Garmin a refusé ou n'a pas répondu : pas d'essai automatique avant `retryAt` (la tâche du serveur et le bouton « Synchroniser » continuent). */
export const garminPaused = (db: DB, userId: string, now = Date.now()): boolean => (linkOf(db, userId)?.retryAt ?? 0) > now

/** Relance automatique après une sortie : une synchro par minute, pendant 20 minutes après l'ouverture ou le retour dans l'app. */
export const CHASE_EVERY_MS = 60 * 1000
export const CHASE_FOR_MS = 20 * 60 * 1000

/**
 * Faut-il relancer la synchro toute seule ? Oui si une sortie a été vue chez Garmin sans son fichier, ou si une séance de course
 * est prévue aujourd'hui et pas encore remplie (la sortie est sans doute en route depuis la montre).
 */
export function shouldChase(db: DB, userId: string, today = todayISO(), now = Date.now()): boolean {
  if (garminPaused(db, userId, now)) return false // Garmin nous freine : insister prolongerait le blocage
  if ((linkOf(db, userId)?.waiting ?? 0) > 0) return true
  const p = programOf(db, userId)
  return !!p && allSessions(p).some((s) => s.date === today && s.sport === 'course' && s.status === 'prevue')
}

/**
 * Tâches de fond d'un compte : rattache les activités arrivées (montre, fichier) à la séance prévue, lance une synchro à l'ouverture
 * et au retour dans l'app si la montre est liée, puis relance chaque minute tant qu'une sortie est attendue.
 * Le rattachement est le même sur tous les appareils : aucun doublon possible.
 */
export function useGarminAuto(userId: string): void {
  const db = useDB()
  const pending = db.importedRuns.filter((r) => r.status === 'a_rattacher' && (!REMOTE || r.clientId === userId)).length
  const hasProgram = db.programs.some((p) => p.clientId === userId && p.status === 'actif')
  const hydrations = useHydrations()
  // après chaque chargement serveur : rattache les nouvelles sorties et répare celles dont la séance a perdu les données
  useEffect(() => { if (hydrations > 0 && hasProgram) attachPendingRuns() }, [pending, hasProgram, hydrations])
  // Garmin envoie lui-même ses données : seule la liaison Google se synchronise depuis l'app
  const google = REMOTE && GOOGLE_HEALTH && googleLinkOf(db, userId)?.state === 'liee'
  const chase = shouldChase(db, userId)
  const active = google
  // retour de l'écran Google ou Garmin : message, puis l'adresse redevient propre
  useEffect(() => {
    const q = new URLSearchParams(window.location.search)
    const g = q.get('google'), m = q.get('garmin')
    if (!g && !m) return
    q.delete('google'); q.delete('garmin')
    window.history.replaceState(null, '', window.location.pathname + (q.toString() ? `?${q}` : '') + window.location.hash)
    const msg = g ? GOOGLE_RETURN[g] ?? GOOGLE_RETURN.erreur : GARMIN_RETURN[m!] ?? GARMIN_RETURN.erreur
    void import('@/ui/kit').then(({ toast }) => toast(msg))
  }, [])
  // ouverture, puis chaque retour dans l'app (iPhone : l'app est suspendue en arrière-plan, rien ne tourne pendant ce temps)
  useEffect(() => {
    if (!active) return
    void syncOnOpen(Date.now())
    const vis = () => { if (document.visibilityState === 'visible') { visibleSince = Date.now(); void syncOnOpen(Date.now()) } }
    document.addEventListener('visibilitychange', vis)
    return () => document.removeEventListener('visibilitychange', vis)
  }, [userId, google])
  // sortie attendue : on relance chaque minute pendant 20 minutes, tant que l'app est à l'écran ; s'arrête dès que la sortie est rattachée
  useEffect(() => {
    if (!active || !chase) return
    const id = setInterval(() => {
      if (document.visibilityState === 'visible' && Date.now() - visibleSince < CHASE_FOR_MS) void syncOnOpen(Date.now())
    }, CHASE_EVERY_MS)
    return () => clearInterval(id)
  }, [userId, google, chase])
}
/** Moment où l'app est revenue à l'écran (ou a été ouverte). */
let visibleSince = Date.now()

/** Accès officiel Starter : ouvre l'écran d'autorisation Garmin ; Garmin renvoie ensuite sur la même page avec `?garmin=ok|refus|erreur|portees|deja`. */
export async function startGarminOAuth(): Promise<CallResult> {
  const r = await callFunction('garmin-connect', { action: 'connect', returnPath: window.location.hash.replace(/^#/, '').split('?')[0] || '/' })
  if (r.ok && isHttps(r.data.redirectUrl)) window.location.href = r.data.redirectUrl
  return r
}
/** Délie l'accès officiel : Garmin est prévenu, jetons et données Garmin effacés. Le coach peut le faire pour un client (avant suppression). */
export const unlinkGarminStarter = (clientId?: string) => callFunction('garmin-connect', clientId ? { action: 'unlink', clientId } : { action: 'unlink' })
/** Liaison par l'accès officiel (Garmin envoie les données). Un ancien état de liaison sans `via` est ignoré. */
export const isStarterLink = (l: { via?: string } | undefined): boolean => l?.via === 'starter'

/** Message affiché au retour de l'écran Garmin. */
export const GARMIN_RETURN: Record<string, string> = {
  ok: 'Garmin liée. Tes séances de course partent sur ta montre ; tes sorties, pas et nuits arrivent tout seuls.',
  sans_seances: 'Garmin liée, sans l\'import de séances : MIND ne peut pas envoyer tes séances sur ta montre. Pour l\'autoriser : Profil → Montre.',
  refus: 'Liaison annulée sur l\'écran Garmin.',
  portees: 'Coche au moins le partage des activités sur l\'écran Garmin, puis réessaie.',
  deja: 'Ce compte Garmin est déjà lié à un autre compte MIND.',
  erreur: 'La liaison Garmin a échoué. Réessaie dans un instant.',
}

// ------------------------------------------------------------------ séances du plan sur la montre (Training API)

/** État du dernier envoi, affiché dans Profil → Montre. */
export interface WorkoutSyncState { busy?: boolean; ok?: boolean; at?: string; message?: string }
const WS_KEY = 'mind.garmin.workouts'
/** Après un échec, pas de nouvel envoi automatique avant ce délai (le bouton « Envoyer maintenant » passe outre). */
export const WORKOUT_RETRY_MS = 10 * 60 * 1000
/** Attente après un changement du plan : plusieurs modifications d'affilée ne font qu'un envoi. */
export const WORKOUT_DEBOUNCE_MS = 2500

interface StoredSync { sig?: string; day?: string; failedAt?: number; ok?: boolean; at?: string; message?: string }
const readSync = (): StoredSync => { try { return JSON.parse(localStorage.getItem(WS_KEY) ?? '{}') as StoredSync } catch { return {} } }
const writeSync = (v: StoredSync) => { try { localStorage.setItem(WS_KEY, JSON.stringify(v)) } catch { /* stockage indisponible */ } }
let wsState: WorkoutSyncState = (() => { const v = readSync(); return { ok: v.ok, at: v.at, message: v.message } })()
const wsListeners = new Set<() => void>()
const setWs = (v: WorkoutSyncState) => { wsState = v; wsListeners.forEach((f) => f()) }
export const useWorkoutSync = (): WorkoutSyncState => useSyncExternalStore((f) => { wsListeners.add(f); return () => wsListeners.delete(f) }, () => wsState)

/** Faut-il envoyer ? Oui si les séances voulues ont changé depuis le dernier envoi réussi, ou si le jour a changé (la fenêtre avance). */
export function workoutsDue(sig: string, today: string, now: number, stored: StoredSync = readSync()): boolean {
  if (stored.failedAt && now - stored.failedAt < WORKOUT_RETRY_MS) return false
  return stored.sig !== sig || stored.day !== today
}

let inFlight: Promise<CallResult> | null = null
/** Envoie les séances des 7 prochains jours ; le serveur ne touche chez Garmin que ce qui a changé. Un seul envoi à la fois. */
export async function sendWorkouts(items: ReturnType<typeof wantedWorkouts>, today: string, sig: string): Promise<CallResult> {
  if (inFlight) return inFlight
  setWs({ ...wsState, busy: true })
  inFlight = callFunction('garmin-workouts', { action: 'sync', today, items })
  const r = await inFlight
  inFlight = null
  const message = r.ok ? (typeof r.data.message === 'string' ? r.data.message : undefined) : r.message
  const done = r.ok && !Number(r.data.failed)
  const at = r.ok ? new Date().toISOString() : wsState.at
  writeSync(done ? { sig, day: today, ok: true, at, message } : { ...readSync(), failedAt: Date.now(), ok: false, at, message })
  setWs({ busy: false, ok: done, at, message })
  return r
}

/** Séances voulues sur la montre pour un compte (fenêtre de 7 jours, FC max pour les sorties faciles) et leur signature. */
export function workoutsOf(db: DB, userId: string, today = todayISO()) {
  const p = programOf(db, userId)
  const maxHr = resolveMaxHr({ profile: maxHrSettingOf(db, userId), runs: runsOf(db, userId), birthDate: questionnaireOf(db, userId)?.birthDate, today }).value
  const items = p ? wantedWorkouts(allSessions(p), today, { maxHr }) : []
  return { items, today, sig: JSON.stringify(items) }
}

/** Montre Garmin liée par l'accès officiel (condition pour envoyer des séances). */
export const garminLinked = (db: DB, userId: string): boolean => {
  const l = linkOf(db, userId)
  return REMOTE && GARMIN_STARTER && isStarterLink(l) && l?.state === 'liee'
}

/** Verrou des essais : le serveur dit si l'envoi de séances est ouvert à ce compte (demandé une fois par ouverture de l'app). */
let allowedCache: boolean | undefined
let allowedAsk: Promise<boolean> | null = null
export function askWorkoutsAllowed(): Promise<boolean> {
  if (allowedCache !== undefined) return Promise.resolve(allowedCache)
  allowedAsk ??= callFunction('garmin-workouts', { action: 'status' }).then((r) => {
    allowedAsk = null
    if (r.ok) allowedCache = r.data.allowed === true
    return r.data.allowed === true
  })
  return allowedAsk
}
export function useWorkoutsAllowed(active: boolean): boolean {
  const [ok, setOk] = useState(allowedCache === true)
  useEffect(() => { if (active) void askWorkoutsAllowed().then(setOk) }, [active])
  return active && ok
}

/**
 * Envoi automatique : à l'ouverture de l'app, au retour dedans, et après chaque changement du plan (séance déplacée, allégée,
 * sautée…), au plus une fois par changement. Rien ne part si rien n'a changé et que le jour est le même.
 */
export function useWatchWorkouts(userId: string): void {
  const db = useDB()
  const hydrations = useHydrations()
  const allowed = useWorkoutsAllowed(garminLinked(db, userId))
  const enabled = allowed && linkOf(db, userId)?.workouts === true
  const { items, today, sig } = useMemo(() => workoutsOf(db, userId), [db, userId])
  useEffect(() => {
    if (!enabled || hydrations === 0) return // attendre les données du serveur : sinon on retirerait des séances encore inconnues
    const run = () => { if (workoutsDue(sig, today, Date.now())) void sendWorkouts(items, today, sig) }
    const t = setTimeout(run, WORKOUT_DEBOUNCE_MS)
    const vis = () => { if (document.visibilityState === 'visible') run() }
    document.addEventListener('visibilitychange', vis)
    return () => { clearTimeout(t); document.removeEventListener('visibilitychange', vis) }
  }, [enabled, hydrations, sig, today])
}
