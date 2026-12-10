// Google Health : lecture des réponses, liaison OAuth, synchro, jetons expirés, 429, webhooks — avec des réponses Google simulées.
import { describe, expect, it } from 'vitest'
import { decryptSecret, encryptSecret } from '../garmin/crypto'
import { stripWatchData } from '../garmin/ai-filter'
import type { GarminLink, HealthDay, ImportedRun } from '../garmin/types'
import { API, civilToLocal, parseExercise, parseSleepPoints, parseStepRollup, SCOPES, TOKEN_URL, typeFromExercise, type Fetch, type HttpInit } from './api'
import { handleCallback, handleLink, handleSync, handleWebhook, webhookAck, signState, syncAll, syncFromWebhook, syncUser, verifyState, type GoogleDeps, type GoogleIntegration, type Notif } from './handlers'

const SECRET = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 7)))
const NOW = Date.parse('2026-12-01T10:00:00Z')
const CLIENT = '11111111-1111-1111-1111-111111111111'
const COACH = '22222222-2222-2222-2222-222222222222'

// ---------------------------------------------------------------- réponses Google (formes de la documentation)

const civil = (y: number, mo: number, d: number, h = 0, mi = 0) => ({ date: { year: y, month: mo, day: d }, time: { hours: h, minutes: mi } })
const RUN_POINT = {
  name: 'users/me/dataTypes/exercise/dataPoints/ex123',
  exercise: {
    interval: { startTime: '2026-11-30T07:30:00Z', startUtcOffset: '3600s', endTime: '2026-11-30T08:00:30Z', endUtcOffset: '3600s', civilStartTime: civil(2026, 11, 30, 8, 30) },
    exerciseType: 'RUNNING', activeDuration: '1800s',
    metricsSummary: { distanceMillimeters: 6000000, averageHeartRateBeatsPerMinute: '152', elevationGainMillimeters: 42000 },
    splits: [
      { startTime: '2026-11-30T07:30:00Z', endTime: '2026-11-30T07:35:00Z', activeDuration: '300s', metricsSummary: { distanceMillimeters: 1000000, averageHeartRateBeatsPerMinute: '145' } },
      { startTime: '2026-11-30T07:35:00Z', endTime: '2026-11-30T07:40:00Z', activeDuration: '300s', metricsSummary: { distanceMillimeters: 1000000 } },
    ],
  },
}
const WALK_POINT = { name: 'users/me/dataTypes/exercise/dataPoints/ex999', exercise: { interval: { startTime: '2026-11-30T15:00:00Z', civilStartTime: civil(2026, 11, 30, 16) }, exerciseType: 'WALKING', activeDuration: '1200s', metricsSummary: { distanceMillimeters: 1500000 } } }
const SLEEP_POINTS = [
  { name: 'n1', sleep: { interval: { civilEndTime: civil(2026, 12, 1, 6, 50) }, metadata: { nap: false, mainSleep: true }, summary: { minutesAsleep: '407', minutesAwake: '57', stagesSummary: [{ type: 'LIGHT', minutes: '198' }, { type: 'DEEP', minutes: '114' }, { type: 'REM', minutes: '94' }, { type: 'AWAKE', minutes: '56' }] } } },
  { name: 'n2', sleep: { interval: { civilEndTime: civil(2026, 11, 30, 15, 0) }, metadata: { nap: true }, summary: { minutesAsleep: '30' } } },
]
const STEPS = { rollupDataPoints: [{ civilStartTime: civil(2026, 11, 30), steps: { countSum: '8430' } }, { civilStartTime: civil(2026, 12, 1), steps: { countSum: '1200' } }] }

