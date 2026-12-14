// Séances du plan sur la montre (Edge Function garmin-workouts). L'app envoie la liste des séances de course de la fenêtre
// [aujourd'hui, +6 jours], déjà converties (src/engine/garminworkout.ts) ; le serveur compare avec ce qui est déjà chez Garmin
// (table garmin_workouts) et n'appelle Garmin que pour ce qui a changé :
//   - séance nouvelle            → créée, puis placée à sa date ;
//   - séance modifiée (allégée…) → remplacée sur place (même séance Garmin) ;
//   - séance déplacée            → son placement change de date ;
//   - séance sautée, supprimée, sortie de la fenêtre → retirée de Garmin ;
//   - séance passée              → retirée CLEANUP_AFTER_DAYS jours après sa date (l'activité courue reste).
// Une séance MIND = une séance Garmin au plus : la création est réservée en base avant l'appel (deux synchros en même temps
// ne créent pas deux fois la même séance). Relancer la synchro sans changement n'appelle pas Garmin.
// Aucune donnée ne part vers l'IA ; rien n'est lu de la montre ici.
import { accessFor, fetchPermissions, workoutsAllowed, type StarterConfig, type StarterDeps } from './starter.ts'
import {
  addDays, cleanWanted, CLEANUP_AFTER_DAYS, createSchedule, createWorkout, deleteWorkout, hashOf, removeFromGarmin, TrainingError,
  updateSchedule, updateWorkout, WORKOUT_PERMISSION, type WantedWorkout, type WorkoutLink,
} from './training.ts'

/** Une réservation sans séance créée (synchro interrompue) est abandonnée après ce délai. */
export const RESERVE_MS = 10 * 60 * 1000

/** `status` : l'envoi de séances est-il ouvert à ce compte (verrou des essais) ? `sync` : envoi de la fenêtre de 7 jours. */
export type WorkoutSyncRequest = { action: 'status' } | { action: 'sync'; today: string; items: unknown }
export interface SyncStats { created: number; updated: number; moved: number; deleted: number; failed: number }
export interface Reply { status: number; body: Record<string, unknown> }
const reply = (status: number, error?: string, message?: string, extra: Record<string, unknown> = {}): Reply => ({ status, body: error ? { error, message, ...extra } : { ok: true, ...extra } })

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))

export async function handleWorkouts(deps: StarterDeps, cfg: StarterConfig, jwt: string | undefined, req: WorkoutSyncRequest): Promise<Reply> {
  const user = jwt ? await deps.userFromJwt(jwt) : null
  if (!user) return reply(401, 'unauthorized', 'Connecte-toi pour continuer.')
  const allowed = workoutsAllowed(cfg, user.id)
  if (req?.action === 'status') return reply(200, undefined, undefined, { allowed })
  if (req?.action !== 'sync') return reply(400, 'invalid', 'Action inconnue.')
  if (!allowed) return reply(403, 'ferme', 'L\'envoi des séances sur la montre n\'est pas encore ouvert.')
  // « aujourd'hui » vient de l'app (jour local) : à un jour près de l'heure du serveur
  const today = typeof req.today === 'string' ? req.today : ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today) || Math.abs(Date.parse(today + 'T12:00:00Z') - deps.now()) > 36 * 3600000) return reply(400, 'invalid', 'Date du jour invalide.')
  const wanted = cleanWanted(req.items, today)
  if (!wanted) return reply(400, 'invalid', 'Séances illisibles.')

  let i = await deps.getStarter(user.id)
  if (!i || i.status !== 'liee') return reply(409, 'non_liee', 'Ta montre Garmin n\'est pas liée.')
  const a = await accessFor(deps, cfg, i)
  if (!a) return reply(409, 'a_renouveler', 'Garmin demande de relier la montre : Profil → Montre.')
  i = a.i
  // permissions pas encore lues à la liaison : on les lit maintenant
  if (!i.permissions.length) { try { i = { ...i, permissions: await fetchPermissions(deps, a.token) }; await deps.saveStarter(i) } catch { /* lues plus tard */ } }
  if (!i.permissions.includes(WORKOUT_PERMISSION)) return reply(403, 'permission', 'Autorise l\'import de séances sur la page Garmin : Profil → Montre.')

  const { stats, stop } = await syncWorkouts(deps, a.token, user.id, today, wanted)
  const message = stop?.status === 429 ? 'Garmin limite les envois pour l\'instant : MIND réessaiera plus tard.'
    : stop ? 'Garmin refuse l\'envoi de séances : vérifie l\'import de séances dans Profil → Montre.'
      : stats.failed ? 'Certaines séances n\'ont pas pu partir : MIND réessaiera.' : undefined
  return reply(200, undefined, undefined, { ...stats, at: new Date(deps.now()).toISOString(), ...(message ? { message } : {}) })
}

