// Accès officiel Starter, avec des réponses Garmin simulées (adresses et formats de la spécification OAuth2 PKCE officielle).
import { describe, expect, it } from 'vitest'
import { decryptSecret, encryptSecret } from './crypto'
import {
  buildAuthorizeUrl, codeChallengeOf, pushGate, pushSecretOf, codeVerifierOf, dailyPatch, handleCallback, handleConnect, handlePush, parsePermissions, parseStarterActivity,
  sameSecret, signState, sleepPatch, STARTER, verifyState, type HealthPatch, type StarterConfig, type StarterDeps, type StarterIntegration,
} from './starter'
import type { GarminLink, ImportedRun } from './types'

const SECRET = btoa(String.fromCharCode(...new Uint8Array(32).fill(3)))
const NOW = Date.parse('2026-12-10T12:00:00Z')
const cfg: StarterConfig = { clientId: 'cid', clientSecret: 'csec', redirectUri: 'https://x.test/functions/v1/garmin-callback', appUrl: 'https://app.test/MIND/', pushSecret: 'push-secret' }

interface Call { url: string; method: string; body?: string; auth?: string }
/** Faux Garmin : répond selon l'adresse ; `routes` peut être remplacé par test. */
function world(routes: Record<string, (c: Call) => { status: number; json?: unknown; bytes?: Uint8Array }> = {}) {
  const calls: Call[] = []
  const starters = new Map<string, StarterIntegration>()
  const links: GarminLink[] = []
  const runs = new Map<string, ImportedRun>()
  const health: HealthPatch[] = []
  const deleted: string[] = [], erased: string[] = [], notes: string[] = []
  const base: Record<string, (c: Call) => { status: number; json?: unknown; bytes?: Uint8Array }> = {
    [STARTER.tokenUrl]: (c) => (new URLSearchParams(c.body).get('grant_type') === 'refresh_token'
      ? { status: 200, json: { access_token: 'AT2', refresh_token: 'RT2', expires_in: 86400, refresh_token_expires_in: 7775998 } }
      : { status: 200, json: { access_token: 'AT-en-clair-7f3a', refresh_token: 'RT-en-clair-9c1e', expires_in: 86400, token_type: 'bearer', refresh_token_expires_in: 7775998, scope: 'PARTNER_READ' } }),
    [`${STARTER.api}/user/id`]: () => ({ status: 200, json: { userId: 'g-1' } }),
    [`${STARTER.api}/user/permissions`]: () => ({ status: 200, json: ['ACTIVITY_EXPORT', 'HEALTH_EXPORT'] }),
    [`${STARTER.api}/user/registration`]: () => ({ status: 204 }),
  }
  const deps: StarterDeps = {
    secret: SECRET, now: () => NOW, sleep: async () => {},
    fetch: async (url, init) => {
      const c = { url, method: init?.method ?? 'GET', body: init?.body, auth: init?.headers?.Authorization }
      calls.push(c)
      const key = url.split('?')[0]
      const r = (routes[key] ?? base[key] ?? (() => ({ status: key.includes('/backfill/') ? 202 : 404 })))(c)
      return { ok: r.status < 300, status: r.status, json: async () => r.json, text: async () => JSON.stringify(r.json ?? ''), arrayBuffer: async () => (r.bytes ?? new Uint8Array()).buffer as ArrayBuffer }
    },
    userFromJwt: async (jwt) => (jwt === 'coach' ? { id: 'coach', role: 'coach' } : jwt ? { id: jwt, role: 'client' } : null),
    getStarter: async (id) => starters.get(id) ?? null,
    saveStarter: async (i) => { starters.set(i.userId, i) },
    userByProviderId: async (gid) => [...starters.values()].find((i) => i.garminUserId === gid)?.userId ?? null,
    mergeHealth: async (p) => { health.push(...p) },
    deleteIntegration: async (id) => { deleted.push(id); starters.delete(id) },
    deleteGarminData: async (id) => { erased.push(id) },
    writeLink: async (l) => { links.push(l) },
    insertRunsIfMissing: async (rs) => { for (const r of rs) if (!runs.has(r.id)) runs.set(r.id, r) },
    existingRunIds: async (_c, ids) => new Set(ids.filter((i) => runs.has(i))),
    notify: async (_u, n) => { notes.push(n.title) },
    getIntegration: async () => null, saveIntegration: async () => {}, listIntegrations: async () => [], isAllowed: async () => true, setAllowed: async () => {},
    upsertHealth: async () => {}, coachIds: async () => [], firstName: async () => 'Max',
  }
  return { deps, calls, starters, links, runs, health, deleted, erased, notes }
}

