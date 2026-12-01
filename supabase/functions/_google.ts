// Branchement Supabase des handlers Google Health (shared/google/handlers.ts). Utilise la clé service_role : jamais dans le front.
// Jetons Google chiffrés (AES-GCM, même secret GARMIN_KEY_SECRET) dans `google_health_integrations`, inaccessible à l'API publique.
import { createClient } from '@supabase/supabase-js'
import type { GoogleDeps, GoogleIntegration } from '../../shared/google/handlers.ts'
import type { GarminLink, HealthDay, ImportedRun } from '../../shared/garmin/types.ts'
import { env, makeDeps as garminDeps } from './_garmin.ts'

export { bearer, env } from './_garmin.ts'

interface Row { user_id: string; health_user_id: string | null; refresh_enc: string; access_enc: string | null; access_exp: number | null; scopes: string[] | null; last_sync: string | null; status: 'liee' | 'a_renouveler' }
const fromRow = (r: Row): GoogleIntegration => ({
  userId: r.user_id, healthUserId: r.health_user_id ?? undefined, refreshEnc: r.refresh_enc, accessEnc: r.access_enc ?? undefined,
  accessExp: r.access_exp ?? undefined, scopes: r.scopes ?? [], lastSync: r.last_sync ?? undefined, status: r.status,
})

export function makeGoogleDeps(): GoogleDeps {
  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } })
  const g = garminDeps() // mêmes écritures d'enregistrements (sorties, santé), profils et notifications que Garmin
  const now = () => new Date().toISOString()
  return {
    userFromJwt: g.userFromJwt,
    async getIntegration(userId) {
      const { data } = await db.from('google_health_integrations').select('*').eq('user_id', userId).maybeSingle()
      return data ? fromRow(data as Row) : null
    },
    async userByHealthId(id) {
      const { data } = await db.from('google_health_integrations').select('user_id').eq('health_user_id', id).maybeSingle()
      return (data?.user_id as string | undefined) ?? null
    },
    async saveIntegration(i) {
      const { error } = await db.from('google_health_integrations').upsert({
        user_id: i.userId, health_user_id: i.healthUserId ?? null, refresh_enc: i.refreshEnc, access_enc: i.accessEnc ?? null, access_exp: i.accessExp ?? null,
        scopes: i.scopes, last_sync: i.lastSync ?? null, status: i.status, updated_at: now(),
      })
      if (error) throw new Error('google_health_integrations: ' + error.message)
    },
    async deleteIntegration(userId) { await db.from('google_health_integrations').delete().eq('user_id', userId) },
    async listIntegrations() {
      const { data } = await db.from('google_health_integrations').select('*').eq('status', 'liee')
      return ((data ?? []) as Row[]).map(fromRow)
    },
    async isAllowed(userId) {
      const { data } = await db.from('google_health_access').select('allowed').eq('user_id', userId).maybeSingle()
      return !!data?.allowed
    },
    async setAllowed(userId, allowed) { await db.from('google_health_access').upsert({ user_id: userId, allowed }) },
    insertRunsIfMissing: (runs: ImportedRun[]) => g.insertRunsIfMissing(runs),
    existingRunIds: g.existingRunIds,
    upsertHealth: (days: HealthDay[]) => g.upsertHealth(days),
    async writeLink(l: GarminLink) {
      const { error } = await db.from('records').upsert({ id: `gh:${l.clientId}`, client_id: l.clientId, kind: 'gh', data: l, updated_at: now() })
      if (error) throw new Error('records: ' + error.message)
    },
    coachIds: g.coachIds,
    firstName: g.firstName,
    notify: g.notify,
    secret: env('GARMIN_KEY_SECRET'),
    oauth: { clientId: env('GOOGLE_HEALTH_CLIENT_ID'), clientSecret: env('GOOGLE_HEALTH_CLIENT_SECRET'), redirectUri: `${env('SUPABASE_URL')}/functions/v1/google-health-callback` },
    appUrl: env('APP_URL'),
    fetch: (url, init) => fetch(url, init),
    now: () => Date.now(),
  }
}
