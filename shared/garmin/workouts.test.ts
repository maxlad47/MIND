// Séances sur la montre (Training API), avec un faux Garmin : création, mise à jour, déplacement, retrait, pas de doublon ;
// permission « Workout Import » ajoutée ou retirée sans casser la liaison ; désinscription vérifiée après une nouvelle autorisation.
import { describe, expect, it } from 'vitest'
import { handleCallback, handleConnect, handlePush, parseWorkoutUsers, RELINK_GRACE_MS, signState, STARTER } from './starter'
import { cfg, linked, NOW, SECRET, world, type Call } from './test-world'
import { cleanWanted, MAX_NODES, TRAINING, WORKOUT_PERMISSION, type GarminWorkout, type WantedWorkout } from './training'
import { handleWorkouts, RESERVE_MS } from './workout-sync'

const TODAY = '2026-12-10' // = NOW
const PERMS = ['ACTIVITY_EXPORT', 'HEALTH_EXPORT', WORKOUT_PERMISSION]

const workout = (id: string, km = 8): GarminWorkout => ({
  workoutName: `MIND · Endurance fondamentale · ${km} km`, sport: 'RUNNING', workoutProvider: 'MIND', workoutSourceId: id,
  steps: [{ type: 'WorkoutStep', stepOrder: 1, intensity: 'ACTIVE', durationType: 'DISTANCE', durationValue: km * 1000, durationValueType: 'METER', targetType: 'HEART_RATE', targetValueLow: 133, targetValueHigh: 152 }],
})
const item = (id: string, date: string, km = 8): WantedWorkout => ({ sessionId: id, date, workout: workout(id, km) })

/** Faux Garmin avec la Training API : identifiants qui se suivent ; `fail` force une réponse pour une méthode et un chemin. */
function trainingWorld(fail: Record<string, number> = {}) {
  let next = 100
  const route = (c: Call) => {
    const path = c.url.slice(TRAINING.api.length).replace(/\d+$/, ':id')
    const forced = fail[`${c.method} ${path}`]
    if (forced) return { status: forced }
    if (c.method === 'POST' && path === '/workout') return { status: 200, json: { ...JSON.parse(c.body!), workoutId: ++next } }
    if (c.method === 'POST' && path === '/schedule') return { status: 200, json: ++next }
    return { status: 204 }
  }
  return world({ '*': (c) => (c.url.startsWith(TRAINING.api) ? route(c) : { status: 404 }), [`${STARTER.api}/user/permissions`]: () => ({ status: 200, json: PERMS }) })
}
const garmin = (w: ReturnType<typeof world>) => w.calls.filter((c) => c.url.startsWith(TRAINING.api)).map((c) => `${c.method} ${c.url.slice(TRAINING.api.length)}`)
const sync = (w: ReturnType<typeof world>, items: unknown[], today = TODAY) => handleWorkouts(w.deps, cfg, 'u1', { action: 'sync', today, items })

