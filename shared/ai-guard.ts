// Garde des Edge Functions IA : c'est elle qui empêche d'utiliser la clé Anthropic depuis l'extérieur.
// La clé publique Supabase est dans le site (c'est normal) : elle ne doit donc JAMAIS suffire pour faire parler Claude.
//   0) IA FERMÉE PAR DÉFAUT : seuls les comptes listés dans le secret AI_ALLOWED_USERS (ids séparés par des virgules)
//      y ont droit. Secret absent ou vide → personne, même connecté, même si les fonctions sont déployées ;
//   1) un vrai compte connecté (jeton de session vérifié par Supabase) ;
//   2) une requête courte (le résumé envoyé par l'app fait quelques Ko) ;
//   3) un quota par compte et un plafond global sur 24 h : même un compte volé ne peut pas vider le crédit.

export const AI_MAX_BODY = 32_000 // octets
export const AI_PER_USER_DAY = 20
export const AI_GLOBAL_DAY = 300

/** Lit AI_ALLOWED_USERS : « id1, id2 » → ['id1', 'id2']. Absent ou vide → [] (personne). */
export function parseAllowedUsers(raw: string | undefined): string[] {
  return (raw ?? '').split(',').map((x) => x.trim()).filter(Boolean)
}

/** Ce compte a-t-il le droit de faire parler Claude ? Liste vide → non, pour tout le monde. */
export function aiAllowed(allowed: readonly string[], userId: string): boolean {
  return allowed.length > 0 && allowed.includes(userId)
}

export interface AIGuardDeps {
  /** Comptes autorisés (secret AI_ALLOWED_USERS). Vide → l'IA refuse tout le monde. */
  allowedUsers: readonly string[]
  userFromJwt(jwt: string): Promise<{ id: string } | null>
  /** Nombre d'appels depuis `sinceISO` : d'un compte, ou de tous (userId null). */
  countCalls(userId: string | null, sinceISO: string): Promise<number>
  recordCall(userId: string): Promise<void>
  now(): number
}

export type AIGuardResult = { ok: true; userId: string; body: unknown } | { ok: false; status: number; error: string }

export async function guardAI(deps: AIGuardDeps, jwt: string | undefined, rawBody: string): Promise<AIGuardResult> {
  if (deps.allowedUsers.length === 0) return { ok: false, status: 403, error: 'ai_disabled' } // fermée : on ne regarde même pas le jeton
  if (!jwt || jwt.split('.').length !== 3) return { ok: false, status: 401, error: 'unauthorized' }
  const user = await deps.userFromJwt(jwt).catch(() => null)
  if (!user) return { ok: false, status: 401, error: 'unauthorized' }
  if (!aiAllowed(deps.allowedUsers, user.id)) return { ok: false, status: 403, error: 'ai_disabled' }
  if (new TextEncoder().encode(rawBody).length > AI_MAX_BODY) return { ok: false, status: 413, error: 'too_large' }
  let body: unknown
  try { body = rawBody.trim() ? JSON.parse(rawBody) : {} } catch { return { ok: false, status: 400, error: 'bad_json' } }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { ok: false, status: 400, error: 'bad_json' }
  const since = new Date(deps.now() - 24 * 3600 * 1000).toISOString()
  if ((await deps.countCalls(user.id, since)) >= AI_PER_USER_DAY) return { ok: false, status: 429, error: 'quota' }
  if ((await deps.countCalls(null, since)) >= AI_GLOBAL_DAY) return { ok: false, status: 429, error: 'quota' }
  await deps.recordCall(user.id)
  return { ok: true, userId: user.id, body }
}

/** Comparaison à temps constant (secret de la tâche planifiée). */
export function sameSecret(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b)
  let diff = x.length ^ y.length
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0)
  return diff === 0
}
