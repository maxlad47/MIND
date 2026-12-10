// Clé personnelle Garmin : chiffrement, liaison, synchro incrémentale, rappels, 401, 429 — avec des réponses Garmin simulées.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { decryptSecret, encryptSecret } from './crypto'
import { FIRST_SYNC_DAYS, handleLink, handleSync, syncAll, syncUser, type Deps, type Integration, type Notif } from './handlers'
import { BASE_URL, TOKEN_PATH, fieldsOf, jwtExp, parseActivityList, parseDailySummaries, parseSleep, parseSteps, sportsByDay, typeFromKey, type Fetch } from './personal'
import type { GarminLink, HealthDay, ImportedRun } from './types'
import { stripWatchData } from './ai-filter'

const ZIP = new Uint8Array(readFileSync(new URL('../../scripts/fixtures/sortie-5km.zip', import.meta.url)))
const SECRET = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 1)))
const KEY = 'GARMIN-PERSONAL-KEY-ABCDEF123456'
const NOW = Date.parse('2026-11-23T10:00:00Z')

const b64url = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')
const jwt = (expSec: number) => `${b64url({ alg: 'none' })}.${b64url({ exp: expSec })}.sig`

// ---------------------------------------------------------------- faux Garmin

interface Garmin {
  calls: { method: string; url: string; auth?: string }[]
  tokenStatus: number
  dataStatus: number | ((url: string) => number)
  validKey: string
  activities: { activityId: number; activityType: { typeKey: string }; startTimeLocal: string }[]
  fetch: Fetch
  tokens: number
}
function fakeGarmin(): Garmin {
  const g: Garmin = {
    calls: [], tokenStatus: 200, dataStatus: 200, validKey: KEY, tokens: 0,
    activities: [{ activityId: 12345678901, activityType: { typeKey: 'running' }, startTimeLocal: '2026-11-22 08:30:00' }],
    fetch: async (url, init) => {
      const auth = init?.headers?.Authorization
      g.calls.push({ method: init?.method ?? 'GET', url: url.replace(BASE_URL, ''), auth })
      const res = (status: number, body: unknown, bin?: Uint8Array) => ({
        ok: status >= 200 && status < 300, status,
        text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
        json: async () => body,
        arrayBuffer: async () => (bin ?? new Uint8Array()).slice().buffer as ArrayBuffer,
      })
      const path = url.replace(BASE_URL, '')
      if (path === TOKEN_PATH) {
        if (g.tokenStatus !== 200) return res(g.tokenStatus, '')
        if (auth !== `ApiKey ${g.validKey}`) return res(401, '')
        g.tokens++
        return res(200, jwt(Math.floor(NOW / 1000) + 24 * 3600 + g.tokens))
      }
      if (!auth?.startsWith('Bearer ')) return res(401, '')
      const st = typeof g.dataStatus === 'function' ? g.dataStatus(path) : g.dataStatus
      if (st !== 200) return res(st, '')
      if (path.startsWith('/activitylist-service/activities/search/activities')) return res(200, g.activities)
      if (path.startsWith('/download-service/files/activity/')) return res(200, '', ZIP)
      if (path.startsWith('/usersummary-service/stats/steps/daily/')) return res(200, [{ calendarDate: '2026-11-22', totalSteps: 8412 }, { calendarDate: '2026-11-23', totalSteps: 1200 }])
      if (path.startsWith('/sleep-service/sleep/dailySleepSummariesByDate')) return res(200, [{ calendarDate: '2026-11-23', sleepTimeSeconds: 25500, deepSleepSeconds: 5400, lightSleepSeconds: 14400, remSleepSeconds: 5700, sleepScores: { overall: { value: 81 } } }])
      return res(404, '')
    },
  }
  return g
}

// ---------------------------------------------------------------- fausse base

interface Mem {
  integrations: Map<string, Integration>
  allowed: Map<string, boolean>
  runs: Map<string, ImportedRun>
  health: Map<string, HealthDay>
  links: Map<string, GarminLink>
  notifs: { userId: string; n: Notif }[]
}
function fakeDeps(g: Garmin, role: 'coach' | 'client' = 'client', now = () => NOW) {
  const mem: Mem = { integrations: new Map(), allowed: new Map(), runs: new Map(), health: new Map(), links: new Map(), notifs: [] }
  const deps: Deps = {
    userFromJwt: async (j) => (j === 'jwt-user' ? { id: 'u1', role } : j === 'jwt-coach' ? { id: 'coach', role: 'coach' } : null),
    getIntegration: async (id) => mem.integrations.get(id) ?? null,
    saveIntegration: async (i) => { mem.integrations.set(i.userId, structuredClone(i)) },
    deleteIntegration: async (id) => { mem.integrations.delete(id) },
    deleteGarminData: async (id) => {
      for (const [k, r] of mem.runs) if (r.clientId === id && r.source === 'garmin') mem.runs.delete(k)
      for (const [k, h] of mem.health) if (h.clientId === id) mem.health.delete(k)
    },
    listIntegrations: async () => [...mem.integrations.values()].map((x) => structuredClone(x)),
    isAllowed: async (id) => mem.allowed.get(id) ?? false,
    setAllowed: async (id, a) => { mem.allowed.set(id, a) },
    insertRunsIfMissing: async (runs) => { for (const r of runs) if (!mem.runs.has(r.id)) mem.runs.set(r.id, structuredClone(r)) },
    existingRunIds: async (_c, ids) => new Set(ids.filter((id) => mem.runs.has(id))),
    upsertHealth: async (days) => { for (const d of days) mem.health.set(d.id, d) },
    writeLink: async (l) => { mem.links.set(l.clientId, l) },
    coachIds: async () => ['coach'],
    firstName: async (id) => (id === 'u1' ? 'Léa' : 'Max'),
    notify: async (userId, n) => { if (!mem.notifs.some((x) => x.userId === userId && x.n.id === n.id)) mem.notifs.push({ userId, n }) },
    secret: SECRET, fetch: g.fetch, now,
  }
  return { deps, mem }
}
const link = (deps: Deps, key = KEY, days?: number) => handleLink(deps, 'jwt-user', { action: 'link', apiKey: key, durationDays: days })
const listCalls = (g: Garmin) => g.calls.filter((c) => c.url.startsWith('/activitylist-service'))
const qs = (url: string, k: string) => new URL('http://x' + url).searchParams.get(k)