describe('séances sur la montre : envoi', () => {
  it('crée chaque séance puis la place à sa date ; relancer sans changement n\'appelle pas Garmin', async () => {
    const w = trainingWorld()
    await linked(w, 'u1', 'g-1', PERMS)
    const out = await sync(w, [item('s1', '2026-12-10'), item('s2', '2026-12-12')])
    expect(out).toMatchObject({ status: 200, body: { ok: true, created: 2, updated: 0, moved: 0, deleted: 0, failed: 0 } })
    expect(garmin(w)).toEqual(['POST /workout', 'POST /schedule', 'POST /workout', 'POST /schedule'])
    const schedule = w.calls.find((c) => c.url.endsWith('/schedule'))!
    expect(JSON.parse(schedule.body!)).toEqual({ workoutId: 101, date: '2026-12-10' })
    expect(schedule.auth).toBe('Bearer AT')
    expect(JSON.parse(w.calls.find((c) => c.url.endsWith('/workout'))!.body!)).toEqual(workout('s1'))
    expect(w.wlinks.get('u1|s1')).toMatchObject({ workoutId: 101, scheduleId: 102, date: '2026-12-10' })
    const before = w.calls.length
    expect((await sync(w, [item('s1', '2026-12-10'), item('s2', '2026-12-12')])).body).toMatchObject({ created: 0, updated: 0, moved: 0, deleted: 0 })
    expect(w.calls.slice(before).filter((c) => c.url.startsWith(TRAINING.api))).toEqual([])
  })

  it('séance allégée : remplacée sur place ; séance déplacée : seule sa date change', async () => {
    const w = trainingWorld()
    await linked(w, 'u1', 'g-1', PERMS)
    await sync(w, [item('s1', '2026-12-10'), item('s2', '2026-12-12')])
    w.calls.length = 0
    const out = await sync(w, [item('s1', '2026-12-10', 6), item('s2', '2026-12-13')])
    expect(out.body).toMatchObject({ created: 0, updated: 1, moved: 1, deleted: 0 })
    expect(garmin(w)).toEqual(['PUT /workout/101', 'PUT /schedule/104'])
    expect(JSON.parse(w.calls.find((c) => c.method === 'PUT' && c.url.includes('/workout/'))!.body!)).toMatchObject({ workoutId: 101, workoutName: 'MIND · Endurance fondamentale · 6 km' })
    expect(JSON.parse(w.calls.find((c) => c.url.includes('/schedule/'))!.body!)).toEqual({ scheduleId: 104, workoutId: 103, date: '2026-12-13' })
    expect(w.wlinks.get('u1|s2')).toMatchObject({ workoutId: 103, scheduleId: 104, date: '2026-12-13' })
  })

  it('séance sautée ou supprimée : retirée de Garmin ; séance passée : gardée 2 jours, puis retirée', async () => {
    const w = trainingWorld()
    await linked(w, 'u1', 'g-1', PERMS)
    await sync(w, [item('s1', '2026-12-10'), item('s2', '2026-12-12'), item('s3', '2026-12-14')])
    w.calls.length = 0
    expect((await sync(w, [item('s1', '2026-12-10'), item('s3', '2026-12-14')])).body).toMatchObject({ deleted: 1 })
    expect(garmin(w)).toEqual(['DELETE /schedule/104', 'DELETE /workout/103'])
    expect(w.wlinks.has('u1|s2')).toBe(false)
    // le lendemain, puis 2 jours après : s1 est passée (la fenêtre commence plus tard)
    w.calls.length = 0
    w.deps.now = () => NOW + 86400000
    expect((await sync(w, [item('s3', '2026-12-14')], '2026-12-11')).body).toMatchObject({ deleted: 0 })
    w.deps.now = () => NOW + 3 * 86400000
    expect((await sync(w, [item('s3', '2026-12-14')], '2026-12-13')).body).toMatchObject({ deleted: 1 })
    expect(garmin(w)).toEqual(['DELETE /schedule/102', 'DELETE /workout/101'])
  })

  it('pas de doublon : une création déjà réservée par une autre synchro n\'est pas refaite (sauf réservation abandonnée)', async () => {
    const w = trainingWorld()
    await linked(w, 'u1', 'g-1', PERMS)
    w.wlinks.set('u1|s1', { userId: 'u1', sessionId: 's1', date: '2026-12-10', hash: '', updatedAt: NOW - 60000 })
    expect((await sync(w, [item('s1', '2026-12-10')])).body).toMatchObject({ created: 0 })
    expect(garmin(w)).toEqual([])
    w.wlinks.set('u1|s1', { userId: 'u1', sessionId: 's1', date: '2026-12-10', hash: '', updatedAt: NOW - RESERVE_MS - 1 })
    expect((await sync(w, [item('s1', '2026-12-10')])).body).toMatchObject({ created: 1 })
  })

  it('placement refusé : la séance créée est effacée (aucune séance sans date), et réessayée la fois suivante', async () => {
    const w = trainingWorld({ 'POST /schedule': 500 })
    await linked(w, 'u1', 'g-1', PERMS)
    const out = await sync(w, [item('s1', '2026-12-10')])
    expect(out.body).toMatchObject({ created: 0, failed: 1, message: 'Certaines séances n\'ont pas pu partir : MIND réessaiera.' })
    expect(garmin(w)).toEqual(['POST /workout', 'POST /schedule', 'DELETE /workout/101'])
    expect(w.wlinks.size).toBe(0)
  })

  it('séance effacée à la main dans Garmin Connect (404) : recréée', async () => {
    const w = trainingWorld()
    await linked(w, 'u1', 'g-1', PERMS)
    await sync(w, [item('s1', '2026-12-10')])
    const w2 = trainingWorld({ 'PUT /workout/:id': 404, 'DELETE /workout/:id': 404, 'DELETE /schedule/:id': 404 })
    w2.starters.set('u1', w.starters.get('u1')!)
    for (const [k, v] of w.wlinks) w2.wlinks.set(k, v)
    expect((await sync(w2, [item('s1', '2026-12-10', 5)])).body).toMatchObject({ created: 1, failed: 0 })
    expect(garmin(w2)).toEqual(['PUT /workout/101', 'DELETE /schedule/102', 'DELETE /workout/101', 'POST /workout', 'POST /schedule'])
  })

  it('Garmin freine (429) : arrêt immédiat, message clair', async () => {
    const w = trainingWorld({ 'POST /workout': 429 })
    await linked(w, 'u1', 'g-1', PERMS)
    const out = await sync(w, [item('s1', '2026-12-10'), item('s2', '2026-12-11')])
    expect(out.body).toMatchObject({ failed: 1, message: 'Garmin limite les envois pour l\'instant : MIND réessaiera plus tard.' })
    expect(garmin(w)).toEqual(['POST /workout'])
  })

  it('refus : sans session, sans liaison, sans la permission, date ou séances invalides', async () => {
    const w = trainingWorld()
    expect((await handleWorkouts(w.deps, cfg, undefined, { action: 'sync', today: TODAY, items: [] })).status).toBe(401)
    expect((await sync(w, [])).body).toMatchObject({ error: 'non_liee' })
    await linked(w, 'u1', 'g-1', ['ACTIVITY_EXPORT'])
    expect(await sync(w, [])).toMatchObject({ status: 403, body: { error: 'permission' } })
    await linked(w, 'u1', 'g-1', PERMS)
    expect((await sync(w, [], '2026-12-20')).status).toBe(400) // « aujourd'hui » trop loin de l'heure du serveur
    expect((await sync(w, [item('s1', '2026-12-17')])).status).toBe(400) // hors des 7 jours
    expect((await sync(w, [item('s1', '2026-12-10'), item('s1', '2026-12-11')])).status).toBe(400) // doublon
    expect(garmin(w)).toEqual([])
  })

  it('permissions pas encore lues : lues au premier envoi', async () => {
    const w = trainingWorld()
    await linked(w, 'u1', 'g-1', [])
    expect((await sync(w, [item('s1', '2026-12-10')])).body).toMatchObject({ created: 1 })
    expect(w.starters.get('u1')!.permissions).toEqual(PERMS)
  })
})

