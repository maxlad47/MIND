// TEMPORAIRE — test « Garmin accepte-t-il nos serveurs ? » avant de brancher Starter. À supprimer juste après (supabase functions delete garmin-probe).
// Appelée avec ?forceFunctionRegion=<région>. Aucune donnée personnelle : seulement des demandes volontairement fausses, dont on regarde le CODE de réponse.
//   - token    : demande de jeton de l'API officielle avec nos vrais identifiants d'app et un faux code → 400 attendu (401 = identifiants d'app faux) ;
//   - userId   : API officielle avec un faux jeton → 400 ou 401 attendu ;
//   - personal : témoin, clé personnelle (bloquée depuis le 4/12 en Europe) avec une fausse clé → 401 attendu si le serveur n'est pas bloqué.
// Un 5xx, un 403 ou une page HTML depuis l'Europe, alors que us-east-1 répond 4xx = Garmin bloque ce serveur.
// Déployée SANS vérification de jeton Supabase : elle ne lit ni n'écrit rien, et ne renvoie aucun secret.
const probe = async (url: string, init: RequestInit) => {
  const t0 = Date.now()
  try {
    const r = await fetch(url, { ...init, signal: AbortSignal.timeout(15000) })
    const body = (await r.text()).replace(/\s+/g, ' ').slice(0, 160)
    return { status: r.status, type: r.headers.get('content-type'), ms: Date.now() - t0, body }
  } catch (e) { return { error: e instanceof Error ? e.message : String(e), ms: Date.now() - t0 } }
}

Deno.serve(async () => {
  const id = Deno.env.get('GARMIN_CLIENT_ID') ?? 'faux', secret = Deno.env.get('GARMIN_CLIENT_SECRET') ?? 'faux'
  const form = new URLSearchParams({ grant_type: 'authorization_code', code: 'faux-code-de-test', code_verifier: 'x'.repeat(43), client_id: id, client_secret: secret, redirect_uri: `${Deno.env.get('SUPABASE_URL')}/functions/v1/garmin-callback` })
  return Response.json({
    region: Deno.env.get('SB_REGION') ?? null,
    appKeys: id !== 'faux',
    token: await probe('https://connectapi.garmin.com/di-oauth2-service/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: form.toString() }),
    userId: await probe('https://apis.garmin.com/wellness-api/rest/user/id', { headers: { Authorization: 'Bearer eyJhbGciOiJSUzI1NiJ9.e30.faux', accept: 'application/json' } }),
    personal: await probe('https://personal.connectapi.garmin.com/personalapitoken-service/personal-api/personal-api-key/token', { method: 'POST', headers: { Accept: '*/*', Authorization: 'ApiKey GCDC_fausse-cle-de-test' } }),
  })
})