/** Compare la fenêtre voulue avec ce qui est déjà chez Garmin et fait le nécessaire. `stop` : Garmin a freiné ou refusé, on s'arrête là. */
export async function syncWorkouts(deps: StarterDeps, token: string, userId: string, today: string, wanted: WantedWorkout[]): Promise<{ stats: SyncStats; stop?: TrainingError }> {
  const now = deps.now()
  const stats: SyncStats = { created: 0, updated: 0, moved: 0, deleted: 0, failed: 0 }
  let stop: TrainingError | undefined
  const fail = (e: unknown, what: string) => {
    stats.failed++
    console.warn(`garmin séance ${what} : ${msg(e)}`)
    if (e instanceof TrainingError && (e.status === 429 || e.status === 401 || e.status === 403)) stop = e
  }
  const links = new Map((await deps.getWorkoutLinks(userId)).map((l) => [l.sessionId, l]))

  for (const w of wanted) {
    if (stop) break
    const hash = await hashOf(w.workout)
    let l = links.get(w.sessionId)
    if (l && l.workoutId === undefined) {
      if (now - l.updatedAt < RESERVE_MS) continue // une autre synchro est en train de la créer
      await deps.deleteWorkoutLink(userId, w.sessionId) // réservation abandonnée
      l = undefined
    }
    if (l) {
      if (l.hash === hash && l.date === w.date) continue // rien n'a changé : Garmin n'est pas appelé
      try {
        if (l.hash !== hash) { await updateWorkout(deps.fetch, token, l.workoutId!, w.workout); stats.updated++ }
        let scheduleId = l.scheduleId
        if (l.date !== w.date) {
          if (scheduleId !== undefined) await updateSchedule(deps.fetch, token, scheduleId, l.workoutId!, w.date)
          else scheduleId = await createSchedule(deps.fetch, token, l.workoutId!, w.date)
          stats.moved++
        }
        await deps.saveWorkoutLink({ ...l, hash, date: w.date, scheduleId, updatedAt: now })
        continue
      } catch (e) {
        if (!(e instanceof TrainingError && e.status === 404)) { fail(e, w.sessionId); continue }
        // effacée à la main dans Garmin Connect : on la recrée
        try { await removeFromGarmin(deps.fetch, token, l) } catch { /* déjà partie */ }
        await deps.deleteWorkoutLink(userId, w.sessionId)
      }
    }
    if (!(await deps.reserveWorkoutLink(userId, w.sessionId, w.date))) continue
    let workoutId: number | undefined
    try {
      workoutId = await createWorkout(deps.fetch, token, w.workout)
      const scheduleId = await createSchedule(deps.fetch, token, workoutId, w.date)
      await deps.saveWorkoutLink({ userId, sessionId: w.sessionId, date: w.date, hash, workoutId, scheduleId, updatedAt: now })
      stats.created++
    } catch (e) {
      fail(e, w.sessionId)
      // jamais de séance sans date (orpheline) dans la bibliothèque Garmin
      if (workoutId !== undefined) { try { await deleteWorkout(deps.fetch, token, workoutId) } catch { /* au mieux */ } }
      await deps.deleteWorkoutLink(userId, w.sessionId)
    }
  }

  // séances qui ne sont plus voulues : sautées, supprimées, déplacées hors de la fenêtre, ou passées depuis plus de CLEANUP_AFTER_DAYS jours
  const keep = new Set(wanted.map((w) => w.sessionId))
  const cutoff = addDays(today, -CLEANUP_AFTER_DAYS)
  for (const l of links.values()) {
    if (stop) break
    if (keep.has(l.sessionId)) continue
    const reserved = l.workoutId === undefined
    if (reserved && now - l.updatedAt < RESERVE_MS) continue
    if (!reserved && l.date < today && l.date >= cutoff) continue // passée depuis peu : on la laisse encore
    try {
      if (!reserved) await removeFromGarmin(deps.fetch, token, l)
      await deps.deleteWorkoutLink(userId, l.sessionId)
      if (!reserved) stats.deleted++
    } catch (e) { fail(e, l.sessionId) }
  }
  return { stats, stop }
}
