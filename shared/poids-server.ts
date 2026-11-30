// Réception des pesées par raccourci iPhone (Apple Santé → MIND). Logique pure, dépendances injectées : testable sans Supabase.
//
// Chaque personne crée dans l'app une « clé de raccourci » (mind_…). Le serveur n'en garde que l'empreinte SHA-256 :
// une clé volée dans la base est inutilisable, et en créer une nouvelle invalide l'ancienne. La clé ne permet QUE d'ajouter une pesée.
import { parseWeight, weightIdOf, type WeightEntry } from './poids.ts'

export const TOKEN_PREFIX = 'mind_'

export interface PoidsDeps {
  userFromJwt(jwt: string): Promise<{ id: string } | null>
  saveTokenHash(userId: string, hash: string): Promise<void>
  deleteToken(userId: string): Promise<void>
  userFromTokenHash(hash: string): Promise<string | null>
  markUsed(userId: string, at: string): Promise<void>
  upsertWeight(w: WeightEntry): Promise<void>
  randomBytes(n: number): Uint8Array
  now(): number
}

export interface Reply { status: number; body: Record<string, unknown> }
const fail = (status: number, error: string, message: string): Reply => ({ status, body: { error, message } })

const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')
export async function sha256Hex(s: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))
  return [...d].map((x) => x.toString(16).padStart(2, '0')).join('')
}
export const isShortcutToken = (t: string | undefined): t is string => !!t && t.startsWith(TOKEN_PREFIX) && t.length >= 30 && t.length <= 80 && /^[\w-]+$/.test(t)

/** Depuis l'app (session Supabase) : créer une clé (affichée une seule fois) ou la supprimer. */
export async function handleTokenAction(deps: PoidsDeps, jwt: string | undefined, action: unknown): Promise<Reply> {
  const user = jwt ? await deps.userFromJwt(jwt) : null
  if (!user) return fail(401, 'unauthorized', 'Connecte-toi pour continuer.')
  if (action === 'revoke') { await deps.deleteToken(user.id); return { status: 200, body: { ok: true } } }
  if (action !== 'create') return fail(400, 'bad_request', 'Action inconnue.')
  const token = TOKEN_PREFIX + b64url(deps.randomBytes(24))
  await deps.saveTokenHash(user.id, await sha256Hex(token))
  return { status: 200, body: { ok: true, token } }
}

/** Depuis le raccourci : une pesée. Jour sans pesée : réponse 200 « rien à faire », pour ne pas afficher d'erreur sur l'iPhone. */
export async function handlePush(deps: PoidsDeps, token: string | undefined, body: unknown, timeZone?: string): Promise<Reply> {
  if (!isShortcutToken(token)) return fail(401, 'bad_token', 'Clé de raccourci absente ou invalide. Recrée-la dans MIND (Profil → Poids).')
  const userId = await deps.userFromTokenHash(await sha256Hex(token))
  if (!userId) return fail(401, 'bad_token', 'Cette clé a été remplacée ou supprimée. Recrée-la dans MIND (Profil → Poids).')
  const now = deps.now()
  const p = parseWeight(body, now, timeZone)
  if (!p.ok) return p.error === 'empty' ? { status: 200, body: { ok: true, skipped: true, message: p.message } } : fail(400, 'invalid', p.message)
  const at = new Date(now).toISOString()
  await deps.upsertWeight({ id: weightIdOf(userId, p.date), clientId: userId, date: p.date, kg: p.kg, ...(p.fatPct !== undefined ? { fatPct: p.fatPct } : {}), source: 'sante', at })
  await deps.markUsed(userId, at)
  return { status: 200, body: { ok: true, date: p.date, kg: p.kg, message: `Pesée reçue : ${String(p.kg).replace('.', ',')} kg` } }
}
