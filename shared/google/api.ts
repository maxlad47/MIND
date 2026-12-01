// Client Google Health API (Fitbit, Pixel Watch) : OAuth 2.0, pas, sommeil, activités. Réseau injecté : testable sans Google.
//
// VÉRIFIÉ dans la documentation officielle (developers.google.com/health, lue le 2026-12-01) :
//   - autorisation `https://accounts.google.com/o/oauth2/v2/auth` (access_type=offline), jetons `https://oauth2.googleapis.com/token` ;
//     jeton d'accès valable 1 h, jeton de rafraîchissement longue durée (7 jours seulement si l'app Google est en mode « Testing ») ;
//   - base `https://health.googleapis.com/v4/users/me/…` ; identité : GET /identity → `healthUserId` (sert aux webhooks) ;
//   - pas par jour : POST /dataTypes/steps/dataPoints:dailyRollUp → rollupDataPoints[].steps.countSum (texte) ;
//   - sommeil : GET /dataTypes/sleep/dataPoints:reconcile, filtre sur `sleep.interval.civil_end_time` seulement, 25 par page ;
//     `summary.minutesAsleep` (texte), `summary.stagesSummary[] { type: DEEP|LIGHT|REM|AWAKE, minutes }`. PAS de score de sommeil ;
//   - activités : GET /dataTypes/exercise/dataPoints:reconcile, filtre sur `exercise.interval.civil_start_time`, 25 par page ;
//     `exerciseType`, `activeDuration` (« 1800s »), `metricsSummary.distanceMillimeters`, `averageHeartRateBeatsPerMinute` (texte),
//     `elevationGainMillimeters`, `splitSummaries[]` ; pas de FC max (déduite de la série `heart-rate`) ;
//   - FC : GET /dataTypes/heart-rate/dataPoints, filtre `heart_rate.sample_time.physical_time`, échantillons `beatsPerMinute` (texte).
// NON VÉRIFIÉ (aucun exemple publié) : la forme exacte de `splits[]` (km par km) et de `splitSummaries[]`. Lecteurs tolérants, TODO(google).
import { reduceHrSeries } from '../garmin/analysis.ts'
import type { ActivityType, HealthDay, HrPoint, ImportedLap, ImportedSplit, RunData } from '../garmin/types.ts'

export const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
export const TOKEN_URL = 'https://oauth2.googleapis.com/token'
export const REVOKE_URL = 'https://oauth2.googleapis.com/revoke'
export const API = 'https://health.googleapis.com/v4/users/me'

const SCOPE = 'https://www.googleapis.com/auth/googlehealth.'
/** Lecture seule. Pas + activités, sommeil, et mesures (fréquence cardiaque des sorties). */
export const SCOPES = {
  activity: SCOPE + 'activity_and_fitness.readonly',
  sleep: SCOPE + 'sleep.readonly',
  metrics: SCOPE + 'health_metrics_and_measurements.readonly',
}
export const ALL_SCOPES = [SCOPES.activity, SCOPES.sleep, SCOPES.metrics]

export interface HttpInit { method?: string; headers?: Record<string, string>; body?: string }
export type Fetch = (url: string, init?: HttpInit) => Promise<{ ok: boolean; status: number; text(): Promise<string>; json(): Promise<unknown> }>

/** Erreur d'appel Google ; `status` 0 = réseau. `reason` = motif Google (ex. `ACCOUNT_NOT_LINKED`, `invalid_grant`). */
export class GoogleError extends Error {
  constructor(public status: number, public reason?: string) { super(`Google ${status}${reason ? ' ' + reason : ''}`) }
}
export const isRetryLater = (e: unknown): boolean => e instanceof GoogleError && (e.status === 429 || e.status >= 500 || e.status === 0)
export const isUnauthorized = (e: unknown): boolean => e instanceof GoogleError && e.status === 401
/** Portée refusée par l'utilisateur à l'écran de consentement (il peut décocher une case). */
export const isForbidden = (e: unknown): boolean => e instanceof GoogleError && e.status === 403

async function reasonOf(res: { text(): Promise<string> }): Promise<string | undefined> {
  try {
    const j = JSON.parse(await res.text()) as { error?: string | { status?: string; details?: { reason?: string }[] } }
    if (typeof j.error === 'string') return j.error
    return j.error?.details?.find((d) => d.reason)?.reason ?? j.error?.status
  } catch { return undefined }
}