describe('séances sur la montre : contrôle de ce que l\'app envoie', () => {
  it('seuls les champs connus partent chez Garmin', () => {
    const it = { ...item('s1', TODAY), workout: { ...workout('s1'), ownerId: 7, secret: 'x', steps: [{ ...workout('s1').steps[0], hack: 1 }] } }
    expect(cleanWanted([it], TODAY)).toEqual([item('s1', TODAY)])
  })
  it('refusé : autre sport, identifiant différent, cible incohérente, trop d\'étapes, répétitions trop imbriquées', () => {
    const bad = (patch: Partial<GarminWorkout>) => cleanWanted([{ ...item('s1', TODAY), workout: { ...workout('s1'), ...patch } }], TODAY)
    expect(bad({ sport: 'CYCLING' as 'RUNNING' })).toBeNull()
    expect(bad({ workoutSourceId: 's2' })).toBeNull()
    expect(bad({ steps: [{ ...workout('s1').steps[0], targetValueLow: 160, targetValueHigh: 120 } as never] })).toBeNull()
    const one = workout('s1').steps[0]
    expect(bad({ steps: Array.from({ length: MAX_NODES + 1 }, (_, k) => ({ ...one, stepOrder: k + 1 })) })).toBeNull()
    const nest = (d: number): never => (d === 0 ? one : { type: 'WorkoutRepeatStep', stepOrder: 1, repeatType: 'REPEAT_UNTIL_STEPS_CMPLT', repeatValue: 2, skipLastRestStep: true, steps: [nest(d - 1)] }) as never
    expect(bad({ steps: [nest(2)] })).not.toBeNull()
    expect(bad({ steps: [nest(3)] })).toBeNull()
  })
})

