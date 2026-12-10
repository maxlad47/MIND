// Synchronisation Google Health. Déclencheurs : tâche planifiée toutes les 30 minutes (clé service_role) → tous les comptes liés ;
// notifications Google relayées par google-health-webhook (clé service_role + { notifications }) → les comptes concernés ;
// ouverture de l'app { reason: 'open' } (au plus une fois par minute) ; bouton « Synchroniser » { reason: 'manual' }.
// Appelée avec ?forceFunctionRegion=eu-west-1 : les données de santé ne sont traitées qu'en Irlande.
import { cors } from '../_cors.ts'
import { bearer, env, makeGoogleDeps } from '../_google.ts'
import { handleSync, syncAll, syncFromWebhook, targetsFromNotifications } from '../../../shared/google/handlers.ts'

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const token = bearer(req)
    const deps = makeGoogleDeps()
    const body = await req.json().catch(() => ({})) as { reason?: 'open' | 'manual'; notifications?: unknown }
    if (token && token === env('SUPABASE_SERVICE_ROLE_KEY')) {
      if (!Array.isArray(body.notifications)) return Response.json(await syncAll(deps), { headers: cors })
      let synced = 0
      for (const t of await targetsFromNotifications(deps, body.notifications)) {
        try { if (await syncFromWebhook(deps, t)) synced++ } catch { /* la synchro planifiée rattrapera */ }
      }
      return Response.json({ synced }, { headers: cors })
    }
    const out = await handleSync(deps, token, body.reason === 'open' ? 'open' : 'manual')
    return Response.json(out.body, { status: out.status, headers: cors })
  } catch (e) {
    console.error('google-health-sync', e instanceof Error ? e.message : String(e))
    return Response.json({ error: 'server', message: 'Synchronisation impossible pour le moment.' }, { status: 500, headers: cors })
  }
})