async function linked(w: ReturnType<typeof world>, userId = 'u1', garminUserId = 'g-1', permissions = ['ACTIVITY_EXPORT', 'HEALTH_EXPORT']) {
  w.starters.set(userId, { userId, garminUserId, permissions, status: 'liee', refreshEnc: await encryptSecret('RT', SECRET), refreshExp: NOW + 80 * 86400000, accessEnc: await encryptSecret('AT', SECRET), accessExp: NOW + 3600000 })
}

describe('OAuth Starter', () => {
  it('state signé, limité dans le temps, chemin de retour sûr', async () => {
    const s = await signState('u1', '/app/profile', SECRET, NOW)
    expect(await verifyState(s, SECRET, NOW)).toEqual({ userId: 'u1', returnPath: '/app/profile' })
    expect(await verifyState(s, SECRET, NOW + 16 * 60000)).toBeNull()
    expect(await verifyState(s, 'autre', NOW)).toBeNull()
    expect(await verifyState(s.replace(/^./, 'x'), SECRET, NOW)).toBeNull()
    expect((await verifyState(await signState('u1', 'https://evil.test', SECRET, NOW), SECRET, NOW))?.returnPath).toBe('/')
  })
  it('adresse d\'autorisation conforme (PKCE S256, vérificateur de 43 caractères)', async () => {
    const url = new URL(await buildAuthorizeUrl(cfg, SECRET, 'u1', '/app/profile', NOW))
    expect(url.origin + url.pathname).toBe('https://connect.garmin.com/oauth2Confirm')
    const state = url.searchParams.get('state')!
    const verifier = await codeVerifierOf(state, SECRET)
    expect(verifier).toMatch(/^[A-Za-z0-9\-._~]{43,128}$/)
    expect(url.searchParams.get('code_challenge')).toBe(await codeChallengeOf(verifier))
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ response_type: 'code', client_id: 'cid', code_challenge_method: 'S256', redirect_uri: cfg.redirectUri })
  })
  it('retour : jetons chiffrés, identifiant Garmin lu, clé personnelle remplacée, rattrapage demandé', async () => {
    const w = world()
    const state = await signState('u1', '/app/profile', SECRET, NOW)
    const out = await handleCallback(w.deps, cfg, { state, code: 'abc' })
    expect(out.redirect).toBe('https://app.test/MIND/?garmin=ok#/app/profile')
    const tokenCall = w.calls.find((c) => c.url === STARTER.tokenUrl)!
    expect(Object.fromEntries(new URLSearchParams(tokenCall.body))).toMatchObject({ grant_type: 'authorization_code', code: 'abc', client_id: 'cid', client_secret: 'csec', redirect_uri: cfg.redirectUri, code_verifier: await codeVerifierOf(state, SECRET) })
    expect(w.calls.find((c) => c.url.endsWith('/user/id'))?.auth).toBe('Bearer AT-en-clair-7f3a')
    const i = w.starters.get('u1')!
    expect(i).toMatchObject({ garminUserId: 'g-1', permissions: ['ACTIVITY_EXPORT', 'HEALTH_EXPORT'], status: 'liee', refreshExp: NOW + 7775998000, accessExp: NOW + (86400 - 600) * 1000 })
    expect(i.refreshEnc).not.toContain('RT-en-clair')
    expect(await decryptSecret(i.refreshEnc, SECRET)).toBe('RT-en-clair-9c1e')
    expect(w.links.at(-1)).toMatchObject({ clientId: 'u1', state: 'liee', via: 'starter' })
    expect(w.calls.some((c) => c.url.includes('/backfill/'))).toBe(false) // pas de permission « données historiques »
  })
  it('retour : rattrapage seulement avec la permission « données historiques »', async () => {
    const w = world({ [`${STARTER.api}/user/permissions`]: () => ({ status: 200, json: ['ACTIVITY_EXPORT', 'HEALTH_EXPORT', 'HISTORICAL_DATA_EXPORT'] }) })
    await handleCallback(w.deps, cfg, { state: await signState('u1', '/', SECRET, NOW), code: 'abc' })
    expect(w.calls.filter((c) => c.url.includes('/backfill/')).map((c) => c.url.split('?')[0].split('/').pop())).toEqual(['dailies', 'sleeps', 'activities'])
  })
  it('retour : Garmin pas encore prêt juste après l\'accord (403) → on réessaie, puis on lie quand même', async () => {
    let n = 0
    const notFound = { status: 403, json: { errorType: 'partner_registration_not_found' } }
    const w = world({ [`${STARTER.api}/user/permissions`]: () => (++n < 3 ? notFound : { status: 200, json: ['ACTIVITY_EXPORT'] }) })
    expect((await handleCallback(w.deps, cfg, { state: await signState('u1', '/', SECRET, NOW), code: 'abc' })).result).toBe('ok')
    expect(n).toBe(3)
    expect(w.starters.get('u1')!.permissions).toEqual(['ACTIVITY_EXPORT'])
    const w2 = world({ [`${STARTER.api}/user/permissions`]: () => notFound })
    expect((await handleCallback(w2.deps, cfg, { state: await signState('u1', '/', SECRET, NOW), code: 'abc' })).result).toBe('ok')
    expect(w2.starters.get('u1')!.permissions).toEqual([])
  })
  it('retour : refus, state faux, export des activités non coché, compte Garmin déjà pris', async () => {
    const w = world({ [`${STARTER.api}/user/permissions`]: () => ({ status: 200, json: ['HEALTH_EXPORT'] }) })
    const state = await signState('u1', '/', SECRET, NOW)
    expect((await handleCallback(w.deps, cfg, { state, error: 'access_denied' })).result).toBe('refus')
    expect((await handleCallback(w.deps, cfg, { state: 'faux.faux', code: 'abc' })).result).toBe('erreur')
    expect((await handleCallback(w.deps, cfg, { state, code: 'abc' })).result).toBe('portees')
    expect(w.calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/user/registration'))).toBe(true)
    expect(w.starters.size).toBe(0)
    const w2 = world()
    await linked(w2, 'autre', 'g-1')
    expect((await handleCallback(w2.deps, cfg, { state, code: 'abc' })).result).toBe('deja')
    expect(w2.starters.get('autre')).toBeDefined()
    const w3 = world({ [STARTER.tokenUrl]: () => ({ status: 400, json: { error: 'invalid_grant' } }) })
    expect((await handleCallback(w3.deps, cfg, { state, code: 'abc' })).result).toBe('erreur')
  })
  it('permissions : tableau, ou tableau dans un objet', () => {
    expect(parsePermissions(['ACTIVITY_EXPORT', 3])).toEqual(['ACTIVITY_EXPORT'])
    expect(parsePermissions({ permissions: ['HEALTH_EXPORT'] })).toEqual(['HEALTH_EXPORT'])
    expect(parsePermissions(null)).toEqual([])
  })
})