// ------------------------------------------------------------------ OAuth

export interface OAuthConfig { clientId: string; clientSecret: string; redirectUri: string }
export interface Tokens { accessToken: string; expiresAt: number; refreshToken?: string; scopes: string[] }

export function authorizeUrl(cfg: OAuthConfig, state: string, codeChallenge: string): string {
  const q = new URLSearchParams({
    client_id: cfg.clientId, redirect_uri: cfg.redirectUri, response_type: 'code', access_type: 'offline',
    // `consent` : garantit un jeton de rafraîchissement, même si le compte avait déjà été lié puis délié
    prompt: 'consent', include_granted_scopes: 'true', scope: ALL_SCOPES.join(' '), state,
    code_challenge: codeChallenge, code_challenge_method: 'S256',
  })
  return `${AUTH_URL}?${q}`
}

async function tokenCall(fetcher: Fetch, body: Record<string, string>, now: number): Promise<Tokens> {
  let res
  try { res = await fetcher(TOKEN_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: new URLSearchParams(body).toString() }) } catch { throw new GoogleError(0) }
  if (!res.ok) throw new GoogleError(res.status, await reasonOf(res))
  const j = (await res.json()) as { access_token?: string; expires_in?: number; refresh_token?: string; scope?: string }
  if (!j.access_token) throw new GoogleError(502, 'no_access_token')
  return { accessToken: j.access_token, expiresAt: now + (j.expires_in ?? 3600) * 1000, refreshToken: j.refresh_token, scopes: (j.scope ?? '').split(' ').filter(Boolean) }
}

export const exchangeCode = (cfg: OAuthConfig, fetcher: Fetch, code: string, codeVerifier: string, now = Date.now()) =>
  tokenCall(fetcher, { grant_type: 'authorization_code', code, client_id: cfg.clientId, client_secret: cfg.clientSecret, redirect_uri: cfg.redirectUri, code_verifier: codeVerifier }, now)

/** `invalid_grant` (400) = accès retiré ou jeton expiré : il faut reconnecter le compte. */
export const refreshTokens = (cfg: OAuthConfig, fetcher: Fetch, refreshToken: string, now = Date.now()) =>
  tokenCall(fetcher, { grant_type: 'refresh_token', refresh_token: refreshToken, client_id: cfg.clientId, client_secret: cfg.clientSecret }, now)

export async function revokeToken(fetcher: Fetch, token: string): Promise<void> {
  try { await fetcher(REVOKE_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token }).toString() }) } catch { /* au mieux */ }
}

// ------------------------------------------------------------------ appels

async function call(fetcher: Fetch, token: string, path: string, init: { method?: string; body?: unknown } = {}): Promise<unknown> {
  let res
  try {
    res = await fetcher(API + path, {
      method: init.method ?? 'GET',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(init.body ? { 'content-type': 'application/json' } : {}) },
      body: init.body ? JSON.stringify(init.body) : undefined,
    })
  } catch { throw new GoogleError(0) }
  if (!res.ok) throw new GoogleError(res.status, await reasonOf(res))
  return res.json()
}

/** Identifiant Google Health stable : c'est lui qui arrive dans les notifications (webhooks). */
export async function getIdentity(token: string, fetcher: Fetch): Promise<string | undefined> {
  const j = (await call(fetcher, token, '/identity')) as { healthUserId?: string }
  return j.healthUserId
}

/** Liste paginée d'un type (`reconcile` : sans doublons entre sources). Séquentiel, plafonné. */
async function listAll(fetcher: Fetch, token: string, type: string, filter: string, op = ':reconcile', pageSize = 25, maxPages = 8): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = []
  let pageToken = ''
  for (let i = 0; i < maxPages; i++) {
    const q = new URLSearchParams({ filter, pageSize: String(pageSize), ...(pageToken ? { pageToken } : {}) })
    const j = (await call(fetcher, token, `/dataTypes/${type}/dataPoints${op}?${q}`)) as { dataPoints?: Record<string, unknown>[]; nextPageToken?: string }
    out.push(...(j.dataPoints ?? []))
    pageToken = j.nextPageToken ?? ''
    if (!pageToken) break
  }
  return out
}

