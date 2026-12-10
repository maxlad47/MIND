// Notifications de Garmin (Starter) : sorties, fichiers .fit, pas, sommeil, désinscription, changement de permissions.
// Déployée SANS vérification de jeton Supabase (`--no-verify-jwt`). Garmin ne signe pas ses envois : l'adresse configurée sur le portail
// contient un secret, et force l'Irlande (sinon la fonction tournerait près des serveurs de Garmin, aux États-Unis) :
// https://<projet>.supabase.co/functions/v1/garmin-push?token=<GARMIN_PUSH_SECRET>&forceFunctionRegion=eu-west-1
import { makeStarterDeps, starterConfig } from '../_garmin.ts'
import { handlePush } from '../../../shared/garmin/starter.ts'

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response(null, { status: 405 })
  try {
    const out = await handlePush(makeStarterDeps(), starterConfig(), { token: new URL(req.url).searchParams.get('token') ?? undefined, body: await req.json().catch(() => ({})) })
    // téléchargements (.fit, mode ping) après la réponse : Garmin attend un 200 rapide
    if (out.background) { if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(out.background); else await out.background }
    return Response.json({ received: out.received }, { status: out.status })
  } catch (e) {
    console.error('garmin-push', e instanceof Error ? e.message : String(e))
    return Response.json({ error: 'server' }, { status: 500 }) // Garmin renverra la notification plus tard
  }
})
