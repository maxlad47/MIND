// Training API de Garmin (accès Starter) : séances envoyées dans le calendrier Garmin Connect, puis sur la montre à sa synchro.
// Source : spécification OpenAPI « Workout Portal » du portail développeur Garmin (copie locale dans docs/garmin/, non publiée).
//   - POST   /workout                 → crée une séance (réponse : la séance, avec `workoutId`)
//   - PUT    /workout/{workoutId}     → la remplace (204) ; DELETE → la supprime (204)
//   - POST   /schedule {workoutId, date} → la place à une date (réponse : `scheduleId`, un entier)
//   - PUT    /schedule/{scheduleId}   → change la date (204) ; DELETE → retire le placement (204)
// Rien ici ne touche à l'IA : le contenu des séances part vers Garmin, et seulement vers Garmin.
//
// Quatre points que la spécification ne dit pas, vérifiés (ou non) par le premier essai réel, le 14/12/2026 :
//   1. l'adresse : VÉRIFIÉ le 14/12/2026. La spec donne le serveur `…/training-api/workout` ET les chemins `/workout`, `/schedule`, mais
//      `…/training-api/workout/workout` est lu comme `/workout/{workoutId}` (Garmin répond 405 « supports GET, DELETE, PUT ») :
//      la base est donc `…/training-api`, et les chemins s'y ajoutent ;
//   2. l'unité des cibles : PACE en m/s VÉRIFIÉ (allures justes sur la montre). TODO(garmin) : HEART_RATE (bpm ?) et CADENCE (pas/min ?)
//      pas encore vus sur la montre — tout passe par `paceTarget` / `hrTarget` / `cadenceTarget` ;
//   3. le champ qui porte les étapes d'une répétition (absent du schéma `WorkoutRepeatStep`) : `steps`, comme une séance — accepté
//      par Garmin, les fractions arrivent sur la montre avec leur allure ;
//   4. TODO(garmin) : les quotas d'appels (aucun dans la spec) : on n'appelle Garmin que pour ce qui a changé.
import type { HttpFetch } from './starter.ts'

/** Permission Garmin « Workout Import » (spécification OAuth2 PKCE officielle, exemple de /user/permissions). */
export const WORKOUT_PERMISSION = 'WORKOUT_IMPORT'
export const TRAINING = { api: 'https://apis.garmin.com/training-api' }
/** Fenêtre envoyée : aujourd'hui et les 6 jours suivants. */
export const WINDOW_DAYS = 7
/** Une séance passée reste dans Garmin Connect ce nombre de jours, puis elle est retirée (l'activité courue, elle, reste). */
export const CLEANUP_AFTER_DAYS = 2
/** Fournisseur affiché par Garmin, et marque des séances de MIND. */
export const PROVIDER = 'MIND'
/** Garde-fous sur ce que l'app envoie (la spec ne donne aucune limite) : au-delà, la séance est refusée. */
export const MAX_NODES = 60
export const MAX_ITEMS = 14

export type Intensity = 'WARMUP' | 'ACTIVE' | 'INTERVAL' | 'RECOVERY' | 'REST' | 'COOLDOWN'
export type TargetType = 'OPEN' | 'PACE' | 'HEART_RATE' | 'CADENCE'
export interface GarminStep {
  type: 'WorkoutStep'
  stepOrder: number
  intensity: Intensity
  description?: string
  durationType: 'TIME' | 'DISTANCE' | 'OPEN'
  /** TIME : secondes ; DISTANCE : mètres (avec `durationValueType: 'METER'`). */
  durationValue?: number
  durationValueType?: 'METER'
  targetType: TargetType
  targetValueLow?: number
  targetValueHigh?: number
}
export interface GarminRepeat {
  type: 'WorkoutRepeatStep'
  stepOrder: number
  repeatType: 'REPEAT_UNTIL_STEPS_CMPLT'
  repeatValue: number
  /** Pas de récupération après la dernière fraction. */
  skipLastRestStep: boolean
  steps: GarminNode[]
}
export type GarminNode = GarminStep | GarminRepeat
export interface GarminWorkout {
  workoutName: string
  description?: string
  sport: 'RUNNING'
  estimatedDurationInSecs?: number
  estimatedDistanceInMeters?: number
  workoutProvider: string
  /** Identifiant de la séance MIND : relie la séance Garmin à la séance du plan. */
  workoutSourceId: string
  steps: GarminNode[]
}
/** Une séance du plan à avoir sur la montre, à sa date. */
export interface WantedWorkout { sessionId: string; date: string; workout: GarminWorkout }

// ------------------------------------------------------------------ unités (point 2 : un seul endroit à changer)