interface Google {
  calls: { method: string; url: string; body?: string }[]
  refreshStatus: number
  dataStatus: number | ((path: string) => number)
  exercises: unknown[]
  /** Jetons d'accès acceptés. */
  valid: Set<string>
  refreshed: number
  identityReason?: string
  scope: string
  fetch: Fetch
}
function fakeGoogle(): Google {
  const g: Google = {
    calls: [], refreshStatus: 200, dataStatus: 200, exercises: [RUN_POINT, WALK_POINT], valid: new Set(['AT-1']), refreshed: 0,
    scope: [SCOPES.activity, SCOPES.sleep, SCOPES.metrics].join(' '),
    fetch: async (url: string, init?: HttpInit) => {
      g.calls.push({ method: init?.method ?? 'GET', url, body: init?.body })
      const res = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body), json: async () => body })
      if (url === TOKEN_URL) {
        const p = new URLSearchParams(init?.body ?? '')
        if (p.get('grant_type') === 'authorization_code') return p.get('code') === 'CODE' && p.get('code_verifier') ? res(200, { access_token: 'AT-1', expires_in: 3599, refresh_token: 'RT-1', scope: g.scope }) : res(400, { error: 'invalid_grant' })
        if (g.refreshStatus !== 200) return res(g.refreshStatus, { error: 'invalid_grant' })
        g.refreshed++
        const at = `AT-R${g.refreshed}`
        g.valid.add(at)
        return res(200, { access_token: at, expires_in: 3599, scope: g.scope })
      }
      if (url.startsWith('https://oauth2.googleapis.com/revoke')) return res(200, {})
      if (!url.startsWith(API)) return res(404, {})
      const auth = init?.headers?.Authorization?.replace('Bearer ', '') ?? ''
      if (!g.valid.has(auth)) return res(401, { error: { code: 401, status: 'UNAUTHENTICATED' } })
      const path = url.slice(API.length)
      const st = typeof g.dataStatus === 'function' ? g.dataStatus(path) : g.dataStatus
      if (st !== 200) return res(st, {})
      if (path === '/identity') return g.identityReason ? res(400, { error: { code: 400, status: 'FAILED_PRECONDITION', details: [{ reason: g.identityReason }] } }) : res(200, { healthUserId: 'HU-42' })
      if (path.startsWith('/dataTypes/exercise/dataPoints:reconcile')) return res(200, { dataPoints: g.exercises, nextPageToken: '' })
      if (path.startsWith('/dataTypes/sleep/dataPoints:reconcile')) return res(200, { dataPoints: SLEEP_POINTS })
      if (path.startsWith('/dataTypes/steps/dataPoints:dailyRollUp')) return res(200, STEPS)
      if (path.startsWith('/dataTypes/heart-rate/dataPoints?')) {
        return res(200, { dataPoints: [0, 60, 600, 1200, 1790].map((s, k) => ({ heartRate: { sampleTime: { physicalTime: new Date(Date.parse('2026-11-30T07:30:00Z') + s * 1000).toISOString() }, beatsPerMinute: String([120, 140, 155, 171, 166][k]) } })) })
      }
      return res(404, {})
    },
  }
  return g
}

// ---------------------------------------------------------------- fausse base

interface Mem { integrations: Map<string, GoogleIntegration>; allowed: Map<string, boolean>; runs: Map<string, ImportedRun>; health: Map<string, HealthDay>; links: Map<string, GarminLink>; notifs: { userId: string; n: Notif }[] }
function setup(opts: { allowed?: boolean; now?: number } = {}) {
  const g = fakeGoogle()
  const mem: Mem = { integrations: new Map(), allowed: new Map([[CLIENT, opts.allowed ?? true]]), runs: new Map(), health: new Map(), links: new Map(), notifs: [] }
  const clock = { now: opts.now ?? NOW }
  const deps: GoogleDeps = {
    userFromJwt: async (jwt) => (jwt === 'jwt-client' ? { id: CLIENT, role: 'client' } : jwt === 'jwt-coach' ? { id: COACH, role: 'coach' } : null),
    getIntegration: async (u) => mem.integrations.get(u) ?? null,
    userByHealthId: async (h) => [...mem.integrations.values()].find((i) => i.healthUserId === h)?.userId ?? null,
    saveIntegration: async (i) => { mem.integrations.set(i.userId, i) },
    deleteIntegration: async (u) => { mem.integrations.delete(u) },
    listIntegrations: async () => [...mem.integrations.values()],
    isAllowed: async (u) => !!mem.allowed.get(u),
    setAllowed: async (u, a) => { mem.allowed.set(u, a) },
    insertRunsIfMissing: async (runs) => { for (const r of runs) if (!mem.runs.has(r.id)) mem.runs.set(r.id, r) },
    existingRunIds: async (_c, ids) => new Set(ids.filter((i) => mem.runs.has(i))),
    upsertHealth: async (days) => { for (const d of days) mem.health.set(d.id, d) },
    writeLink: async (l) => { mem.links.set(l.clientId, l) },
    coachIds: async () => [COACH],
    firstName: async () => 'Léa',
    notify: async (userId, n) => { mem.notifs.push({ userId, n }) },
    secret: SECRET,
    oauth: { clientId: 'cid', clientSecret: 'csecret', redirectUri: 'https://x.supabase.co/functions/v1/google-health-callback' },
    appUrl: 'https://mind.example/',
    fetch: g.fetch,
    now: () => clock.now,
  }
  return { g, mem, deps, clock }
}