describe('délier depuis MIND', () => {
  it('prévient Garmin (DELETE registration), efface jetons et données', async () => {
    const w = world()
    await linked(w)
    expect((await handleConnect(w.deps, cfg, 'u1', { action: 'unlink' })).status).toBe(200)
    const del = w.calls.find((c) => c.method === 'DELETE')!
    expect(del.url).toBe(`${STARTER.api}/user/registration`)
    expect(del.auth).toBe('Bearer AT')
    expect(w.deleted).toEqual(['u1'])
    expect(w.erased).toEqual(['u1'])
    expect(w.links.at(-1)).toMatchObject({ state: 'non_liee', via: 'starter' })
  })
  it('jeton expiré : renouvelé d\'abord (nouveau jeton de renouvellement gardé)', async () => {
    const w = world()
    await linked(w)
    w.starters.set('u1', { ...w.starters.get('u1')!, accessExp: NOW - 1 })
    await handleConnect(w.deps, cfg, 'u1', { action: 'unlink' })
    expect(w.calls.find((c) => c.method === 'DELETE')?.auth).toBe('Bearer AT2')
  })
  it('Garmin injoignable : on efface quand même chez MIND', async () => {
    const w = world({ [`${STARTER.api}/user/registration`]: () => ({ status: 503 }) })
    await linked(w)
    await handleConnect(w.deps, cfg, 'u1', { action: 'unlink' })
    expect(w.erased).toEqual(['u1'])
  })
  it('un client ne délie que lui-même ; le coach peut délier un client', async () => {
    const w = world()
    await linked(w, 'u2', 'g-2')
    expect((await handleConnect(w.deps, cfg, 'u1', { action: 'unlink', clientId: 'u2' })).status).toBe(403)
    expect(w.erased).toEqual([])
    expect((await handleConnect(w.deps, cfg, 'coach', { action: 'unlink', clientId: 'u2' })).status).toBe(200)
    expect(w.erased).toEqual(['u2'])
    expect((await handleConnect(w.deps, cfg, undefined, { action: 'connect' })).status).toBe(401)
  })
})

