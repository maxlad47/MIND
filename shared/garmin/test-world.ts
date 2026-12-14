// Faux Garmin et fausse base pour les tests (starter.test.ts, workouts.test.ts) : réponses selon l'adresse, tout en mémoire.
import { encryptSecret } from './crypto'
import { STARTER, type HealthPatch, type StarterConfig, type StarterDeps, type StarterIntegration } from './starter'
import type { WorkoutLink } from './training'
import type { GarminLink, ImportedRun } from './types'

export const SECRET = btoa(String.fromCharCode(...new Uint8Array(32).fill(3)))
export const NOW = Date.parse('2026-12-10T12:00:00Z')
export const cfg: StarterConfig = { workoutUsers: ['u1'], clientId: 'cid', clientSecret: 'csec', redirectUri: 'https://x.test/functions/v1/garmin-callback', appUrl: 'https://app.test/MIND/', pushSecret: 'push-secret' }

export interface Call { url: string; method: string; body?: string; auth?: string }
/** Faux Garmin : répond selon l'adresse ; `routes` peut être remplacé par test. */
export function world(routes: Record<string, (c: Call) => { status: number; json?: unknown; bytes?: Uint8Array }> = {}) {
  const calls: Call[] = []
  const starters = new Map<string, StarterIntegration>()
  const links: GarminLink[] = []
  const runs = new Map<string, ImportedRun>()
  const health: HealthPatch[] = []
  const deleted: string[] = [], erased: string[] = [], notes: string[] = []
  /** Séances envoyées sur la montre, par « utilisateur|séance ». */
  const wlinks = new Map<string, WorkoutLink>()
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
      // `routes['*']` : réponse par défaut (adresses avec identifiant, ex. séances de la Training API)
      const r = (routes[key] ?? base[key] ?? routes['*'] ?? (() => ({ status: key.includes('/backfill/') ? 202 : 404 })))(c)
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
    getWorkoutLinks: async (u) => [...wlinks.values()].filter((l) => l.userId === u).map((l) => ({ ...l })),
    reserveWorkoutLink: async (u, sessionId, date) => {
      if (wlinks.has(`${u}|${sessionId}`)) return false
      wlinks.set(`${u}|${sessionId}`, { userId: u, sessionId, date, hash: '', updatedAt: NOW }); return true
    },
    saveWorkoutLink: async (l) => { wlinks.set(`${l.userId}|${l.sessionId}`, { ...l }) },
    deleteWorkoutLink: async (u, sessionId) => { wlinks.delete(`${u}|${sessionId}`) },
    deleteWorkoutLinks: async (u) => { for (const k of [...wlinks.keys()]) if (k.startsWith(`${u}|`)) wlinks.delete(k) },
  }
  return { deps, calls, starters, links, runs, health, deleted, erased, notes, wlinks }
}

export async function linked(w: ReturnType<typeof world>, userId = 'u1', garminUserId = 'g-1', permissions = ['ACTIVITY_EXPORT', 'HEALTH_EXPORT']) {
  w.starters.set(userId, { userId, garminUserId, permissions, status: 'liee', refreshEnc: await encryptSecret('RT', SECRET), refreshExp: NOW + 80 * 86400000, accessEnc: await encryptSecret('AT', SECRET), accessExp: NOW + 3600000 })
}