async function linked(s: ReturnType<typeof setup>, accessExp = NOW + 3600_000): Promise<GoogleIntegration> {
  const i: GoogleIntegration = { userId: CLIENT, healthUserId: 'HU-42', refreshEnc: await encryptSecret('RT-1', SECRET), accessEnc: await encryptSecret('AT-1', SECRET), accessExp, scopes: [SCOPES.activity, SCOPES.sleep, SCOPES.metrics], status: 'liee' }
  s.mem.integrations.set(CLIENT, i)
  return i
}

/** Va jusqu'au retour Google comme le ferait le navigateur : URL d'autorisation → state → callback. */
async function connect(s: ReturnType<typeof setup>, params: Record<string, string> = { code: 'CODE' }) {
  const r = await handleLink(s.deps, 'jwt-client', { action: 'connect', returnPath: '/app/profile' })
  const url = new URL(r.body.redirectUrl as string)
  return handleCallback(s.deps, { state: url.searchParams.get('state')!, ...params })
}

// ---------------------------------------------------------------- lecteurs

describe('lecture des réponses Google Health', () => {
  it('pas par jour civil', () => {
    expect(parseStepRollup(STEPS)).toEqual([{ date: '2026-11-30', steps: 8430 }, { date: '2026-12-01', steps: 1200 }])
  })
  it('sommeil : date du réveil, phases, siestes ignorées, pas de score inventé', () => {
    expect(parseSleepPoints(SLEEP_POINTS)).toEqual([{ date: '2026-12-01', sleepMinutes: 407, sleepPhases: { deepMin: 114, lightMin: 198, remMin: 94, awakeMin: 56 } }])
  })
  it('sortie : heure locale, km, temps actif, FC moyenne, dénivelé, km par km', () => {
    const x = parseExercise(RUN_POINT)!
    expect(x.data).toMatchObject({ externalId: 'google:ex123', startAt: '2026-11-30T08:30:00', km: 6, seconds: 1800, avgPaceSec: 300, avgHr: 152, elevationGain: 42, activityType: 'route' })
    expect(x.data.splits).toEqual([{ km: 1, seconds: 300, avgPaceSec: 300, avgHr: 145 }, { km: 1, seconds: 300, avgPaceSec: 300, avgHr: undefined }])
  })
  it('types d\'activité, y compris une valeur inconnue', () => {
    expect(['RUNNING', 'TRAIL_RUN', 'TREADMILL', 'WALKING', 'BIKING', 'STRENGTH_TRAINING', 'SURFING'].map(typeFromExercise)).toEqual(['route', 'trail', 'tapis', 'marche', 'velo', 'muscu', 'autre'])
  })
  it('date civile', () => { expect(civilToLocal(civil(2026, 3, 4, 7, 5))).toBe('2026-03-04T07:05:00') })
})

// ---------------------------------------------------------------- liaison

