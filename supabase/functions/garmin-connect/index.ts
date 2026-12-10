// Accès officiel Garmin (Starter). Actions : { action: 'connect', returnPath } → adresse de l'écran Garmin ;
// { action: 'unlink', clientId? } → prévient Garmin (désinscription), efface jetons et données Garmin (coach : pour un client).
// Aucun jeton n'est jamais renvoyé au navigateur. Voir shared/garmin/starter.ts.
import { cors } from '../_cors.ts'
import { bearer, makeStarterDeps, starterConfig } from '../_garmin.ts'
import { handleConnect, type ConnectRequest } from '../../../shared/garmin/starter.ts'

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return new Response('method not allowed', { status: 405, headers: cors })
  try {
    const out = await handleConnect(makeStarterDeps(), starterConfig(), bearer(req), (await req.json()) as ConnectRequest)
    return Response.json(out.body, { status: out.status, headers: cors })
  } catch (e) {
    console.error('garmin-connect', e instanceof Error ? e.message : String(e))
    return Response.json({ error: 'server', message: 'Une erreur est survenue. Réessaie dans un instant.' }, { status: 500, headers: cors })
  }
})