const r3 = (x: number) => Math.round(x * 1000) / 1000
/** Fourchette d'allure (s/km, dans n'importe quel ordre) → cible Garmin, en vitesse (m/s) : bas = allure la plus lente. */
export function paceTarget(a: number, b: number): Pick<GarminStep, 'targetType' | 'targetValueLow' | 'targetValueHigh'> {
  const [fast, slow] = a < b ? [a, b] : [b, a]
  return { targetType: 'PACE', targetValueLow: r3(1000 / slow), targetValueHigh: r3(1000 / fast) }
}
/** Fourchette de fréquence cardiaque (bpm). */
export function hrTarget(a: number, b: number): Pick<GarminStep, 'targetType' | 'targetValueLow' | 'targetValueHigh'> {
  return { targetType: 'HEART_RATE', targetValueLow: Math.round(Math.min(a, b)), targetValueHigh: Math.round(Math.max(a, b)) }
}
/** Fourchette de cadence (pas/min). */
export function cadenceTarget(a: number, b: number): Pick<GarminStep, 'targetType' | 'targetValueLow' | 'targetValueHigh'> {
  return { targetType: 'CADENCE', targetValueLow: Math.round(Math.min(a, b)), targetValueHigh: Math.round(Math.max(a, b)) }
}

// ------------------------------------------------------------------ contrôle de ce que l'app envoie

const INTENSITIES = new Set<Intensity>(['WARMUP', 'ACTIVE', 'INTERVAL', 'RECOVERY', 'REST', 'COOLDOWN'])
const TARGETS = new Set<TargetType>(['OPEN', 'PACE', 'HEART_RATE', 'CADENCE'])
const DURATIONS = new Set(['TIME', 'DISTANCE', 'OPEN'])
type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
const fin = (v: unknown, lo: number, hi: number): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : undefined)
const text = (v: unknown, max: number): string | undefined => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined)
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/
export const SESSION_ID = /^[A-Za-z0-9_:.-]{1,80}$/

/** Recopie une étape en ne gardant que les champs connus, avec des valeurs plausibles. `null` : étape refusée. */
function cleanNode(v: unknown, depth: number, count: { n: number }): GarminNode | null {
  if (!isObj(v) || ++count.n > MAX_NODES) return null
  const order = fin(v.stepOrder, 1, 1000)
  if (order === undefined) return null
  if (v.type === 'WorkoutRepeatStep') {
    const times = fin(v.repeatValue, 1, 99)
    if (depth >= 2 || times === undefined || !Array.isArray(v.steps) || !v.steps.length) return null
    const steps = v.steps.map((s) => cleanNode(s, depth + 1, count))
    if (steps.some((s) => !s)) return null
    return { type: 'WorkoutRepeatStep', stepOrder: order, repeatType: 'REPEAT_UNTIL_STEPS_CMPLT', repeatValue: Math.round(times), skipLastRestStep: v.skipLastRestStep === true, steps: steps as GarminNode[] }
  }
  if (v.type !== 'WorkoutStep' || !INTENSITIES.has(v.intensity as Intensity) || !DURATIONS.has(v.durationType as string) || !TARGETS.has(v.targetType as TargetType)) return null
  const durationType = v.durationType as GarminStep['durationType']
  const value = durationType === 'OPEN' ? undefined : fin(v.durationValue, 1, durationType === 'TIME' ? 6 * 3600 : 100000)
  if (durationType !== 'OPEN' && value === undefined) return null
  const targetType = v.targetType as TargetType
  const lo = fin(v.targetValueLow, 0, 1000), hi = fin(v.targetValueHigh, 0, 1000)
  if (targetType !== 'OPEN' && (lo === undefined || hi === undefined || lo > hi)) return null
  const step: GarminStep = { type: 'WorkoutStep', stepOrder: order, intensity: v.intensity as Intensity, durationType, targetType }
  const description = text(v.description, 120)
  if (description) step.description = description
  if (value !== undefined) step.durationValue = value
  if (durationType === 'DISTANCE') step.durationValueType = 'METER'
  if (targetType !== 'OPEN') { step.targetValueLow = lo; step.targetValueHigh = hi }
  return step
}

/** Séance envoyée par l'app, recopiée champ par champ (rien d'autre ne part chez Garmin). `null` : séance refusée. */
export function cleanWorkout(v: unknown, sessionId: string): GarminWorkout | null {
  if (!isObj(v) || v.sport !== 'RUNNING' || v.workoutSourceId !== sessionId || !Array.isArray(v.steps) || !v.steps.length) return null
  const name = text(v.workoutName, 60)
  if (!name) return null
  const count = { n: 0 }
  const steps = v.steps.map((s) => cleanNode(s, 0, count))
  if (steps.some((s) => !s)) return null
  const w: GarminWorkout = { workoutName: name, sport: 'RUNNING', workoutProvider: PROVIDER, workoutSourceId: sessionId, steps: steps as GarminNode[] }
  const description = text(v.description, 500)
  if (description) w.description = description
  const secs = fin(v.estimatedDurationInSecs, 0, 12 * 3600), meters = fin(v.estimatedDistanceInMeters, 0, 200000)
  if (secs !== undefined) w.estimatedDurationInSecs = Math.round(secs)
  if (meters !== undefined) w.estimatedDistanceInMeters = Math.round(meters)
  return w
}