// ------------------------------------------------------------------ petits lecteurs

const num = (v: unknown): number | undefined => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  return Number.isFinite(n) ? n : undefined
}
const p2 = (n: unknown) => String(num(n) ?? 0).padStart(2, '0')
/** « 1800s » / « 1800.5s » → secondes. */
export const durationSec = (v: unknown): number | undefined => (typeof v === 'string' && /^-?\d+(\.\d+)?s$/.test(v) ? Number(v.slice(0, -1)) : num(v))

interface CivilDateTime { date?: { year?: number; month?: number; day?: number }; time?: { hours?: number; minutes?: number; seconds?: number } }
/** Objet date civile Google → `YYYY-MM-DDTHH:MM:SS` (heure locale de l'utilisateur). */
export function civilToLocal(c: unknown): string | undefined {
  const d = (c as CivilDateTime | undefined)?.date
  if (!d?.year || !d.month || !d.day) return undefined
  const t = (c as CivilDateTime).time ?? {}
  return `${d.year}-${p2(d.month)}-${p2(d.day)}T${p2(t.hours)}:${p2(t.minutes)}:${p2(t.seconds)}`
}
/** Repli : instant UTC + décalage (« 3600s ») → heure locale. */
export function physicalToLocal(time: unknown, offset: unknown): string | undefined {
  if (typeof time !== 'string') return undefined
  const ms = Date.parse(time)
  if (!Number.isFinite(ms)) return undefined
  return new Date(ms + (durationSec(offset) ?? 0) * 1000).toISOString().slice(0, 19)
}
const civil = (d: string) => { const [year, month, day] = d.split('-').map(Number); return { date: { year, month, day }, time: { hours: 0, minutes: 0, seconds: 0, nanos: 0 } } }

// ------------------------------------------------------------------ pas

export function parseStepRollup(json: unknown): { date: string; steps: number }[] {
  const list = ((json as { rollupDataPoints?: unknown[] })?.rollupDataPoints ?? []) as Record<string, unknown>[]
  const out: { date: string; steps: number }[] = []
  for (const p of list) {
    const date = civilToLocal(p.civilStartTime)?.slice(0, 10)
    const steps = num((p.steps as { countSum?: unknown } | undefined)?.countSum)
    if (date && steps !== undefined) out.push({ date, steps: Math.round(steps) })
  }
  return out
}

/** Pas par jour civil, de `startDate` inclus à `endDate` exclu (≤ 90 jours). */
export async function fetchSteps(token: string, fetcher: Fetch, range: { startDate: string; endDate: string }) {
  const j = await call(fetcher, token, '/dataTypes/steps/dataPoints:dailyRollUp', { method: 'POST', body: { range: { start: civil(range.startDate), end: civil(range.endDate) }, windowSizeDays: 1, pageSize: 90 } })
  return parseStepRollup(j)
}

// ------------------------------------------------------------------ sommeil

/** Une nuit par date de RÉVEIL (même convention que Garmin) ; siestes ignorées ; si plusieurs nuits, la plus longue. */
export function parseSleepPoints(points: Record<string, unknown>[]): Pick<HealthDay, 'date' | 'sleepMinutes' | 'sleepPhases'>[] {
  const byDate = new Map<string, Pick<HealthDay, 'date' | 'sleepMinutes' | 'sleepPhases'>>()
  for (const p of points) {
    const s = (p.sleep ?? {}) as Record<string, unknown>
    const meta = (s.metadata ?? {}) as { nap?: boolean }
    if (meta.nap) continue
    const iv = (s.interval ?? {}) as Record<string, unknown>
    const date = (civilToLocal(iv.civilEndTime) ?? physicalToLocal(iv.endTime, iv.endUtcOffset))?.slice(0, 10)
    const sum = (s.summary ?? {}) as { minutesAsleep?: unknown; stagesSummary?: { type?: string; minutes?: unknown }[] }
    const asleep = num(sum.minutesAsleep)
    if (!date || asleep === undefined || asleep <= 0) continue
    const st = (t: string) => { const m = sum.stagesSummary?.find((x) => x.type === t); return m ? num(m.minutes) : undefined }
    const phases = { deepMin: st('DEEP'), lightMin: st('LIGHT'), remMin: st('REM'), awakeMin: st('AWAKE') }
    const night = { date, sleepMinutes: Math.round(asleep), sleepPhases: Object.values(phases).some((v) => v !== undefined) ? phases : undefined }
    const cur = byDate.get(date)
    if (!cur || (cur.sleepMinutes ?? 0) < night.sleepMinutes) byDate.set(date, night)
  }
  return [...byDate.values()]
}