describe('chiffrement de la clé', () => {
  it('chiffre puis déchiffre, avec un IV différent à chaque fois', async () => {
    const a = await encryptSecret(KEY, SECRET), b = await encryptSecret(KEY, SECRET)
    expect(a).not.toBe(b)
    expect(a).not.toContain(KEY)
    expect(await decryptSecret(a, SECRET)).toBe(KEY)
    expect(await decryptSecret(b, SECRET)).toBe(KEY)
  })
  it('refuse un mauvais secret, une valeur altérée ou un secret de mauvaise taille', async () => {
    const a = await encryptSecret(KEY, SECRET)
    const other = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)))
    await expect(decryptSecret(a, other)).rejects.toBeDefined()
    const [v, iv, ct] = a.split('.')
    await expect(decryptSecret(`${v}.${iv}.${ct.slice(0, -4)}AAAA`, SECRET)).rejects.toBeDefined()
    await expect(decryptSecret('nimportequoi', SECRET)).rejects.toBeDefined()
    await expect(encryptSecret(KEY, btoa('trop court'))).rejects.toThrow(/32 octets/)
  })
})

describe('liaison', () => {
  it('clé invalide refusée, rien n\'est enregistré', async () => {
    const g = fakeGarmin()
    const { deps, mem } = fakeDeps(g)
    mem.allowed.set('u1', true)
    const r = await link(deps, 'MAUVAISE-CLE-123456')
    expect(r.status).toBe(400)
    expect(r.body.error).toBe('invalid_key')
    expect(mem.integrations.size).toBe(0)
    expect(mem.links.size).toBe(0)
    expect((await link(deps, 'x y')).body.error).toBe('invalid_key')
    expect((await link(deps, 'court')).status).toBe(400)
  })

  it('clé collée depuis un téléphone avec des caractères invisibles : nettoyée, puis acceptée', async () => {
    const g = fakeGarmin()
    const { deps, mem } = fakeDeps(g)
    const r = await link(deps, `​ ${KEY.slice(0, 10)} ${KEY.slice(10)}﻿\n`)
    expect(r.status).toBe(200)
    expect(g.calls[0].auth).toBe(`ApiKey ${KEY}`)
    expect(mem.integrations.get('u1')!.status).toBe('liee')
    expect((await link(deps, `${KEY}é`)).body.error).toBe('invalid_key') // autre caractère non ASCII : refusé proprement
  })

  it('aucune autorisation du coach nécessaire : le client lie sa clé directement', async () => {
    const g = fakeGarmin()
    const { deps, mem } = fakeDeps(g)
    const r = await link(deps)
    expect(r.status).toBe(200)
    expect(mem.integrations.size).toBe(1)
  })

  it('non connecté : 401', async () => {
    const { deps } = fakeDeps(fakeGarmin())
    expect((await handleLink(deps, undefined, { action: 'link', apiKey: KEY })).status).toBe(401)
    expect((await handleLink(deps, 'jwt-inconnu', { action: 'link', apiKey: KEY })).status).toBe(401)
  })

  it('le coach autorise un client ; un client ne peut pas s\'autoriser lui-même', async () => {
    const { deps, mem } = fakeDeps(fakeGarmin())
    const self = await handleLink(deps, 'jwt-user', { action: 'allow', clientId: 'u1', allowed: true })
    expect(self.status).toBe(403)
    expect(mem.allowed.get('u1')).toBeUndefined()
    expect((await handleLink(deps, 'jwt-coach', { action: 'allow', clientId: 'u1', allowed: true })).status).toBe(200)
    expect(mem.allowed.get('u1')).toBe(true)
    expect(mem.links.get('u1')).toMatchObject({ allowed: true, state: 'non_liee' })
    expect((await link(deps)).status).toBe(200)
  })

  it('le compte coach y a toujours droit', async () => {
    const g = fakeGarmin()
    const { deps } = fakeDeps(g, 'coach')
    expect((await link(deps)).status).toBe(200)
  })

  it('clé valide : chiffrée, jamais en clair, statut sans secret, expiration calculée, première synchro tout de suite', async () => {
    const g = fakeGarmin()
    const { deps, mem } = fakeDeps(g)
    mem.allowed.set('u1', true)
    const r = await link(deps, KEY, 365)
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ expiresAt: '2027-11-23', state: 'liee', imported: 1 })
    const i = mem.integrations.get('u1')!
    expect(i.keyEnc).not.toContain(KEY)
    expect(await decryptSecret(i.keyEnc, SECRET)).toBe(KEY)
    expect(i.tokenEnc).toBeDefined()
    // aucune trace de la clé dans le statut, les activités, la santé ni la réponse
    const everything = JSON.stringify([...mem.links.values(), [...mem.runs.values()], [...mem.health.values()], r.body, mem.notifs])
    expect(everything).not.toContain(KEY)
    expect(mem.links.get('u1')).toMatchObject({ state: 'liee', expiresAt: '2027-11-23', allowed: true })
    expect(Object.keys(mem.links.get('u1')!)).not.toContain('keyEnc')
    // durée choisie : 30, 90, 180 jours ; valeur absurde → 1 an
    mem.integrations.clear()
    await link(deps, KEY, 90)
    expect(mem.integrations.get('u1')!.expiresAt).toBe('2027-02-21')
    mem.integrations.clear()
    await link(deps, KEY, 7)
    expect(mem.integrations.get('u1')!.expiresAt).toBe('2027-11-23')
  })

  it('délier : la clé et les données reçues de Garmin disparaissent du serveur', async () => {
    const g = fakeGarmin()
    const { deps, mem } = fakeDeps(g)
    mem.allowed.set('u1', true)
    await link(deps)
    const run = (id: string, source: ImportedRun['source'], clientId = 'u1') => ({ id, clientId, source, externalId: id, startAt: '2026-11-20T08:00:00', km: 10, seconds: 3000, avgPaceSec: 300, activityType: 'route', status: 'rattachee' }) as ImportedRun
    mem.runs.set('g1', run('g1', 'garmin')); mem.runs.set('f1', run('f1', 'fit')); mem.runs.set('o1', run('o1', 'garmin', 'u2'))
    mem.health.set('u1-2026-11-20', { id: 'u1-2026-11-20', clientId: 'u1', date: '2026-11-20', steps: 9000 })
    expect((await handleLink(deps, 'jwt-user', { action: 'unlink' })).status).toBe(200)
    expect(mem.integrations.size).toBe(0)
    expect([...mem.runs.keys()].sort()).toEqual(['f1', 'o1']) // le .fit importé à la main et les données des autres restent
    expect(mem.health.size).toBe(0)
    expect(mem.links.get('u1')!.state).toBe('non_liee')
  })

  it('Garmin en panne pendant la liaison : message clair, rien d\'enregistré', async () => {
    const g = fakeGarmin(); g.tokenStatus = 503
    const { deps, mem } = fakeDeps(g)
    mem.allowed.set('u1', true)
    const r = await link(deps)
    expect(r.status).toBe(503)
    expect(mem.integrations.size).toBe(0)
  })
})

