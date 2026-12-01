// Notifications Google Health (« il y a du nouveau pour tel compte ») : réponse immédiate, puis synchro du compte en arrière-plan.
// Déployée SANS vérification de jeton Supabase (`--no-verify-jwt`) : le contrôle est le secret GOOGLE_HEALTH_WEBHOOK_SECRET,
// que Google renvoie tel quel dans l'en-tête Authorization (configuré une fois sur l'abonné, voir supabase/google-health.sql).
import { env, makeGoogleDeps } from '../_google.ts'
import { handleWebhook, syncFromWebhook } from '../../../shared/google/handlers.ts'

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response(null, { status: 405 })
  const deps = makeGoogleDeps()
  const out = await handleWebhook(deps, env('GOOGLE_HEALTH_WEBHOOK_SECRET'), { authorization: req.headers.get('authorization') ?? undefined, body: await req.json().catch(() => null) })
  if (out.targets.length) {
    const work = (async () => { for (const t of out.targets) { try { await syncFromWebhook(deps, t) } catch { /* la synchro planifiée rattrapera */ } } })()
    if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(work)
    else await work
  }
  return new Response(null, { status: out.status })
})
