// Branchement Supabase de l'accès officiel Garmin (shared/garmin/starter.ts). Utilise la clé service_role : jamais dans le front.
// Table `integrations` (provider = 'garmin'), inaccessible à l'API publique : key_enc = {jeton de renouvellement, permissions} chiffré
// (AES-GCM, secret GARMIN_KEY_SECRET), token_enc = jeton d'accès chiffré, expires_at = fin du jeton de renouvellement,
// provider_user_id = identifiant Garmin (relie une notification au compte).
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { parseWorkoutUsers, type Notif, type StarterConfig, type StarterDeps, type StarterIntegration } from '../../shared/garmin/starter.ts'
import { decryptSecret, encryptSecret } from '../../shared/garmin/crypto.ts'
import type { GarminLink, HealthDay, ImportedRun } from '../../shared/garmin/types.ts'
import type { WorkoutLink } from '../../shared/garmin/training.ts'

export function env(name: string): string {
  const v = Deno.env.get(name)
  if (!v) throw new Error(`Secret manquant : ${name}`)
  return v
}

export const bearer = (req: Request): string | undefined => req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') || undefined

const adminDb = () => createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } })
const now = () => new Date().toISOString()

/** Écritures communes aux montres (Garmin, Google Health) : sessions, sorties, santé du jour, état de liaison, profils, notifications. */
export function makeRecordDeps(db: SupabaseClient = adminDb()) {
  return {
    async userFromJwt(jwt: string): Promise<{ id: string; role: 'coach' | 'client' } | null> {
      const { data } = await db.auth.getUser(jwt)
      if (!data.user) return null
      const { data: p } = await db.from('profiles').select('role').eq('id', data.user.id).single()
      return { id: data.user.id, role: p?.role === 'coach' ? 'coach' : 'client' }
    },
    async insertRunsIfMissing(runs: ImportedRun[]): Promise<void> {
      // ignoreDuplicates : une activité déjà rattachée par l'app n'est jamais écrasée
      const { error } = await db.from('records').upsert(runs.map((r) => ({ id: `ir:${r.id}`, client_id: r.clientId, kind: 'ir', data: r, updated_at: now() })), { onConflict: 'id', ignoreDuplicates: true })
      if (error) throw new Error('records: ' + error.message)
    },
    async existingRunIds(_clientId: string, ids: string[]): Promise<Set<string>> {
      if (!ids.length) return new Set()
      const { data } = await db.from('records').select('id').in('id', ids.map((i) => `ir:${i}`))
      return new Set((data ?? []).map((r: { id: string }) => r.id.slice(3)))
    },
    async upsertHealth(days: HealthDay[]): Promise<void> {
      if (!days.length) return
      const { error } = await db.from('records').upsert(days.map((h) => ({ id: `hd:${h.id}`, client_id: h.clientId, kind: 'hd', data: h, updated_at: now() })))
      if (error) throw new Error('records: ' + error.message)
    },
    async writeLink(l: GarminLink): Promise<void> {
      const { error } = await db.from('records').upsert({ id: `gl:${l.clientId}`, client_id: l.clientId, kind: 'gl', data: l, updated_at: now() })
      if (error) throw new Error('records: ' + error.message)
    },
    async coachIds(): Promise<string[]> {
      const { data } = await db.from('profiles').select('id').eq('role', 'coach')
      return (data ?? []).map((p: { id: string }) => p.id)
    },
    async firstName(userId: string): Promise<string> {
      const { data } = await db.from('profiles').select('first_name').eq('id', userId).maybeSingle()
      return data?.first_name || 'Un client'
    },
    async notify(userId: string, n: Notif): Promise<void> {
      await db.from('inbox').upsert({ id: `n:${n.id}`, user_id: userId, data: { ...n, userId, at: now(), read: false } }, { onConflict: 'id', ignoreDuplicates: true })
    },
  }
}

export function starterConfig(): StarterConfig {
  return {
    clientId: env('GARMIN_CLIENT_ID'), clientSecret: env('GARMIN_CLIENT_SECRET'), pushSecret: env('GARMIN_PUSH_SECRET'),
    redirectUri: `${env('SUPABASE_URL').replace(/\/$/, '')}/functions/v1/garmin-callback`, appUrl: env('APP_URL'),
    workoutUsers: parseWorkoutUsers(Deno.env.get('GARMIN_WORKOUTS_USERS')), // verrou des essais : absent = personne
  }
}

/** Table garmin_workouts (garmin.sql, BLOC 3) : séance MIND ↔ séance Garmin. RLS sans politique : jamais lisible depuis l'app. */
interface WorkoutRow { user_id: string; session_id: string; date: string; hash: string; workout_id: number | null; schedule_id: number | null; updated_at: string }
const workoutLinkOf = (r: WorkoutRow): WorkoutLink => ({
  userId: r.user_id, sessionId: r.session_id, date: r.date, hash: r.hash, updatedAt: Date.parse(r.updated_at),
  ...(r.workout_id !== null ? { workoutId: Number(r.workout_id) } : {}), ...(r.schedule_id !== null ? { scheduleId: Number(r.schedule_id) } : {}),
})

interface Row { user_id: string; key_enc: string; token_enc: string | null; token_exp: number | null; expires_at: string; last_sync: string | null; status: 'liee' | 'a_renouveler'; provider_user_id: string | null }

