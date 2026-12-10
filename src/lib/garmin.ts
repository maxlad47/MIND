// Liaison montre côté app (Garmin par clé personnelle, Google Health par compte Google) : appels aux Edge Functions et tâches de fond. La clé personnelle n'est JAMAIS gardée ici :
// elle part une seule fois en HTTPS vers `garmin-personal-link`, puis le champ est vidé. Rien dans localStorage.
import { useEffect } from 'react'
import { addDays, todayISO } from '@/engine/utils'
import { useHydrations } from './remote'
import { allSessions } from '@/engine/adapt'
import { attachPendingRuns, googleLinkOf, linkOf, programOf, useDB, type DB } from './store'
import { REMOTE, supabase } from './supabase'

/** Liaison par clé personnelle : active dans l'app en ligne quand VITE_GARMIN_PERSONAL=true. */
export const GARMIN_PERSONAL = import.meta.env.VITE_GARMIN_PERSONAL === 'true'
/** Accès officiel Garmin Starter (OAuth, Garmin envoie les données) : actif quand VITE_GARMIN_ENABLED=true. */
export const GARMIN_STARTER = import.meta.env.VITE_GARMIN_ENABLED === 'true'
/** Google Health (Fitbit, Pixel Watch) : liaison en un clic, active quand VITE_GOOGLE_HEALTH=true. */
export const GOOGLE_HEALTH = import.meta.env.VITE_GOOGLE_HEALTH === 'true'

const base = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anon = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const DURATIONS: { days: number; label: string }[] = [{ days: 30, label: '30 jours' }, { days: 90, label: '90 jours' }, { days: 180, label: '180 jours' }, { days: 365, label: '1 an' }]
/** Date d'expiration de la clé d'après la durée choisie chez Garmin. */
export const expiryFrom = (days: number, today = todayISO()): string => addDays(today, days)

export interface CallResult { ok: boolean; status: number; message?: string; data: Record<string, unknown> }

/**
 * Région où tournent les fonctions serveur. Par défaut : l'Irlande (eu-west-1), où est la base : rien ne passe par les États-Unis.
 * Seule exception, TEMPORAIRE : les fonctions de la clé personnelle Garmin (`garmin-personal-*`). Depuis le 4 décembre 2026, Garmin
 * répond « 500 » aux demandes de jeton venues des serveurs Supabase d'Europe (et de l'ouest américain), même avec une clé valide ;
 * depuis us-east-1 tout passe (testé région par région). À retirer avec les clés personnelles, quand l'accès officiel Starter les remplace.
 */
export const EU_REGION = 'eu-west-1'
export const GARMIN_REGION = 'us-east-1'
export const regionOf = (fn: string) => `?forceFunctionRegion=${fn.startsWith('garmin-personal-') ? GARMIN_REGION : EU_REGION}`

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

/** Envoie la clé UNE fois ; l'appelant vide son champ ensuite. */
export const linkGarmin = (apiKey: string, durationDays: number) => callFunction('garmin-personal-link', { action: 'link', apiKey, durationDays })
export const unlinkGarmin = () => callFunction('garmin-personal-link', { action: 'unlink' })
/** Coach : autorise (ou non) la liaison par clé personnelle pour un client. */
export const setGarminAllowed = (clientId: string, allowed: boolean) => callFunction('garmin-personal-link', { action: 'allow', clientId, allowed })
export const syncGarmin = (reason: 'open' | 'manual' = 'manual') => callFunction('garmin-personal-sync', { reason })

// ------------------------------------------------------------------ Google Health
/** Ouvre l'écran de consentement Google ; Google renvoie ensuite sur la même page avec `?google=ok|refus|erreur|compte|portees`. */
export async function connectGoogleHealth(): Promise<CallResult> {
  const r = await callFunction('google-health-link', { action: 'connect', returnPath: window.location.hash.replace(/^#/, '').split('?')[0] || '/' })
  if (r.ok && typeof r.data.redirectUrl === 'string') window.location.href = r.data.redirectUrl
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
export async function syncOnOpen(now = Date.now(), which: { garmin: boolean; google: boolean } = { garmin: true, google: false }): Promise<void> {
  try {
    const last = Number(localStorage.getItem(OPEN_KEY) ?? 0)
    if (now - last < OPEN_GAP_MS) return
    localStorage.setItem(OPEN_KEY, String(now))
  } catch { /* stockage indisponible : le serveur limite quand même */ }
  await Promise.all([which.garmin ? syncGarmin('open') : null, which.google ? syncGoogleHealth('open') : null])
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
  const garmin = REMOTE && GARMIN_PERSONAL && linkOf(db, userId)?.state === 'liee' && !isStarterLink(linkOf(db, userId)) && !garminPaused(db, userId) // Starter : Garmin envoie lui-même
  const google = REMOTE && GOOGLE_HEALTH && googleLinkOf(db, userId)?.state === 'liee'
  const chase = shouldChase(db, userId)
  const active = garmin || google
  const which = { garmin, google }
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
    void syncOnOpen(Date.now(), which)
    const vis = () => { if (document.visibilityState === 'visible') { visibleSince = Date.now(); void syncOnOpen(Date.now(), which) } }
    document.addEventListener('visibilitychange', vis)
    return () => document.removeEventListener('visibilitychange', vis)
  }, [userId, garmin, google])
  // sortie attendue : on relance chaque minute pendant 20 minutes, tant que l'app est à l'écran ; s'arrête dès que la sortie est rattachée
  useEffect(() => {
    if (!active || !chase) return
    const id = setInterval(() => {
      if (document.visibilityState === 'visible' && Date.now() - visibleSince < CHASE_FOR_MS) void syncOnOpen(Date.now(), which)
    }, CHASE_EVERY_MS)
    return () => clearInterval(id)
  }, [userId, garmin, google, chase])
}
/** Moment où l'app est revenue à l'écran (ou a été ouverte). */
let visibleSince = Date.now()

/** Accès officiel Starter : ouvre l'écran d'autorisation Garmin ; Garmin renvoie ensuite sur la même page avec `?garmin=ok|refus|erreur|portees|deja`. */
export async function startGarminOAuth(): Promise<CallResult> {
  const r = await callFunction('garmin-connect', { action: 'connect', returnPath: window.location.hash.replace(/^#/, '').split('?')[0] || '/' })
  if (r.ok && typeof r.data.redirectUrl === 'string') window.location.href = r.data.redirectUrl
  return r
}
/** Délie l'accès officiel : Garmin est prévenu, jetons et données Garmin effacés. Le coach peut le faire pour un client (avant suppression). */
export const unlinkGarminStarter = (clientId?: string) => callFunction('garmin-connect', clientId ? { action: 'unlink', clientId } : { action: 'unlink' })
/** Liaison par l'accès officiel (Garmin envoie les données) plutôt que par clé personnelle. */
export const isStarterLink = (l: { via?: string } | undefined): boolean => l?.via === 'starter'

/** Message affiché au retour de l'écran Garmin. */
export const GARMIN_RETURN: Record<string, string> = {
  ok: 'Garmin liée. Tes sorties, pas et nuits arrivent tout seuls après chaque synchro de ta montre.',
  refus: 'Liaison annulée sur l\'écran Garmin.',
  portees: 'Coche au moins le partage des activités sur l\'écran Garmin, puis réessaie.',
  deja: 'Ce compte Garmin est déjà lié à un autre compte MIND.',
  erreur: 'La liaison Garmin a échoué. Réessaie dans un instant.',
}
