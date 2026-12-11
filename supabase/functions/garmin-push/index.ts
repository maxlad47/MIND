// Notifications de Garmin (Starter) : sorties, fichiers .fit, pas, sommeil, désinscription, changement de permissions.
// Déployée SANS vérification de jeton Supabase (`--no-verify-jwt`). Garmin ne signe pas ses envois : l'adresse configurée sur le portail
// contient un secret, DANS LE CHEMIN (Garmin retire les paramètres `?…`, vu le 11/12/2026) :
//   https://<projet>.supabase.co/functions/v1/garmin-push/<GARMIN_PUSH_SECRET>
// Garmin appelle depuis les États-Unis : Supabase lance alors la fonction là-bas, et on ne peut pas lui imposer l'Irlande (pas de `?`).
// Hors d'Europe, la fonction ne lit RIEN : elle contrôle le secret et renvoie le message brut, tel quel, à elle-même en Irlande
// (forceFunctionRegion=eu-west-1), où il est lu et enregistré. Rien n'est écrit ni journalisé hors d'Europe.
import { env, makeStarterDeps, starterConfig } from '../_garmin.ts'
import { handlePush, pushSecretOf, sameSecret } from '../../../shared/garmin/starter.ts'

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response(null, { status: 405 })
  const token = pushSecretOf(req.url)
  const region = Deno.env.get('SB_REGION') ?? ''
  if (region && !region.startsWith('eu-')) {
    if (!token || !sameSecret(token, env('GARMIN_PUSH_SECRET'))) return new Response(null, { status: 401 })
    const r = await fetch(`${env('SUPABASE_URL')}/functions/v1/garmin-push/${token}?forceFunctionRegion=eu-west-1`, {
      method: 'POST', headers: { 'content-type': req.headers.get('content-type') ?? 'application/json' }, body: await req.arrayBuffer(),
    })
    return new Response(await r.text(), { status: r.status, headers: { 'content-type': 'application/json' } })
  }
  try {
    const out = await handlePush(makeStarterDeps(), starterConfig(), { token, body: await req.json().catch(() => ({})) })
    // téléchargements (.fit, mode ping) après la réponse : Garmin attend un 200 rapide
    if (out.background) { if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(out.background); else await out.background }
    return Response.json({ received: out.received }, { status: out.status })
  } catch (e) {
    console.error('garmin-push', e instanceof Error ? e.message : String(e))
    return Response.json({ error: 'server' }, { status: 500 }) // Garmin renverra la notification plus tard
  }
})