export function makeStarterDeps(): StarterDeps {
  const db = adminDb()
  const secret = env('GARMIN_KEY_SECRET')
  return {
    ...makeRecordDeps(db),
    secret,
    fetch: (url, init) => fetch(url, init),
    now: () => Date.now(),
    async deleteIntegration(userId) { await db.from('integrations').delete().eq('user_id', userId) },
    async deleteGarminData(userId) {
      const runs = await db.from('records').delete().eq('client_id', userId).eq('kind', 'ir').eq('data->>source', 'garmin')
      if (runs.error) throw new Error('records: ' + runs.error.message)
      const { data: google } = await db.from('google_health_integrations').select('user_id').eq('user_id', userId).maybeSingle()
      if (google) return // pas et sommeil viennent aussi de Google Health : on les garde
      const health = await db.from('records').delete().eq('client_id', userId).eq('kind', 'hd')
      if (health.error) throw new Error('records: ' + health.error.message)
    },
    async getStarter(userId) {
      const { data } = await db.from('integrations').select('*').eq('user_id', userId).eq('provider', 'garmin').maybeSingle()
      if (!data) return null
      const r = data as Row
      const k = JSON.parse(await decryptSecret(r.key_enc, secret)) as { refresh: string; permissions?: string[]; refreshExp?: number; linkedAt?: number }
      return {
        userId: r.user_id, garminUserId: r.provider_user_id ?? '', refreshEnc: await encryptSecret(k.refresh, secret), refreshExp: k.refreshExp ?? Date.parse(r.expires_at + 'T00:00:00Z'),
        accessEnc: r.token_enc ?? undefined, accessExp: r.token_exp ?? undefined, permissions: k.permissions ?? [], lastSync: r.last_sync ?? undefined, status: r.status, linkedAt: k.linkedAt,
      }
    },
    async saveStarter(i: StarterIntegration) {
      const k = JSON.stringify({ refresh: await decryptSecret(i.refreshEnc, secret), permissions: i.permissions, refreshExp: i.refreshExp, linkedAt: i.linkedAt })
      const { error } = await db.from('integrations').upsert({
        user_id: i.userId, provider: 'garmin', key_enc: await encryptSecret(k, secret), token_enc: i.accessEnc ?? null, token_exp: i.accessExp ?? null,
        expires_at: new Date(i.refreshExp).toISOString().slice(0, 10), last_sync: i.lastSync ?? null, status: i.status, notified: [],
        provider_user_id: i.garminUserId, updated_at: now(),
      })
      if (error) throw new Error('integrations: ' + error.message)
    },
    async userByProviderId(id) {
      const { data } = await db.from('integrations').select('user_id').eq('provider', 'garmin').eq('provider_user_id', id).maybeSingle()
      return (data?.user_id as string | undefined) ?? null
    },
    async mergeHealth(patches) {
      // fusion atomique côté base (garmin.sql, BLOC 2) : pas, sommeil et sports arrivent par des notifications séparées
      for (const p of patches) {
        const patch = { ...p.patch, ...(p.sport ? { sportsById: { [p.sport.id]: { ...(p.sport.kcal !== undefined ? { k: p.sport.kcal } : {}), t: p.sport.type } } } : {}) }
        const { error } = await db.rpc('garmin_merge_health', { p_id: p.id, p_client: p.clientId, p_date: p.date, p_patch: patch })
        if (error) throw new Error('garmin_merge_health: ' + error.message)
      }
    },
    async getWorkoutLinks(userId) {
      const { data, error } = await db.from('garmin_workouts').select('*').eq('user_id', userId)
      if (error) throw new Error('garmin_workouts: ' + error.message)
      return ((data ?? []) as WorkoutRow[]).map(workoutLinkOf)
    },
    async reserveWorkoutLink(userId, sessionId, date) {
      // insertion sans écrasement : seule la synchro qui crée la ligne crée la séance chez Garmin
      const { data, error } = await db.from('garmin_workouts')
        .upsert({ user_id: userId, session_id: sessionId, date, hash: '', updated_at: now() }, { onConflict: 'user_id,session_id', ignoreDuplicates: true })
        .select('session_id')
      if (error) throw new Error('garmin_workouts: ' + error.message)
      return (data ?? []).length > 0
    },
    async saveWorkoutLink(l) {
      const { error } = await db.from('garmin_workouts').upsert({
        user_id: l.userId, session_id: l.sessionId, date: l.date, hash: l.hash, workout_id: l.workoutId ?? null, schedule_id: l.scheduleId ?? null,
        updated_at: new Date(l.updatedAt).toISOString(),
      }, { onConflict: 'user_id,session_id' })
      if (error) throw new Error('garmin_workouts: ' + error.message)
    },
    async deleteWorkoutLink(userId, sessionId) {
      const { error } = await db.from('garmin_workouts').delete().eq('user_id', userId).eq('session_id', sessionId)
      if (error) throw new Error('garmin_workouts: ' + error.message)
    },
    async deleteWorkoutLinks(userId) {
      const { error } = await db.from('garmin_workouts').delete().eq('user_id', userId)
      if (error) throw new Error('garmin_workouts: ' + error.message)
    },
  }
}