describe('notifications Garmin', () => {
  const activity = { userId: 'g-1', summaryId: '99', activityId: 99, activityType: 'RUNNING', startTimeInSeconds: Date.parse('2026-11-22T07:30:00Z') / 1000, startTimeOffsetInSeconds: 3600, durationInSeconds: 1800, distanceInMeters: 6000, averageHeartRateInBeatsPerMinute: 150, activeKilocalories: 420 }

  it('secret de l\'adresse obligatoire', async () => {
    const w = world()
    await linked(w)
    expect((await handlePush(w.deps, cfg, { token: 'faux', body: { dailies: [{ userId: 'g-1', calendarDate: '2026-12-09', steps: 9000 }] } })).status).toBe(401)
    expect((await handlePush(w.deps, cfg, { body: {} })).status).toBe(401)
    expect(w.health).toEqual([])
    expect(sameSecret('abc', 'abc')).toBe(true)
    expect(sameSecret('abc', 'abd')).toBe(false)
  })
  it('secret lu dans le chemin (Garmin retire les paramètres), ou dans ?token=', () => {
    expect(pushSecretOf('https://x.supabase.co/functions/v1/garmin-push/abc123')).toBe('abc123')
    expect(pushSecretOf('http://localhost/garmin-push/abc123/')).toBe('abc123')
    expect(pushSecretOf('https://x.supabase.co/functions/v1/garmin-push?token=t1&forceFunctionRegion=eu-west-1')).toBe('t1')
    expect(pushSecretOf('https://x.supabase.co/functions/v1/garmin-push')).toBeUndefined()
  })
  it('porte d\'entrée : traite en Europe seulement, refuse ailleurs sans rien lire (307 vers l\'Irlande, jamais de boucle)', () => {
    const base = 'https://x.supabase.co/functions/v1/garmin-push'
    expect(pushGate(`${base}/abc123`, 'eu-west-1', 'abc123')).toEqual({ action: 'traiter' })
    expect(pushGate(`${base}/abc123`, 'eu-west-3', 'abc123')).toEqual({ action: 'traiter' })
    expect(pushGate(`${base}/faux`, 'eu-west-1', 'abc123')).toEqual({ action: 'refuser', status: 401 })
    expect(pushGate(base, 'us-east-2', 'abc123')).toEqual({ action: 'refuser', status: 401 })
    expect(pushGate(`${base}/abc123`, 'us-east-2', 'abc123')).toEqual({ action: 'europe', location: `${base}/abc123?forceFunctionRegion=eu-west-1` })
    expect(pushGate(`${base}/abc123?forceFunctionRegion=eu-west-1`, 'us-east-2', 'abc123')).toEqual({ action: 'refuser', status: 503 })
    expect(pushGate(`${base}/abc123`, '', 'abc123')).toEqual({ action: 'refuser', status: 503 })
  })
  it('lit un résumé d\'activité', () => {
    expect(parseStarterActivity(activity)).toMatchObject({ externalId: 'garmin:99', startAt: '2026-11-22T08:30:00', km: 6, seconds: 1800, avgPaceSec: 300, avgHr: 150, activityType: 'route' })
    expect(parseStarterActivity({ ...activity, activityType: 'TREADMILL_RUNNING' }).activityType).toBe('tapis')
    expect(() => parseStarterActivity({})).toThrow()
  })
  it('activités : sport du jour fusionné ; course faite à la montre = attend son fichier ; saisie manuelle = sortie créée', async () => {
    const w = world()
    await linked(w)
    const out = await handlePush(w.deps, cfg, { token: 'push-secret', body: { activities: [activity, { ...activity, activityId: 100, summaryId: '100', manual: true }, { ...activity, userId: 'inconnu' }] } })
    expect(out).toMatchObject({ status: 200, received: 2 })
    expect([...w.runs.keys()]).toEqual(['ir-garmin-100'])
    expect(w.runs.get('ir-garmin-100')).toMatchObject({ clientId: 'u1', source: 'garmin', status: 'a_rattacher' })
    expect(w.health[0]).toMatchObject({ id: 'u1-2026-11-22', date: '2026-11-22', sport: { id: '99', kcal: 420, type: 'route' } })
    expect(w.links.at(-1)).toMatchObject({ state: 'liee', via: 'starter', lastSyncAt: new Date(NOW).toISOString() })
  })
  it('pas, dépense et sommeil : fusionnés au jour', async () => {
    const w = world()
    await linked(w)
    await handlePush(w.deps, cfg, { token: 'push-secret', body: { dailies: [{ userId: 'g-1', calendarDate: '2026-12-09', steps: 9000, activeKilocalories: 612.4, bmrKilocalories: 1700 }] } })
    await handlePush(w.deps, cfg, { token: 'push-secret', body: { sleeps: [{ userId: 'g-1', calendarDate: '2026-12-10', durationInSeconds: 27000, deepSleepDurationInSeconds: 5400, lightSleepDurationInSeconds: 14400, remSleepInSeconds: 5400, awakeDurationInSeconds: 1200, overallSleepScore: { value: 82, qualifierKey: 'GOOD' } }] } })
    expect(w.health.map((h) => [h.id, h.patch])).toEqual([
      ['u1-2026-12-09', { steps: 9000, kcalActive: 612, kcalTotal: 2312 }],
      ['u1-2026-12-10', { sleepMinutes: 420, sleepScore: 82, sleepPhases: { deepMin: 90, lightMin: 240, remMin: 90, awakeMin: 20 } }],
    ])
    expect(dailyPatch({ calendarDate: '2026-12-09' })).toMatchObject({ date: '2026-12-09', steps: undefined })
    expect(sleepPatch({ calendarDate: '2026-12-10', durationInSeconds: 3600 }).sleepMinutes).toBe(60)
  })
  it('fichier .fit (ping) : téléchargé seulement chez Garmin, avec le jeton, en arrière-plan ; une fois', async () => {
    const { readFileSync } = await import('node:fs')
    const fit = new Uint8Array(readFileSync(new URL('../../scripts/fixtures/sortie-5km.fit', import.meta.url)))
    const w = world({ [`${STARTER.api}/activityFile`]: () => ({ status: 200, bytes: fit }) })
    await linked(w)
    const note = { userId: 'g-1', summaryId: '777', activityId: 777, fileType: 'FIT', callbackURL: `${STARTER.api}/activityFile?id=777`, startTimeInSeconds: activity.startTimeInSeconds }
    const evil = { ...note, activityId: 778, summaryId: '778', callbackURL: 'https://evil.test/activityFile?id=778' }
    const out = await handlePush(w.deps, cfg, { token: 'push-secret', body: { activityFiles: [note, evil] } })
    await out.background
    expect(w.calls.filter((c) => c.url.includes('activityFile')).map((c) => [c.url, c.auth])).toEqual([[note.callbackURL, 'Bearer AT']])
    expect(w.runs.get('ir-garmin-777')).toMatchObject({ clientId: 'u1', source: 'garmin', externalId: 'garmin:777' })
    expect(w.runs.get('ir-garmin-777')!.km).toBeGreaterThan(0)
    await (await handlePush(w.deps, cfg, { token: 'push-secret', body: { activityFiles: [note] } })).background
    expect(w.calls.filter((c) => c.url.includes('activityFile')).length).toBe(1)
  })
  it('désinscription depuis Garmin Connect : tout est effacé, sans rappeler Garmin', async () => {
    const w = world()
    await linked(w)
    await handlePush(w.deps, cfg, { token: 'push-secret', body: { deregistrations: [{ userId: 'g-1', userAccessToken: 'x' }] } })
    expect(w.deleted).toEqual(['u1'])
    expect(w.erased).toEqual(['u1'])
    expect(w.calls.some((c) => c.method === 'DELETE')).toBe(false)
    expect(w.links.at(-1)).toMatchObject({ state: 'non_liee' })
    expect(w.notes).toEqual(['Garmin déliée'])
  })
  it('permission retirée : délie et efface ; permission ajoutée : gardée', async () => {
    const w = world()
    await linked(w, 'u1', 'g-1', ['ACTIVITY_EXPORT'])
    await handlePush(w.deps, cfg, { token: 'push-secret', body: { userPermissionsChange: [{ userId: 'g-1', summaryId: 'x', permissions: ['ACTIVITY_EXPORT', 'HEALTH_EXPORT'], changeTimeInSeconds: 1 }] } })
    expect(w.starters.get('u1')?.permissions).toEqual(['ACTIVITY_EXPORT', 'HEALTH_EXPORT'])
    expect(w.erased).toEqual([])
    await handlePush(w.deps, cfg, { token: 'push-secret', body: { userPermissionsChange: [{ userId: 'g-1', summaryId: 'y', permissions: ['ACTIVITY_EXPORT'], changeTimeInSeconds: 2 }] } })
    expect(w.erased).toEqual(['u1'])
    expect(w.starters.size).toBe(0)
    expect(w.calls.some((c) => c.method === 'DELETE')).toBe(true) // MIND se désinscrit aussi chez Garmin
  })
  it('jeton de renouvellement bientôt expiré : renouvelé à la réception de pas ou d\'une nuit', async () => {
    const w = world()
    await linked(w)
    w.starters.set('u1', { ...w.starters.get('u1')!, refreshExp: NOW + 10 * 86400000 })
    await handlePush(w.deps, cfg, { token: 'push-secret', body: { dailies: [{ userId: 'g-1', calendarDate: '2026-12-09', steps: 100 }] } })
    expect(w.starters.get('u1')!.refreshExp).toBe(NOW + 7775998000)
    expect(await decryptSecret(w.starters.get('u1')!.refreshEnc, SECRET)).toBe('RT2')
  })
  it('jeton de renouvellement refusé : liaison à refaire, signalée', async () => {
    const w = world({ [STARTER.tokenUrl]: () => ({ status: 400, json: { error: 'invalid_grant' } }), [`${STARTER.api}/activityFile`]: () => ({ status: 200 }) })
    await linked(w)
    w.starters.set('u1', { ...w.starters.get('u1')!, accessExp: NOW - 1 })
    await (await handlePush(w.deps, cfg, { token: 'push-secret', body: { activityFiles: [{ userId: 'g-1', activityId: 5, fileType: 'FIT', callbackURL: `${STARTER.api}/activityFile?id=5` }] } })).background
    expect(w.starters.get('u1')?.status).toBe('a_renouveler')
    expect(w.links.some((l) => l.state === 'a_renouveler')).toBe(true)
    expect(w.notes).toEqual(['Relie ta montre Garmin'])
  })
})
