// Pesées venues du raccourci iPhone (Apple Santé → MIND), et gestion de la clé de raccourci depuis l'app.
// Déploiement : npx supabase functions deploy poids --no-verify-jwt
//   (le raccourci n'a pas de session Supabase : c'est sa clé mind_… qui l'identifie ; les actions de l'app vérifient la session ici même).
//
//   POST /functions/v1/poids?cle=mind_…   { "kg": 72.4, "fat": 18.2, "date": "2026-11-30" }   ← raccourci (fat et date facultatifs)
//   POST /functions/v1/poids              { "action": "create" | "revoke" } + session Supabase    ← app
import { createClient } from '@supabase/supabase-js'
import { cors } from '../_cors.ts'
import { bearer, env } from '../_garmin.ts'
import { handlePush, handleTokenAction, isShortcutToken, type PoidsDeps } from '../../../shared/poids-server.ts'

function makeDeps(): PoidsDeps {
  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } })
  const check = (what: string, error: { message: string } | null) => { if (error) throw new Error(`${what}: ${error.message}`) }
  return {
    async userFromJwt(jwt) { const { data } = await db.auth.getUser(jwt); return data.user ? { id: data.user.id } : null },
    async saveTokenHash(userId, hash) { const { error } = await db.from('shortcut_tokens').upsert({ user_id: userId, token_hash: hash, created_at: new Date().toISOString(), last_used: null }); check('shortcut_tokens', error) },
    async deleteToken(userId) { const { error } = await db.from('shortcut_tokens').delete().eq('user_id', userId); check('shortcut_tokens', error) },
    async userFromTokenHash(hash) { const { data } = await db.from('shortcut_tokens').select('user_id').eq('token_hash', hash).maybeSingle(); return data?.user_id ?? null },
    async markUsed(userId, at) { await db.from('shortcut_tokens').update({ last_used: at }).eq('user_id', userId) },
    async upsertWeight(w) { const { error } = await db.from('records').upsert({ id: `wt:${w.id}`, client_id: w.clientId, kind: 'wt', data: w, updated_at: new Date().toISOString() }); check('records', error) },
    randomBytes: (n) => crypto.getRandomValues(new Uint8Array(n)),
    now: () => Date.now(),
  }
}

/** Le raccourci envoie du JSON, ou parfois un simple texte (« 72,4 ») ou un formulaire. */
async function readBody(req: Request): Promise<unknown> {
  const text = await req.text().catch(() => '')
  if (!text.trim()) return {}
  try { return JSON.parse(text) } catch { /* pas du JSON */ }
  if (text.includes('=')) return Object.fromEntries(new URLSearchParams(text))
  return { kg: text.trim() }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return Response.json({ error: 'method', message: 'Utilise POST.' }, { status: 405, headers: cors })
  try {
    const url = new URL(req.url)
    const auth = bearer(req)
    const body = await readBody(req)
    // La clé peut arriver par ?cle=, par l'en-tête, dans le corps, ou encodée dans le chemin (Raccourcis encode parfois le « ? »).
    let raw = req.url
    try { raw = decodeURIComponent(req.url) } catch { /* adresse mal encodée : on cherche dans la brute */ }
    const inUrl = raw.match(/mind_[\w-]{20,}/)?.[0]
    const inBody = typeof (body as { cle?: unknown }).cle === 'string' ? (body as { cle: string }).cle : undefined
    const cle = url.searchParams.get('cle') ?? inUrl ?? (isShortcutToken(auth) ? auth : undefined) ?? inBody
    // Pas de clé et pas de session de l'app : on dit ce qui a été reçu (sans jamais renvoyer de clé), pour aider à régler le raccourci.
    if (!cle && !(auth && auth.split('.').length === 3)) {
      const keys = [...url.searchParams.keys()].join(', ') || 'aucun'
      return Response.json({ error: 'no_key', message: `Clé absente de l'adresse. Reçu : chemin ${url.pathname}, paramètres : ${keys}, « mind_ » présent : ${req.url.includes('mind_') ? 'oui' : 'non'}. Recolle l'adresse complète copiée dans MIND.` }, { status: 401, headers: cors })
    }
    const deps = makeDeps()
    const out = cle
      ? await handlePush(deps, cle, body, url.searchParams.get('tz') ?? undefined)
      : await handleTokenAction(deps, auth, (body as { action?: unknown }).action)
    return Response.json(out.body, { status: out.status, headers: cors })
  } catch {
    return Response.json({ error: 'server', message: 'MIND n\'a pas pu enregistrer la pesée. Réessaie plus tard.' }, { status: 500, headers: cors })
  }
})