describe('permission « Workout Import »', () => {
  it('liaison avec l\'import de séances : « ok », et l\'app le sait', async () => {
    const w = world({ [`${STARTER.api}/user/permissions`]: () => ({ status: 200, json: PERMS }) })
    expect((await handleCallback(w.deps, cfg, { state: await signState('u1', '/', SECRET, NOW), code: 'abc' })).result).toBe('ok')
    expect(w.links.at(-1)).toMatchObject({ state: 'liee', workouts: true })
  })

  it('nouvelle autorisation pour ajouter l\'import : la liaison, la dernière réception et les données restent', async () => {
    const w = world({ [`${STARTER.api}/user/permissions`]: () => ({ status: 200, json: PERMS }) })
    await linked(w, 'u1', 'g-1', ['ACTIVITY_EXPORT', 'HEALTH_EXPORT'])
    w.starters.set('u1', { ...w.starters.get('u1')!, lastSync: '2026-12-09T08:00:00.000Z' })
    w.wlinks.set('u1|s1', { userId: 'u1', sessionId: 's1', date: TODAY, hash: 'h', workoutId: 1, updatedAt: NOW })
    expect((await handleCallback(w.deps, cfg, { state: await signState('u1', '/', SECRET, NOW), code: 'abc' })).result).toBe('ok')
    expect(w.starters.get('u1')).toMatchObject({ permissions: PERMS, lastSync: '2026-12-09T08:00:00.000Z', linkedAt: NOW })
    expect(w.erased).toEqual([])
    expect(w.deleted).toEqual([])
    expect(w.wlinks.size).toBe(1)
  })

  it('autre compte Garmin sur la même liaison : les séances envoyées à l\'ancien compte sont oubliées', async () => {
    const w = world({ [`${STARTER.api}/user/id`]: () => ({ status: 200, json: { userId: 'g-2' } }), [`${STARTER.api}/user/permissions`]: () => ({ status: 200, json: PERMS }) })
    await linked(w, 'u1', 'g-1', PERMS)
    w.wlinks.set('u1|s1', { userId: 'u1', sessionId: 's1', date: TODAY, hash: 'h', workoutId: 1, updatedAt: NOW })
    await handleCallback(w.deps, cfg, { state: await signState('u1', '/', SECRET, NOW), code: 'abc' })
    expect(w.wlinks.size).toBe(0)
  })

  it('désinscription juste après une nouvelle autorisation, accès qui répond : ignorée (rien n\'est effacé)', async () => {
    const w = world({ [`${STARTER.api}/user/permissions`]: () => ({ status: 200, json: PERMS }) })
    await linked(w, 'u1', 'g-1', PERMS)
    w.starters.set('u1', { ...w.starters.get('u1')!, linkedAt: NOW - 60000 })
    await handlePush(w.deps, cfg, { token: 'push-secret', body: { deregistrations: [{ userId: 'g-1' }] } })
    expect(w.erased).toEqual([])
    expect(w.starters.has('u1')).toBe(true)
  })

  it('désinscription juste après une nouvelle autorisation, accès refusé : déliée et effacée', async () => {
    const w = world({ [`${STARTER.api}/user/permissions`]: () => ({ status: 403, json: { errorType: 'partner_registration_not_found' } }) })
    await linked(w, 'u1', 'g-1', PERMS)
    w.starters.set('u1', { ...w.starters.get('u1')!, linkedAt: NOW - 60000 })
    await handlePush(w.deps, cfg, { token: 'push-secret', body: { deregistrations: [{ userId: 'g-1' }] } })
    expect(w.erased).toEqual(['u1'])
  })

  it('désinscription longtemps après la liaison : déliée sans rien demander à Garmin', async () => {
    const w = world()
    await linked(w, 'u1', 'g-1', PERMS)
    w.starters.set('u1', { ...w.starters.get('u1')!, linkedAt: NOW - RELINK_GRACE_MS - 1 })
    await handlePush(w.deps, cfg, { token: 'push-secret', body: { deregistrations: [{ userId: 'g-1' }] } })
    expect(w.erased).toEqual(['u1'])
    expect(w.calls).toEqual([])
  })

  it('import de séances retiré dans Garmin Connect : la liaison reste, les séances s\'arrêtent, l\'utilisateur est prévenu', async () => {
    const w = world()
    await linked(w, 'u1', 'g-1', PERMS)
    w.wlinks.set('u1|s1', { userId: 'u1', sessionId: 's1', date: TODAY, hash: 'h', workoutId: 1, updatedAt: NOW })
    await handlePush(w.deps, cfg, { token: 'push-secret', body: { userPermissionsChange: [{ userId: 'g-1', permissions: ['ACTIVITY_EXPORT', 'HEALTH_EXPORT'] }] } })
    expect(w.erased).toEqual([])
    expect(w.starters.get('u1')!.permissions).toEqual(['ACTIVITY_EXPORT', 'HEALTH_EXPORT'])
    expect(w.wlinks.size).toBe(0)
    expect(w.links.at(-1)).toMatchObject({ state: 'liee', workouts: false })
    expect(w.notes).toEqual(['Séances sur la montre arrêtées'])
    // ajoutée de nouveau depuis Garmin Connect : l'app le voit
    await handlePush(w.deps, cfg, { token: 'push-secret', body: { userPermissionsChange: [{ userId: 'g-1', permissions: PERMS }] } })
    expect(w.links.at(-1)).toMatchObject({ workouts: true })
  })

  it('« Délier » depuis MIND : les séances de MIND quittent le calendrier Garmin avant la désinscription', async () => {
    const w = trainingWorld()
    await linked(w, 'u1', 'g-1', PERMS)
    await sync(w, [item('s1', '2026-12-10')])
    w.calls.length = 0
    await handleConnect(w.deps, cfg, 'u1', { action: 'unlink' })
    expect(w.calls.map((c) => `${c.method} ${c.url.replace(TRAINING.api, '').replace(STARTER.api, '')}`)).toEqual(['DELETE /schedule/102', 'DELETE /workout/101', 'DELETE /user/registration'])
    expect(w.wlinks.size).toBe(0)
    expect(w.erased).toEqual(['u1'])
  })
})