describe('liaison Google Health', () => {
  it('aucune autorisation du coach nécessaire : le client lie son compte directement', async () => {
    const s = setup({ allowed: false })
    const r = await handleLink(s.deps, 'jwt-client', { action: 'connect' })
    expect(r.status).toBe(200)
    expect((await connect(s)).result).toBe('ok')
  })
  it('seul le coach peut autoriser, et le statut est écrit pour l\'app', async () => {
    const s = setup({ allowed: false })
    expect((await handleLink(s.deps, 'jwt-client', { action: 'allow', clientId: CLIENT, allowed: true })).status).toBe(403)
    expect((await handleLink(s.deps, 'jwt-coach', { action: 'allow', clientId: CLIENT, allowed: true })).status).toBe(200)
    expect(s.mem.allowed.get(CLIENT)).toBe(true)
    expect(s.mem.links.get(CLIENT)).toMatchObject({ allowed: true, state: 'non_liee' })
  })
  it('adresse Google : lecture seule, accès hors ligne, PKCE', async () => {
    const s = setup()
    const r = await handleLink(s.deps, 'jwt-client', { action: 'connect', returnPath: '/app/profile' })
    const q = new URL(r.body.redirectUrl as string).searchParams
    expect(q.get('access_type')).toBe('offline')
    expect(q.get('code_challenge_method')).toBe('S256')
    expect(q.get('scope')!.split(' ').every((x) => x.endsWith('.readonly'))).toBe(true)
  })
  it('un clic : jetons chiffrés, première synchro, retour dans l\'app', async () => {
    const s = setup()
    const out = await connect(s)
    expect(out).toEqual({ redirect: 'https://mind.example/?google=ok#/app/profile', result: 'ok' })
    const i = s.mem.integrations.get(CLIENT)!
    expect(i.healthUserId).toBe('HU-42')
    expect(i.refreshEnc).not.toContain('RT-1')
    expect(await decryptSecret(i.refreshEnc, SECRET)).toBe('RT-1')
    // la course est importée avec sa FC ; la marche ne l'est pas (comme Garmin)
    const runs = [...s.mem.runs.values()]
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({ id: 'ir-google-ex123', source: 'google', status: 'a_rattacher', clientId: CLIENT, maxHr: 171, avgHr: 152 })
    expect(runs[0].hrSeries!.length).toBeGreaterThan(3)
    expect(s.mem.health.get(`${CLIENT}-2026-12-01`)).toMatchObject({ steps: 1200, sleepMinutes: 407 })
    expect(s.mem.health.get(`${CLIENT}-2026-11-30`)).toMatchObject({ steps: 8430 })
    expect(s.mem.links.get(CLIENT)).toMatchObject({ state: 'liee', allowed: true })
  })
  it('annulation sur l\'écran Google, cases décochées, compte sans profil, state falsifié', async () => {
    expect((await connect(setup(), { error: 'access_denied' })).result).toBe('refus')
    const s2 = setup(); s2.g.scope = SCOPES.activity
    expect((await connect(s2)).result).toBe('portees')
    expect(s2.mem.integrations.size).toBe(0)
    const s3 = setup(); s3.g.identityReason = 'ACCOUNT_NOT_LINKED'
    expect((await connect(s3)).result).toBe('compte')
    const s4 = setup()
    expect((await handleCallback(s4.deps, { state: 'faux.state', code: 'CODE' })).result).toBe('erreur')
  })
  it('le state expire et ne renvoie jamais vers une autre adresse', async () => {
    const st = await signState(CLIENT, '//evil.com', SECRET, NOW)
    expect(await verifyState(st, SECRET, NOW)).toEqual({ userId: CLIENT, returnPath: '/' })
    expect(await verifyState(st, SECRET, NOW + 16 * 60_000)).toBeNull()
  })
  it('délier : accès révoqué chez Google et jetons effacés', async () => {
    const s = setup()
    await linked(s)
    expect((await handleLink(s.deps, 'jwt-client', { action: 'unlink' })).status).toBe(200)
    expect(s.mem.integrations.size).toBe(0)
    expect(s.g.calls.some((c) => c.url.includes('/revoke'))).toBe(true)
    expect(s.mem.links.get(CLIENT)?.state).toBe('non_liee')
  })
})

// ---------------------------------------------------------------- synchro

