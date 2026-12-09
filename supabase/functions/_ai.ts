// Branchement Supabase commun aux deux fonctions IA : garde (comptes autorisés, compte connecté, taille, quotas), puis appel à Claude.
// Les quotas vivent dans la table `ai_calls` (supabase/ia.sql) : si elle manque, la fonction refuse (jamais d'appel non compté).
import { createClient } from '@supabase/supabase-js'
import { handleAI, type AIRoute } from '../../shared/ai-core.ts'
import { guardAI, parseAllowedUsers, type AIGuardDeps } from '../../shared/ai-guard.ts'
import { cors } from './_cors.ts'
import { bearer, env } from './_garmin.ts'

function makeDeps(): AIGuardDeps {
  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } })
  return {
    allowedUsers: parseAllowedUsers(Deno.env.get('AI_ALLOWED_USERS')), // absent → personne
    async userFromJwt(jwt) { const { data } = await db.auth.getUser(jwt); return data.user ? { id: data.user.id } : null },
    async countCalls(userId, since) {
      let q = db.from('ai_calls').select('id', { count: 'exact', head: true }).gte('at', since)
      if (userId) q = q.eq('user_id', userId)
      const { count, error } = await q
      if (error) throw new Error('ai_calls: ' + error.message)
      return count ?? 0
    },
    async recordCall(userId) {
      const { error } = await db.from('ai_calls').insert({ user_id: userId })
      if (error) throw new Error('ai_calls: ' + error.message)
    },
    now: () => Date.now(),
  }
}

export function serveAI(route: AIRoute) {
  Deno.serve(async (req) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
    if (req.method !== 'POST') return Response.json({ error: 'method' }, { status: 405, headers: cors })
    try {
      const g = await guardAI(makeDeps(), bearer(req), await req.text())
      if (!g.ok) return Response.json({ error: g.error }, { status: g.status, headers: cors })
      const out = await handleAI(route, g.body, Deno.env.get('ANTHROPIC_API_KEY'))
      return Response.json(out.json, { status: out.status, headers: cors })
    } catch (e) {
      console.error(`ai-${route}`, e instanceof Error ? e.message : String(e)) // jamais le corps ni la clé
      return Response.json({ error: 'server' }, { status: 503, headers: cors })
    }
  })
}