describe('verrou des essais (GARMIN_WORKOUTS_USERS)', () => {
  it('lecture du secret : liste, « * », vide', () => {
    expect(parseWorkoutUsers(' a, b ,')).toEqual(['a', 'b'])
    expect(parseWorkoutUsers('*')).toBe('*')
    expect(parseWorkoutUsers('')).toBeUndefined()
    expect(parseWorkoutUsers(undefined)).toBeUndefined()
  })
  it('compte non ouvert : statut fermé, envoi refusé sans appeler Garmin', async () => {
    const w = trainingWorld()
    await linked(w, 'u2', 'g-2', PERMS)
    const closed = { ...cfg, workoutUsers: undefined }
    expect((await handleWorkouts(w.deps, closed, 'u2', { action: 'status' })).body).toEqual({ ok: true, allowed: false })
    expect((await handleWorkouts(w.deps, cfg, 'u2', { action: 'status' })).body).toEqual({ ok: true, allowed: false })
    expect((await handleWorkouts(w.deps, cfg, 'u1', { action: 'status' })).body).toEqual({ ok: true, allowed: true })
    expect((await handleWorkouts(w.deps, { ...cfg, workoutUsers: '*' }, 'u2', { action: 'status' })).body).toEqual({ ok: true, allowed: true })
    expect(await handleWorkouts(w.deps, cfg, 'u2', { action: 'sync', today: TODAY, items: [item('s1', TODAY)] })).toMatchObject({ status: 403, body: { error: 'ferme' } })
    expect(garmin(w)).toEqual([])
  })
  it('liaison sans l\'import de séances d\'un compte non ouvert : « ok », comme avant', async () => {
    const w = world()
    expect((await handleCallback(w.deps, cfg, { state: await signState('u2', '/', SECRET, NOW), code: 'abc' })).result).toBe('ok')
  })
})