export async function fetchSleep(token: string, fetcher: Fetch, range: { startDate: string; endDate: string }) {
  const filter = `sleep.interval.civil_end_time >= "${range.startDate}" AND sleep.interval.civil_end_time < "${range.endDate}"`
  return parseSleepPoints(await listAll(fetcher, token, 'sleep', filter))
}

export async function fetchHealth(token: string, fetcher: Fetch, clientId: string, range: { startDate: string; endDate: string }): Promise<HealthDay[]> {
  const steps = await fetchSteps(token, fetcher, range)
  const sleep = await fetchSleep(token, fetcher, range)
  const byDate = new Map<string, HealthDay>()
  const get = (date: string) => byDate.get(date) ?? (byDate.set(date, { id: `${clientId}-${date}`, clientId, date }), byDate.get(date)!)
  for (const s of steps) get(s.date).steps = s.steps
  for (const s of sleep) Object.assign(get(s.date), { sleepMinutes: s.sleepMinutes, sleepPhases: s.sleepPhases })
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date))
}

// ------------------------------------------------------------------ activités

/** `exerciseType` Google → type MIND. Valeurs inconnues (l'énumération s'allonge) : « autre ». */
export function typeFromExercise(t?: string): ActivityType | undefined {
  if (!t) return undefined
  const k = t.toUpperCase()
  if (k === 'TREADMILL' || k.includes('TREADMILL_RUN')) return 'tapis'
  if (k === 'TRAIL_RUN') return 'trail'
  if (k.includes('TRACK')) return 'piste'
  if (k === 'RUNNING' || k.includes('RUN')) return 'route'
  if (k.includes('BIK') || k.includes('CYCL')) return 'velo'
  if (k.includes('WALK') || k === 'HIKING') return 'marche'
  if (k.includes('STRENGTH') || k.includes('WEIGHT') || k === 'POWERLIFTING' || k === 'BODY_WEIGHT') return 'muscu'
  return 'autre'
}

/** Activité Google, avant lecture de la série de FC. `id` = identifiant du point (fin de `name`). */
export interface ExerciseRef {
  id: string
  activityType: ActivityType
  /** Instants UTC du début et de la fin, pour lire la FC de la sortie. */
  startUtc?: string
  endUtc?: string
  data: RunData & { externalId: string }
}

const idOf = (p: Record<string, unknown>): string | undefined => {
  const n = (p.name ?? p.dataPointName) as string | undefined
  return typeof n === 'string' && n ? n.split('/').pop() : undefined
}

interface Summary { distanceMillimeters?: unknown; averageHeartRateBeatsPerMinute?: unknown; elevationGainMillimeters?: unknown }
/** TODO(google) : forme d'un tronçon non publiée en exemple. On lit `metricsSummary` + `activeDuration` (ou fin − début). */
function segment(x: Record<string, unknown>): { meters: number; seconds: number; avgHr?: number } | undefined {
  const m = (x.metricsSummary ?? {}) as Summary
  const meters = (num(m.distanceMillimeters) ?? 0) / 1000
  const span = typeof x.startTime === 'string' && typeof x.endTime === 'string' ? (Date.parse(x.endTime) - Date.parse(x.startTime)) / 1000 : undefined
  const seconds = durationSec(x.activeDuration) ?? span
  if (!seconds || seconds <= 0 || meters <= 0) return undefined
  const hr = num(m.averageHeartRateBeatsPerMinute)
  return { meters, seconds: Math.round(seconds), avgHr: hr ? Math.round(hr) : undefined }
}