export const addDays = (day: string, n: number): string => new Date(Date.parse(day + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10)

/**
 * Liste envoyée par l'app pour la fenêtre [today, today + 6] : séances recopiées, une par séance MIND, dans la fenêtre.
 * `null` : demande refusée (mauvais format, date hors fenêtre, trop de séances, séance illisible).
 */
export function cleanWanted(items: unknown, today: string): WantedWorkout[] | null {
  if (!Array.isArray(items) || items.length > MAX_ITEMS || !ISO_DAY.test(today)) return null
  const last = addDays(today, WINDOW_DAYS - 1)
  const out: WantedWorkout[] = []
  const seen = new Set<string>()
  for (const it of items) {
    if (!isObj(it) || typeof it.sessionId !== 'string' || !SESSION_ID.test(it.sessionId) || seen.has(it.sessionId)) return null
    if (typeof it.date !== 'string' || !ISO_DAY.test(it.date) || it.date < today || it.date > last) return null
    const workout = cleanWorkout(it.workout, it.sessionId)
    if (!workout) return null
    seen.add(it.sessionId)
    out.push({ sessionId: it.sessionId, date: it.date, workout })
  }
  return out
}

/** Empreinte du contenu d'une séance : une séance changée (allégée, modifiée) est remplacée chez Garmin, une séance identique n'est pas renvoyée. */
export async function hashOf(w: GarminWorkout): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(w))))
  return Array.from(bytes.slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('')
}

// ------------------------------------------------------------------ appels Garmin

export class TrainingError extends Error {
  constructor(public status: number, message?: string) { super(message ?? `Garmin ${status}`) }
}

async function call(fetch: HttpFetch, token: string, method: string, path: string, body?: unknown): Promise<unknown> {
  const url = TRAINING.api + path
  let res
  try {
    res = await fetch(url, { method, headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined })
  } catch { throw new TrainingError(0, 'Garmin injoignable') }
  if (!res.ok) {
    let snippet = ''
    try { snippet = (await res.text()).replace(/\s+/g, ' ').slice(0, 200) } catch { /* rien */ }
    throw new TrainingError(res.status, `${method} ${path.split('?')[0]} : HTTP ${res.status} ${snippet}`)
  }
  if (res.status === 204) return undefined
  try { return await res.json() } catch { return undefined }
}

/** Crée la séance ; renvoie son identifiant Garmin. */
export async function createWorkout(fetch: HttpFetch, token: string, w: GarminWorkout): Promise<number> {
  const out = await call(fetch, token, 'POST', '/workout', w)
  const id = isObj(out) ? out.workoutId : undefined
  if (typeof id !== 'number' || !Number.isFinite(id)) throw new TrainingError(502, 'Séance créée sans identifiant')
  return id
}
export const updateWorkout = (fetch: HttpFetch, token: string, workoutId: number, w: GarminWorkout) =>
  call(fetch, token, 'PUT', `/workout/${workoutId}`, { ...w, workoutId }).then(() => undefined)
export const deleteWorkout = (fetch: HttpFetch, token: string, workoutId: number) => call(fetch, token, 'DELETE', `/workout/${workoutId}`).then(() => undefined)

/** Place la séance à une date ; renvoie l'identifiant du placement (la spec répond un entier ; un objet `{scheduleId}` est accepté aussi). */
export async function createSchedule(fetch: HttpFetch, token: string, workoutId: number, date: string): Promise<number> {
  const out = await call(fetch, token, 'POST', '/schedule', { workoutId, date })
  const id = typeof out === 'number' ? out : isObj(out) ? out.scheduleId : undefined
  if (typeof id !== 'number' || !Number.isFinite(id)) throw new TrainingError(502, 'Placement créé sans identifiant')
  return id
}
export const updateSchedule = (fetch: HttpFetch, token: string, scheduleId: number, workoutId: number, date: string) =>
  call(fetch, token, 'PUT', `/schedule/${scheduleId}`, { scheduleId, workoutId, date }).then(() => undefined)
export const deleteSchedule = (fetch: HttpFetch, token: string, scheduleId: number) => call(fetch, token, 'DELETE', `/schedule/${scheduleId}`).then(() => undefined)

/** Ce qui est déjà chez Garmin pour une séance MIND. `workoutId` absent : création en cours (réservation, contre les doublons). */
export interface WorkoutLink { userId: string; sessionId: string; date: string; hash: string; workoutId?: number; scheduleId?: number; updatedAt: number }

/** Retire une séance de Garmin (placement puis séance). Une séance déjà effacée dans Garmin Connect (404) compte comme retirée. */
export async function removeFromGarmin(fetch: HttpFetch, token: string, l: Pick<WorkoutLink, 'workoutId' | 'scheduleId'>): Promise<void> {
  const gone = (e: unknown) => { if (!(e instanceof TrainingError && e.status === 404)) throw e }
  if (l.scheduleId !== undefined) await deleteSchedule(fetch, token, l.scheduleId).catch(gone)
  if (l.workoutId !== undefined) await deleteWorkout(fetch, token, l.workoutId).catch(gone)
}
