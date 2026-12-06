// Synchronisation Garmin (clé personnelle). Trois déclencheurs :
//   - la tâche planifiée toutes les 30 minutes (en-tête Authorization = clé service_role) → tous les comptes liés ;
//   - l'ouverture de l'app : { reason: 'open' }, au plus une fois toutes les 5 minutes par utilisateur ;
//   - le bouton « Synchroniser » : { reason: 'manual' }.
import { cors } from '../_cors.ts'
import { bearer, env, makeDeps } from '../_garmin.ts'
import { handleSync, syncAll } from '../../../shared/garmin/handlers.ts'

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const token = bearer(req)
    const deps = makeDeps()
    if (token && token === env('SUPABASE_SERVICE_ROLE_KEY')) return Response.json(await syncAll(deps), { headers: cors })
    const body = await req.json().catch(() => ({})) as { reason?: 'open' | 'manual' | 'probe' }
    // Diagnostic sans secret : ce que Garmin répond à CE serveur (fausse clé, faux jeton). 401 attendu ; autre chose = Garmin bloque le serveur.
    // À appeler avec ?forceFunctionRegion=<région> pour comparer les régions (voir GARMIN_REGION dans src/lib/garmin.ts).
    if (body.reason === 'probe') {
      // réservé à un compte connecté : la clé publique du site ne suffit pas
      if (!token || !(await deps.userFromJwt(token))) return Response.json({ error: 'unauthorized' }, { status: 401, headers: cors })
      const base = 'https://personal.connectapi.garmin.com'
      const probe = async (path: string, init: RequestInit) => {
        try {
          const r = await fetch(base + path, init)
          return { status: r.status, server: r.headers.get('server'), cfRay: r.headers.get('cf-ray'), body: (await r.text()).slice(0, 300) }
        } catch (e) { return { error: e instanceof Error ? e.message : String(e) } }
      }
      return Response.json({
        region: Deno.env.get('SB_REGION') ?? Deno.env.get('DENO_REGION') ?? null,
        token: await probe('/personalapitoken-service/personal-api/personal-api-key/token', { method: 'POST', headers: { Accept: '*/*', Authorization: 'ApiKey GCDC_fausse-cle-de-test' } }),
        list: await probe('/activitylist-service/activities/search/activities?start=0&limit=1', { headers: { Accept: 'application/json', Authorization: 'Bearer faux' } }),
      }, { headers: cors })
    }
    const out = await handleSync(deps, token, body.reason === 'open' ? 'open' : 'manual')
    return Response.json(out.body, { status: out.status, headers: cors })
  } catch (e) {
    console.error('garmin-personal-sync :', e instanceof Error ? e.message : e)
    return Response.json({ error: 'server', message: 'Synchronisation impossible pour le moment.' }, { status: 500, headers: cors })
  }
})