export function parseExercise(p: Record<string, unknown>): ExerciseRef | undefined {
  const id = idOf(p)
  const e = (p.exercise ?? {}) as Record<string, unknown>
  const iv = (e.interval ?? {}) as Record<string, unknown>
  const startAt = civilToLocal(iv.civilStartTime) ?? physicalToLocal(iv.startTime, iv.startUtcOffset)
  if (!id || !startAt) return undefined
  const activityType = typeFromExercise(e.exerciseType as string | undefined) ?? 'autre'
  const m = (e.metricsSummary ?? {}) as Summary
  const km = Math.round(((num(m.distanceMillimeters) ?? 0) / 1e6) * 1000) / 1000
  const span = typeof iv.startTime === 'string' && typeof iv.endTime === 'string' ? (Date.parse(iv.endTime) - Date.parse(iv.startTime)) / 1000 : undefined
  const seconds = Math.round(durationSec(e.activeDuration) ?? span ?? 0)
  const avgHr = num(m.averageHeartRateBeatsPerMinute)
  const gain = num(m.elevationGainMillimeters)
  const laps: ImportedLap[] = ((e.splitSummaries ?? []) as Record<string, unknown>[]).map(segment).filter((x) => !!x)
    .map((s) => ({ meters: Math.round(s.meters), seconds: s.seconds, avgPaceSec: Math.round(s.seconds / (s.meters / 1000)), avgHr: s.avgHr }))
  const splits: ImportedSplit[] = ((e.splits ?? []) as Record<string, unknown>[]).map(segment).filter((x) => !!x)
    .map((s) => { const k = Math.round(s.meters) / 1000; return { km: k, seconds: s.seconds, avgPaceSec: Math.round(s.seconds / k), avgHr: s.avgHr } })
  return {
    id, activityType, startUtc: iv.startTime as string | undefined, endUtc: iv.endTime as string | undefined,
    data: {
      externalId: `google:${id}`, startAt, km, seconds, avgPaceSec: km > 0 ? Math.round(seconds / km) : 0, activityType,
      ...(avgHr ? { avgHr: Math.round(avgHr) } : {}), ...(gain !== undefined ? { elevationGain: Math.round(gain / 1000) } : {}),
      ...(laps.length > 1 ? { laps } : {}), ...(splits.length ? { splits } : {}),
    },
  }
}

export async function listExercises(token: string, fetcher: Fetch, range: { startDate: string; endDate: string }): Promise<ExerciseRef[]> {
  const filter = `exercise.interval.civil_start_time >= "${range.startDate}" AND exercise.interval.civil_start_time < "${range.endDate}"`
  return (await listAll(fetcher, token, 'exercise', filter)).map(parseExercise).filter((x): x is ExerciseRef => !!x)
}

/** Série de FC pendant la sortie (secondes depuis le départ). Vide si la portée « mesures » a été refusée. */
export async function fetchHeartRate(token: string, fetcher: Fetch, startUtc: string, endUtc: string): Promise<HrPoint[]> {
  const filter = `heart_rate.sample_time.physical_time >= "${startUtc}" AND heart_rate.sample_time.physical_time < "${endUtc}"`
  const t0 = Date.parse(startUtc)
  const points = await listAll(fetcher, token, 'heart-rate', filter, '', 10000, 3)
  const out: HrPoint[] = []
  for (const p of points) {
    const h = (p.heartRate ?? p.heart_rate ?? {}) as { sampleTime?: { physicalTime?: string }; beatsPerMinute?: unknown }
    const t = Date.parse(h.sampleTime?.physicalTime ?? '')
    const hr = num(h.beatsPerMinute)
    if (Number.isFinite(t) && hr) out.push({ t: Math.round((t - t0) / 1000), hr })
  }
  return out.sort((a, b) => a.t - b.t)
}

/** Complète une sortie avec sa FC : série réduite (même format que Garmin) et FC max. */
export function withHeartRate(d: RunData & { externalId: string }, hr: HrPoint[]): RunData & { externalId: string } {
  if (!hr.length) return d
  const maxHr = Math.max(...hr.map((p) => p.hr))
  return { ...d, maxHr, hrSeries: reduceHrSeries(hr), ...(d.avgHr ? {} : { avgHr: Math.round(hr.reduce((a, p) => a + p.hr, 0) / hr.length) }) }
}