describe('synchronisation', () => {
  const linked = async (g: Garmin, now = () => NOW) => {
    const env = fakeDeps(g, 'client', now)
    env.mem.allowed.set('u1', true)
    await link(env.deps)
    return env
  }

  it('première synchro : 14 derniers jours, activité complète (tours, km par km, FC), jeton demandé avec « ApiKey », données avec « Bearer »', async () => {
    const g = fakeGarmin()
    const { mem } = await linked(g)
    const list = listCalls(g)[0]
    expect(qs(list.url, 'startDate')).toBe('2026-11-08') // 15 jours : historique de santé (« selon ma dépense ») ; les courses, elles, sur 14 jours
    expect(qs(list.url, 'endDate')).toBe('2026-11-24') // demain : Garmin date en heure locale, `today` est en UTC
    expect(FIRST_SYNC_DAYS).toBe(14)
    const tok = g.calls.find((c) => c.url === TOKEN_PATH)!
    expect(tok).toMatchObject({ method: 'POST', auth: `ApiKey ${KEY}` })
    expect(list.auth!.startsWith('Bearer ')).toBe(true)
    const run = [...mem.runs.values()][0]
    expect(run).toMatchObject({
      id: 'ir-garmin-12345678901', clientId: 'u1', source: 'garmin', externalId: 'garmin:12345678901', status: 'a_rattacher', activityType: 'route', km: 5, seconds: 1630, startAt: '2026-11-22T08:30:00', avgHr: 150,
    })
    expect(run.laps).toHaveLength(5)
    expect(run.splits).toHaveLength(5)
    expect(run.hrSeries!.length).toBeGreaterThan(100)
  })

  it('santé du jour : pas et sommeil', async () => {
    const g = fakeGarmin()
    const { mem } = await linked(g)
    expect(mem.health.get('u1-2026-11-22')).toMatchObject({ steps: 8412, clientId: 'u1' })
    expect(mem.health.get('u1-2026-11-23')).toMatchObject({ steps: 1200, sleepMinutes: 425, sleepScore: 81, sleepPhases: { deepMin: 90, lightMin: 240, remMin: 95 } })
  })

  it('synchro incrémentale : depuis la dernière synchro, sans doublon, sans retélécharger', async () => {
    const g = fakeGarmin()
    let t = NOW
    const { deps, mem } = await linked(g, () => t)
    t += 30 * 60 * 1000
    g.activities.push({ activityId: 777, activityType: { typeKey: 'running' }, startTimeLocal: '2026-11-23 07:00:00' })
    g.activities.push({ activityId: 555, activityType: { typeKey: 'running' }, startTimeLocal: '2026-11-15 07:00:00' }) // vieille sortie jamais reçue
    g.calls.length = 0
    const r = await syncUser(deps, mem.integrations.get('u1')!)
    expect(r).toMatchObject({ state: 'liee', imported: 1 })
    expect(qs(listCalls(g)[0].url, 'startDate')).toBe('2026-11-08') // liste sur 15 jours pour la santé…
    expect(g.calls.filter((c) => c.url.includes('/activity/555'))).toHaveLength(0) // …mais les courses seulement depuis 2 jours (veille de la dernière synchro sinon)
    expect(g.calls.filter((c) => c.url.startsWith('/download-service'))).toHaveLength(1) // seulement la nouvelle
    expect(g.calls.filter((c) => c.url.includes('/12345678901'))).toHaveLength(0)
    expect(mem.runs.size).toBe(2)
    // relancer : rien de nouveau
    t += 30 * 60 * 1000
    g.calls.length = 0
    expect((await syncUser(deps, mem.integrations.get('u1')!)).imported).toBe(0)
    expect(mem.runs.size).toBe(2)
    expect(g.calls.filter((c) => c.url.startsWith('/download-service'))).toHaveLength(0)
  })

  it('une activité déjà rattachée par le client n\'est jamais écrasée', async () => {
    const g = fakeGarmin()
    const { deps, mem } = await linked(g)
    const r = mem.runs.get('ir-garmin-12345678901')!
    r.status = 'rattachee'; r.matchedSessionId = 's1'
    await deps.insertRunsIfMissing([{ ...r, status: 'a_rattacher', matchedSessionId: undefined }])
    expect(mem.runs.get('ir-garmin-12345678901')).toMatchObject({ status: 'rattachee', matchedSessionId: 's1' })
  })

  it('vélo : pas téléchargé, pas écrit ; type inconnu : lu dans le .fit', async () => {
    const g = fakeGarmin()
    g.activities = [
      { activityId: 1, activityType: { typeKey: 'cycling' }, startTimeLocal: '2026-11-22 10:00:00' },
      { activityId: 2, activityType: { typeKey: 'lap_swimming' }, startTimeLocal: '2026-11-22 11:00:00' },
      { activityId: 3, activityType: { typeKey: 'treadmill_running' }, startTimeLocal: '2026-11-22 12:00:00' },
    ]
    const { mem } = await linked(g)
    expect([...mem.runs.keys()]).toEqual(['ir-garmin-3'])
    expect(g.calls.filter((c) => c.url.startsWith('/download-service'))).toHaveLength(1)
    expect(mem.runs.get('ir-garmin-3')!.activityType).toBe('tapis')
  })

  it('429 : arrêt immédiat pour ce compte, pas de nouvelle tentative, dernière synchro inchangée', async () => {
    const g = fakeGarmin()
    const { deps, mem } = await linked(g)
    const before = mem.integrations.get('u1')!.lastSync
    g.activities.push({ activityId: 888, activityType: { typeKey: 'running' }, startTimeLocal: '2026-11-23 07:00:00' })
    g.dataStatus = 429
    g.calls.length = 0
    const r = await syncUser(deps, { ...mem.integrations.get('u1')!, lastSync: new Date(NOW - 3600_000).toISOString() })
    expect(r.state).toBe('reessai')
    expect(g.calls.filter((c) => c.url !== TOKEN_PATH)).toHaveLength(1) // une seule requête, aucune boucle
    expect(mem.integrations.get('u1')!.lastSync).toBe(before)
    expect(mem.integrations.get('u1')!.status).toBe('liee')
    // une erreur serveur aussi
    g.dataStatus = 503; g.calls.length = 0
    expect((await syncUser(deps, mem.integrations.get('u1')!)).state).toBe('reessai')
    expect(g.calls.filter((c) => c.url !== TOKEN_PATH)).toHaveLength(1)
    // au tour suivant, ça repart
    g.dataStatus = 200
    expect((await syncUser(deps, mem.integrations.get('u1')!)).state).toBe('liee')
    expect(mem.runs.has('ir-garmin-888')).toBe(true)
  })

  it('jeton refusé en 403 ou 400 (clé expirée) : clé à renouveler, pas « Garmin est lent » pour toujours', async () => {
    for (const status of [400, 403]) {
      const g = fakeGarmin()
      const { deps, mem } = await linked(g)
      g.tokenStatus = status
      const r = await syncUser(deps, { ...mem.integrations.get('u1')!, tokenEnc: undefined, tokenExp: undefined })
      expect(r.state).toBe('a_renouveler')
      expect(mem.links.get('u1')!.state).toBe('a_renouveler')
    }
  })

  it('jeton en 429 : la raison et le prochain essai sont écrits sur la liaison', async () => {
    const g = fakeGarmin()
    const { deps, mem } = await linked(g)
    g.tokenStatus = 429
    const r = await syncUser(deps, { ...mem.integrations.get('u1')!, tokenEnc: undefined, tokenExp: undefined })
    expect(r.state).toBe('reessai')
    expect(r.message).toContain('429')
    expect(mem.links.get('u1')!.state).toBe('liee')
    expect(mem.links.get('u1')!.message).toContain('429')
    expect(mem.links.get('u1')!.retryAt).toBe(NOW + 60 * 60 * 1000)
    // erreur serveur : pause plus courte
    g.tokenStatus = 503
    await syncUser(deps, { ...mem.integrations.get('u1')!, tokenEnc: undefined, tokenExp: undefined })
    expect(mem.links.get('u1')!.retryAt).toBe(NOW + 15 * 60 * 1000)
    // de retour : plus de pause ni de message
    g.tokenStatus = 200
    expect((await syncUser(deps, mem.integrations.get('u1')!)).state).toBe('liee')
    expect(mem.links.get('u1')!.retryAt).toBeUndefined()
    expect(mem.links.get('u1')!.message).toBeUndefined()
  })

  it('429 au milieu : ce qui est déjà écrit reste, le reste attend le tour suivant', async () => {
    const g = fakeGarmin()
    g.activities = [1, 2, 3].map((n) => ({ activityId: n, activityType: { typeKey: 'running' }, startTimeLocal: '2026-11-22 08:00:00' }))
    g.dataStatus = (url) => (url.includes('/download-service/files/activity/2') ? 429 : 200)
    const { deps, mem } = await linked(g)
    expect([...mem.runs.keys()]).toEqual(['ir-garmin-1'])
    g.dataStatus = 200
    await syncUser(deps, mem.integrations.get('u1')!)
    expect([...mem.runs.keys()].sort()).toEqual(['ir-garmin-1', 'ir-garmin-2', 'ir-garmin-3'])
  })

  it('fichier pas encore prêt juste après la sortie (404, erreur serveur, ZIP vide) : la synchro continue, la sortie arrive au tour suivant', async () => {
    const g = fakeGarmin()
    let t = NOW
    const { deps, mem } = await linked(g, () => t)
    const healthBefore = mem.health.size
    mem.health.clear()
    g.activities.push(
      { activityId: 41, activityType: { typeKey: 'running' }, startTimeLocal: '2026-11-23 07:00:00' },
      { activityId: 42, activityType: { typeKey: 'running' }, startTimeLocal: '2026-11-23 08:00:00' },
      { activityId: 43, activityType: { typeKey: 'running' }, startTimeLocal: '2026-11-23 09:00:00' },
    )
    const notReady = new Set(['41', '42'])
    g.dataStatus = (url) => (url.endsWith('/activity/41') && notReady.has('41') ? 404 : url.endsWith('/activity/42') && notReady.has('42') ? 503 : 200)
    t += 60_000
    const r = await syncUser(deps, mem.integrations.get('u1')!)
    expect(r).toMatchObject({ state: 'liee', imported: 1, waiting: 2 })
    expect(mem.runs.has('ir-garmin-43')).toBe(true) // la suivante n'est pas bloquée
    expect(mem.runs.has('ir-garmin-41')).toBe(false)
    expect(mem.health.size).toBe(healthBefore) // pas et sommeil passent quand même
    expect(mem.links.get('u1')).toMatchObject({ state: 'liee', waiting: 2, message: expect.stringMatching(/2 sorties vues chez Garmin/) })
    // le fichier est prêt : le tour suivant les récupère, le message disparaît
    notReady.clear()
    t += 60_000
    expect(await syncUser(deps, mem.integrations.get('u1')!)).toMatchObject({ state: 'liee', imported: 2 })
    expect(mem.runs.has('ir-garmin-41') && mem.runs.has('ir-garmin-42')).toBe(true)
    expect(mem.links.get('u1')!.waiting).toBeUndefined()
    expect(mem.links.get('u1')!.message).toBeUndefined()
  })

  it('ZIP vide ou illisible : la sortie attend, rien de cassé n\'est écrit', async () => {
    const g = fakeGarmin()
    const { deps, mem } = await linked(g)
    g.activities.push({ activityId: 51, activityType: { typeKey: 'running' }, startTimeLocal: '2026-11-23 07:00:00' })
    const real = g.fetch
    g.fetch = async (url, init) => {
      const r = await real(url, init)
      return url.endsWith('/activity/51') ? { ...r, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer as ArrayBuffer } : r
    }
    deps.fetch = g.fetch
    const r = await syncUser(deps, mem.integrations.get('u1')!)
    expect(r).toMatchObject({ state: 'liee', waiting: 1 })
    expect(mem.runs.has('ir-garmin-51')).toBe(false)
  })

  it('401 sur les données : nouveau jeton une seule fois, puis ça passe', async () => {
    const g = fakeGarmin()
    const { deps, mem } = await linked(g)
    const tokens = g.tokens
    let first = true
    g.dataStatus = () => { if (first) { first = false; return 401 } return 200 }
    g.activities.push({ activityId: 5, activityType: { typeKey: 'running' }, startTimeLocal: '2026-11-23 07:00:00' })
    const r = await syncUser(deps, mem.integrations.get('u1')!)
    expect(r.state).toBe('liee')
    expect(g.tokens).toBe(tokens + 1)
    expect(mem.runs.has('ir-garmin-5')).toBe(true)
  })

  it('401 sur la clé : « à renouveler », synchro arrêtée, client ET coach prévenus, plus aucun appel', async () => {
    const g = fakeGarmin()
    const { deps, mem } = await linked(g)
    g.validKey = 'AUTRE-CLE-GARMIN-123456' // l'ancienne est invalidée
    g.dataStatus = 401
    const r = await syncUser(deps, mem.integrations.get('u1')!)
    expect(r.state).toBe('a_renouveler')
    expect(mem.integrations.get('u1')!.status).toBe('a_renouveler')
    expect(mem.links.get('u1')).toMatchObject({ state: 'a_renouveler' })
    expect(mem.notifs.some((x) => x.userId === 'u1' && /renouveler/i.test(x.n.title))).toBe(true)
    expect(mem.notifs.some((x) => x.userId === 'coach' && /renouveler/i.test(x.n.title))).toBe(true)
    g.calls.length = 0
    expect((await syncUser(deps, mem.integrations.get('u1')!)).state).toBe('a_renouveler')
    expect(g.calls).toHaveLength(0)
    expect((await syncAll(deps)).users).toBe(0)
    // se relier avec une nouvelle clé relance tout
    const key2 = 'AUTRE-CLE-GARMIN-123456'
    g.dataStatus = 200
    expect((await handleLink(deps, 'jwt-user', { action: 'link', apiKey: key2 })).status).toBe(200)
    expect(mem.integrations.get('u1')!.status).toBe('liee')
  })

  it('clé expirée : « à renouveler » sans même appeler Garmin', async () => {
    const g = fakeGarmin()
    let t = NOW
    const { deps, mem } = await linked(g, () => t)
    t = Date.parse('2027-12-01T10:00:00Z')
    g.calls.length = 0
    expect((await syncUser(deps, mem.integrations.get('u1')!)).state).toBe('a_renouveler')
    expect(g.calls).toHaveLength(0)
    expect(mem.notifs.filter((x) => x.userId === 'u1')).toHaveLength(1)
  })

  it('rappels J-10 puis J-2, une seule fois chacun, au client et au coach', async () => {
    const g = fakeGarmin()
    let t = NOW
    const { deps, mem } = await linked(g, () => t)
    const expires = mem.integrations.get('u1')!.expiresAt // 2027-11-23
    const at = (d: number) => Date.parse(expires + 'T10:00:00Z') - d * 86400000
    t = at(11)
    await syncUser(deps, mem.integrations.get('u1')!)
    expect(mem.notifs).toHaveLength(0)
    t = at(10)
    await syncUser(deps, mem.integrations.get('u1')!)
    const j10 = mem.notifs.filter((x) => x.n.title === 'Ta clé Garmin va expirer')
    expect(j10).toHaveLength(1)
    expect(j10[0].n.body).toBe('Ta clé Garmin expire le 23/11/2027 : crée-en une nouvelle et colle-la ici.')
    expect(mem.notifs.some((x) => x.userId === 'coach' && x.n.title === 'Clé Garmin bientôt expirée')).toBe(true)
    t = at(9); await syncUser(deps, mem.integrations.get('u1')!)
    t = at(5); await syncUser(deps, mem.integrations.get('u1')!)
    expect(mem.notifs.filter((x) => x.userId === 'u1')).toHaveLength(1) // pas de doublon
    t = at(2)
    await syncUser(deps, mem.integrations.get('u1')!)
    expect(mem.notifs.filter((x) => x.userId === 'u1')).toHaveLength(2)
    t = at(1); await syncUser(deps, mem.integrations.get('u1')!)
    expect(mem.notifs.filter((x) => x.userId === 'u1')).toHaveLength(2)
    expect(mem.integrations.get('u1')!.status).toBe('liee')
  })

  it('le jeton est réutilisé tant qu\'il est valide, redemandé quand il reste moins d\'une heure', async () => {
    const g = fakeGarmin()
    let t = NOW
    const { deps, mem } = await linked(g, () => t)
    expect(g.tokens).toBe(1)
    t += 30 * 60 * 1000
    await syncUser(deps, mem.integrations.get('u1')!)
    expect(g.tokens).toBe(1)
    t = NOW + 23.5 * 3600 * 1000
    await syncUser(deps, mem.integrations.get('u1')!)
    expect(g.tokens).toBe(2)
  })

  it('santé indisponible (point d\'accès différent) : les courses passent quand même, message sans bloquer', async () => {
    const g = fakeGarmin()
    g.dataStatus = (url) => (url.startsWith('/sleep-service') ? 404 : 200)
    const { mem } = await linked(g)
    expect(mem.runs.size).toBe(1)
    expect(mem.links.get('u1')).toMatchObject({ state: 'liee', message: expect.stringMatching(/indisponibles/) })
  })

  it('tâche planifiée : tous les comptes, une erreur n\'arrête pas les autres', async () => {
    const g = fakeGarmin()
    const { deps, mem } = await linked(g)
    mem.integrations.set('bad', { ...mem.integrations.get('u1')!, userId: 'bad', keyEnc: 'v1.cassé.cassé' })
    const r = await syncAll(deps)
    expect(r).toMatchObject({ users: 2, failed: 1 })
  })

  it('bouton « Synchroniser » et ouverture de l\'app (au plus 1 fois / minute)', async () => {
    const g = fakeGarmin()
    let t = NOW
    const { deps } = await linked(g, () => t)
    t += 30_000
    expect((await handleSync(deps, 'jwt-user', 'open')).body.skipped).toBe(true)
    expect((await handleSync(deps, 'jwt-user', 'manual')).body.skipped).toBeUndefined()
    t += 61_000
    expect((await handleSync(deps, 'jwt-user', 'open')).body.skipped).toBeUndefined()
    expect((await handleSync(deps, undefined)).status).toBe(401)
    const empty = fakeDeps(fakeGarmin())
    expect((await handleSync(empty.deps, 'jwt-user')).status).toBe(404)
  })

  it('dépense du jour : kcal du résumé quotidien et sports du jour (padel compris) rangés par date, diagnostic sans valeur', async () => {
    const g = fakeGarmin()
    g.activities = [...g.activities, { activityId: 777, activityType: { typeKey: 'padel' }, startTimeLocal: '2026-11-23 18:00:00', calories: 650 } as Garmin['activities'][number]]
    const base = g.fetch
    g.fetch = async (url, init) => url.includes('/usersummary-service/v2/dailysummaries')
      ? { ok: true, status: 200, json: async () => [{ calendarDate: '2026-11-23', totalKilocalories: 3900, activeKilocalories: 1600, bmrKilocalories: 2300 }], text: async () => '', arrayBuffer: async () => new ArrayBuffer(0) }
      : base(url, init)
    const { mem } = await linked(g)
    expect(mem.health.get('u1-2026-11-23')).toMatchObject({ steps: 1200, kcalTotal: 3900, kcalActive: 1600, sportKcal: 650, sports: ['autre'] })
    expect(mem.health.get('u1-2026-11-22')).toMatchObject({ steps: 8412, sports: ['route'] })
    const probe = mem.links.get('u1')!.kcalProbe!
    expect(probe).toMatch(/1 jour\(s\) avec kcal ; champs : calendarDate, totalKilocalories/)
    expect(probe).toMatch(/kcal sur 1\/2/)
    expect(probe).not.toMatch(/3900|1600/)
  })

  it('résumé quotidien absent (404) : pas, sommeil et courses passent, le diagnostic le dit', async () => {
    const g = fakeGarmin()
    const { mem } = await linked(g)
    expect(mem.runs.size).toBe(1)
    expect(mem.health.get('u1-2026-11-22')?.steps).toBe(8412)
    expect(mem.links.get('u1')).toMatchObject({ state: 'liee', kcalProbe: expect.stringMatching(/résumé du jour : HTTP 404/) })
    expect(mem.links.get('u1')!.message).toBeUndefined()
  })
})