describe('synchro Google Health', () => {
  it('jeton d\'accès expiré : rafraîchi puis réutilisé', async () => {
    const s = setup()
    await linked(s, NOW - 1000)
    const r = await syncUser(s.deps, s.mem.integrations.get(CLIENT)!)
    expect(r.state).toBe('liee')
    expect(s.g.refreshed).toBe(1)
    expect(await decryptSecret(s.mem.integrations.get(CLIENT)!.accessEnc!, SECRET)).toBe('AT-R1')
  })
  it('accès retiré chez Google : à reconnecter, client et coach prévenus', async () => {
    const s = setup()
    await linked(s, NOW - 1000)
    s.g.refreshStatus = 400
    const r = await syncUser(s.deps, s.mem.integrations.get(CLIENT)!)
    expect(r.state).toBe('a_renouveler')
    expect(s.mem.links.get(CLIENT)?.state).toBe('a_renouveler')
    expect(s.mem.notifs.map((n) => n.userId).sort()).toEqual([CLIENT, COACH].sort())
  })
  it('Google nous freine (429) : rien de cassé, nouvel essai plus tard', async () => {
    const s = setup()
    await linked(s)
    s.g.dataStatus = 429
    expect((await syncUser(s.deps, s.mem.integrations.get(CLIENT)!)).state).toBe('reessai')
    expect(s.mem.integrations.get(CLIENT)!.status).toBe('liee')
  })
  it('une sortie déjà reçue n\'est jamais réécrite (le client a pu la rattacher)', async () => {
    const s = setup()
    await linked(s)
    await syncUser(s.deps, s.mem.integrations.get(CLIENT)!)
    s.mem.runs.get('ir-google-ex123')!.status = 'rattachee'
    const r = await syncUser(s.deps, s.mem.integrations.get(CLIENT)!)
    expect(r.imported).toBe(0)
    expect(s.mem.runs.get('ir-google-ex123')!.status).toBe('rattachee')
  })
  it('FC refusée sur l\'écran Google : la sortie arrive quand même, sans série', async () => {
    const s = setup()
    const i = await linked(s)
    s.mem.integrations.set(CLIENT, { ...i, scopes: [SCOPES.activity, SCOPES.sleep] })
    await syncUser(s.deps, s.mem.integrations.get(CLIENT)!)
    expect(s.mem.runs.get('ir-google-ex123')).toMatchObject({ avgHr: 152 })
    expect(s.mem.runs.get('ir-google-ex123')!.hrSeries).toBeUndefined()
    expect(s.g.calls.some((c) => c.url.includes('heart-rate'))).toBe(false)
  })
  it('ouverture de l\'app : au plus une synchro par minute ; tâche planifiée : tous les comptes', async () => {
    const s = setup()
    await linked(s)
    expect((await handleSync(s.deps, 'jwt-client', 'open')).body.state).toBe('liee')
    expect((await handleSync(s.deps, 'jwt-client', 'open')).body.skipped).toBe(true)
    expect((await syncAll(s.deps)).users).toBe(1)
  })
})

// ---------------------------------------------------------------- webhooks

describe('notifications Google (webhook)', () => {
  const HOOK = 'Bearer hook-secret'
  it('vérification de l\'adresse : 200 avec le secret, 401 sans', async () => {
    const s = setup()
    expect((await handleWebhook(s.deps, HOOK, { authorization: HOOK, body: { type: 'verification' } })).status).toBe(200)
    expect((await handleWebhook(s.deps, HOOK, { body: { type: 'verification' } })).status).toBe(401)
  })
  it('nouvelle sortie : synchro immédiate du bon compte, même juste après une synchro de pas', async () => {
    const s = setup()
    await linked(s)
    s.mem.integrations.set(CLIENT, { ...s.mem.integrations.get(CLIENT)!, lastSync: new Date(NOW - 10_000).toISOString() })
    const body = [
      { data: { healthUserId: 'HU-42', dataType: 'steps', operation: 'UPSERT' } },
      { data: { healthUserId: 'HU-42', dataType: 'exercise', operation: 'UPSERT' } },
      { data: { healthUserId: 'INCONNU', dataType: 'sleep' } },
    ]
    const out = await handleWebhook(s.deps, HOOK, { authorization: HOOK, body })
    expect(out).toEqual({ status: 204, targets: [{ userId: CLIENT, urgent: true }] })
    expect(await syncFromWebhook(s.deps, out.targets[0])).toMatchObject({ state: 'liee', imported: 1 })
    // des pas seuls juste après : on attend la minute
    expect(await syncFromWebhook(s.deps, { userId: CLIENT, urgent: false })).toBeNull()
  })
  it('réception (peut tourner aux États-Unis) : contrôle du secret seulement, rien lu en base, notification passée telle quelle', () => {
    const body = [{ data: { healthUserId: 'HU-42', dataType: 'exercise' } }]
    expect(webhookAck(HOOK, { authorization: HOOK, body })).toEqual({ status: 204, notifications: body })
    expect(webhookAck(HOOK, { authorization: 'Bearer faux', body })).toEqual({ status: 401, notifications: null })
    expect(webhookAck(HOOK, { authorization: HOOK, body: { type: 'verification' } })).toEqual({ status: 200, notifications: null })
  })
})

describe('pas d\'IA', () => {
  it('les sorties Google ne partent jamais vers Claude', () => {
    const out = stripWatchData({ runs: [{ source: 'google', km: 5 }, { source: 'manuel', km: 3 }], googleLinks: [{}] })
    expect(out).toEqual({ runs: [{ source: 'manuel', km: 3 }] })
  })
})
