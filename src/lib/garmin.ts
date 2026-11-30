// Liaison Garmin côté app : appels aux Edge Functions et tâches de fond. La clé personnelle n'est JAMAIS gardée ici :
// elle part une seule fois en HTTPS vers `garmin-personal-link`, puis le champ est vidé. Rien dans localStorage.
import { useEffect } from 'react'
import { addDays, todayISO } from '@/engine/utils'
import { useHydrations } from './remote'
import { allSessions } from '@/engine/adapt'
import { attachPendingRuns, linkOf, programOf, useDB, type DB } from './store'
import { REMOTE, supabase } from './supabase'

/** Liaison par clé personnelle : active dans l'app en ligne quand VITE_GARMIN_PERSONAL=true. */
export const GARMIN_PERSONAL = import.meta.env.VITE_GARMIN_PERSONAL === 'true'
/** Accès officiel Starter (OAuth) : préparé, masqué tant que VITE_GARMIN_ENABLED n'est pas « true ». */
export const GARMIN_STARTER = import.meta.env.VITE_GARMIN_ENABLED === 'true'

const base = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anon = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const DURATIONS: { days: number; label: string }[] = [{ days: 30, label: '30 jours' }, { days: 90, label: '90 jours' }, { days: 180, label: '180 jours' }, { days: 365, label: '1 an' }]
/** Date d'expiration de la clé d'après la durée choisie chez Garmin. */
export const expiryFrom = (days: number, today = todayISO()): string => addDays(today, days)

export interface CallResult { ok: boolean; status: number; message?: string; data: Record<string, unknown> }

/** Appel d'une Edge Function avec la session de l'utilisateur. */
export async function callFunction(fn: string, body: object): Promise<CallResult> {
  if (!supabase || !base) return { ok: false, status: 0, message: 'Cette fonction demande l\'app en ligne.', data: {} }
  try {
    const { data } = await supabase.auth.getSession()
    const token = data.session?.access_token
    if (!token) return { ok: false, status: 401, message: 'Connecte-toi pour continuer.', data: {} }
    const res = await fetch(`${base}/functions/v1/${fn}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, ...(anon ? { apikey: anon } : {}) }, body: JSON.stringify(body) })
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

const OPEN_KEY = 'mind.garmin.openSync'
const OPEN_GAP_MS = 60 * 1000
/** À l'ouverture de l'app (ou au retour dedans) : au plus une synchro par minute (le serveur applique la même limite). */
export async function syncOnOpen(now = Date.now()): Promise<void> {
  try {
    const last = Number(localStorage.getItem(OPEN_KEY) ?? 0)
    if (now - last < OPEN_GAP_MS) return
    localStorage.setItem(OPEN_KEY, String(now))
  } catch { /* stockage indisponible : le serveur limite quand même */ }
  await syncGarmin('open')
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

/** Relance automatique après une sortie : une synchro par minute, pendant 20 minutes après l'ouverture ou le retour dans l'app. */
export const CHASE_EVERY_MS = 60 * 1000
export const CHASE_FOR_MS = 20 * 60 * 1000

/**
 * Faut-il relancer la synchro toute seule ? Oui si une sortie a été vue chez Garmin sans son fichier, ou si une séance de course
 * est prévue aujourd'hui et pas encore remplie (la sortie est sans doute en route depuis la montre).
 */
export function shouldChase(db: DB, userId: string, today = todayISO()): boolean {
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
  const linked = linkOf(db, userId)?.state === 'liee'
  const chase = shouldChase(db, userId)
  const active = REMOTE && GARMIN_PERSONAL && linked
  // ouverture, puis chaque retour dans l'app (iPhone : l'app est suspendue en arrière-plan, rien ne tourne pendant ce temps)
  useEffect(() => {
    if (!active) return
    void syncOnOpen()
    const vis = () => { if (document.visibilityState === 'visible') { visibleSince = Date.now(); void syncOnOpen() } }
    document.addEventListener('visibilitychange', vis)
    return () => document.removeEventListener('visibilitychange', vis)
  }, [userId, active])
  // sortie attendue : on relance chaque minute pendant 20 minutes, tant que l'app est à l'écran ; s'arrête dès que la sortie est rattachée
  useEffect(() => {
    if (!active || !chase) return
    const id = setInterval(() => {
      if (document.visibilityState === 'visible' && Date.now() - visibleSince < CHASE_FOR_MS) void syncOnOpen()
    }, CHASE_EVERY_MS)
    return () => clearInterval(id)
  }, [userId, active, chase])
}
/** Moment où l'app est revenue à l'écran (ou a été ouverte). */
let visibleSince = Date.now()

/** Accès officiel Starter (préparé, masqué) : démarre la liaison OAuth et ouvre la page d'autorisation Garmin. */
export async function startGarminOAuth(): Promise<CallResult> {
  const r = await callFunction('garmin-connect', {})
  if (r.ok && typeof r.data.redirectUrl === 'string') window.location.href = r.data.redirectUrl
  return r
}