describe('lecteurs de réponses Garmin (champs non publiés : lecture tolérante)', () => {
  it('JWT, liste d\'activités, types', () => {
    expect(jwtExp(jwt(1234567890))).toBe(1234567890)
    expect(jwtExp('pas-un-jwt')).toBeUndefined()
    expect(parseActivityList([{ activityId: 1, activityType: { typeKey: 'running' }, startTimeLocal: '2026-11-22 08:30:00' }, { id: 2 }, {}, null])).toEqual([
      { id: '1', typeKey: 'running', startLocal: '2026-11-22T08:30:00' }, { id: '2', typeKey: undefined, startLocal: undefined },
    ])
    expect(parseActivityList({ activities: [{ activityId: 9 }] })).toHaveLength(1)
    expect(parseActivityList('oups')).toEqual([])
    expect(['running', 'trail_running', 'treadmill_running', 'track_running', 'cycling', 'walking', 'strength_training', 'yoga', undefined].map(typeFromKey)).toEqual(['route', 'trail', 'tapis', 'piste', 'velo', 'marche', 'muscu', 'autre', undefined])
  })
  it('pas et sommeil', () => {
    expect(parseSteps([{ calendarDate: '2026-11-22', totalSteps: 100 }, { date: '2026-11-23', steps: 5 }, { calendarDate: 'x' }, null])).toEqual([{ date: '2026-11-22', steps: 100 }, { date: '2026-11-23', steps: 5 }])
    expect(parseSleep([{ calendarDate: '2026-11-23', sleepTimeSeconds: 3600 * 7 }, { calendarDate: '2026-11-24' }])).toEqual([{ date: '2026-11-23', sleepMinutes: 420, sleepScore: undefined, sleepPhases: undefined }])
    expect(parseSleep({ dailySleepDTOs: [{ calendarDate: '2026-11-23', sleepTimeSeconds: 600 }] })).toHaveLength(1)
  })
})

describe('pas d\'IA : aucune donnée de montre vers Claude', () => {
  const payload = {
    weekN: 3, stats: { planned: 4, done: 3, km: 25 },
    importedRuns: [{ id: 'ir-1', km: 10, hrSeries: [{ t: 0, hr: 120 }] }],
    health: [{ steps: 8000, sleepMinutes: 400 }],
    sessions: [
      { id: 's1', runLog: { km: 10, source: 'garmin', rpe: 5, laps: [{ meters: 1000 }] }, title: 'EF' },
      { id: 's2', runLog: { km: 8, source: 'manuel' }, title: 'Footing' },
      { id: 's3', runLog: { km: 8, source: 'fit' } },
    ],
    nested: { avgHr: 150, maxHr: 180, steps: 3, keep: 'ok', list: [{ source: 'garmin', km: 1 }, { source: 'manuel', km: 2 }] },
  }
  it('retire activités, tours, FC, santé, et tout objet venu de la montre', () => {
    const out = JSON.stringify(stripWatchData(payload))
    for (const k of ['importedRuns', 'hrSeries', 'health', 'steps', 'sleepMinutes', 'laps', 'avgHr', 'maxHr', 'garmin', 'fit']) expect(out).not.toContain(k)
    expect(out).toContain('"weekN":3')
    expect(out).toContain('Footing')
    expect(out).toContain('"keep":"ok"')
    expect(out).toContain('"source":"manuel"')
  })
  it('ne modifie pas l\'entrée', () => {
    const copy = structuredClone(payload)
    stripWatchData(payload)
    expect(payload).toEqual(copy)
  })
  it('handleAI applique le filtre avant tout appel (point unique)', async () => {
    const { handleAI } = await import('../ai-core')
    const seen: string[] = []
    const real = globalThis.fetch
    globalThis.fetch = (async (_u: string, init: { body: string }) => { seen.push(init.body); return { ok: true, json: async () => ({ content: [{ type: 'text', text: '{"summary":"ok","suggestions":[]}' }] }) } }) as unknown as typeof fetch
    try {
      const r = await handleAI('weekly', payload, 'sk-test')
      expect(r.status).toBe(200)
      expect(seen).toHaveLength(1)
      for (const k of ['importedRuns', 'hrSeries', 'health', 'sleepMinutes', 'garmin']) expect(seen[0]).not.toContain(k)
      expect(seen[0]).toContain('weekN')
    } finally { globalThis.fetch = real }
  })
})

describe('lecture de la dépense (champs non publiés : lecture tolérante)', () => {
  it('résumé du jour : plusieurs formes possibles, active = totale − repos si absente', () => {
    expect(parseDailySummaries([{ calendarDate: '2026-12-09', totalKilocalories: 3000.4, activeKilocalories: 800 }])).toEqual([{ date: '2026-12-09', kcalTotal: 3000, kcalActive: 800 }])
    expect(parseDailySummaries({ dailySummaries: [{ summaryDate: '2026-12-09T00:00:00', totalKilocalories: 3000, bmrKilocalories: 2100 }] })).toEqual([{ date: '2026-12-09', kcalTotal: 3000, kcalActive: 900 }])
    expect(parseDailySummaries({ calendarDate: '2026-12-09', calories: { total: 2500, active: 400 } })).toEqual([{ date: '2026-12-09', kcalTotal: 2500, kcalActive: 400 }])
    expect(parseDailySummaries([{ calendarDate: '2026-12-09', totalSteps: 9000 }, null, 'x'])).toEqual([])
    expect(parseDailySummaries('oups')).toEqual([])
  })
  it('activités : calories lues, regroupées par jour local', () => {
    const acts = parseActivityList([
      { activityId: 1, activityType: { typeKey: 'padel' }, startTimeLocal: '2026-12-09 18:00:00', calories: 650.6 },
      { activityId: 2, activityType: { typeKey: 'strength_training' }, startTimeLocal: '2026-12-09 07:00:00', calories: 300 },
      { activityId: 3, activityType: { typeKey: 'walking' }, startTimeLocal: '2026-12-08 12:00:00' },
    ])
    expect(acts[0].kcal).toBe(651)
    const days = sportsByDay(acts)
    expect(days.get('2026-12-09')).toEqual({ kcal: 951, types: ['autre', 'muscu'] })
    expect(days.get('2026-12-08')).toEqual({ types: ['marche'] })
  })
  it('diagnostic : noms des champs seulement, objets imbriqués compris', () => {
    expect(fieldsOf([{ a: 1, calories: { total: 3 } }])).toEqual(['a', 'calories', 'calories.total'])
    expect(fieldsOf({ list: [{ b: 2 }] })).toEqual(['b'])
    expect(fieldsOf(null)).toEqual([])
  })
})
