// Notifications de Garmin (Starter) : sorties, fichiers .fit, pas, sommeil, désinscription, changement de permissions.
// Déployée SANS vérification de jeton Supabase (`--no-verify-jwt`). Garmin ne signe pas ses envois : l'adresse configurée sur le portail
// contient un secret, DANS LE CHEMIN (Garmin retire les paramètres `?…`, vu le 11/12/2026) :
//   https://<projet>.supabase.co/functions/v1/garmin-push/<GARMIN_PUSH_SECRET>
// Rien n'est jamais lu, traité, relayé ni journalisé hors d'Europe : hors d'Europe, la fonction répond tout de suite (307 vers l'Irlande,
// voir `pushGate`) sans ouvrir le corps du message.
import { env, makeStarterDeps, starterConfig } from '../_garmin.ts'
import { publicUrl } from '../_region.ts'
import { handlePush, pushGate, pushSecretOf } from '../../../shared/garmin/starter.ts'

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response(null, { status: 405 })
  const url = publicUrl(req, env('SUPABASE_URL')).toString()
  const gate = pushGate(url, Deno.env.get('SB_REGION') ?? '', env('GARMIN_PUSH_SECRET'))
  if (gate.action === 'refuser') return new Response(null, { status: gate.status })
  if (gate.action === 'europe') return new Response(null, { status: 307, headers: { location: gate.location } })
  try {
    const out = await handlePush(makeStarterDeps(), starterConfig(), { token: pushSecretOf(url), body: await req.json().catch(() => ({})) })
    // téléchargements (.fit, mode ping) après la réponse : Garmin attend un 200 rapide
    if (out.background) { if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(out.background); else await out.background }
    return Response.json({ received: out.received }, { status: out.status })
  } catch (e) {
    console.error('garmin-push', e instanceof Error ? e.message : String(e))
    return Response.json({ error: 'server' }, { status: 500 }) // Garmin renverra la notification plus tard
  }
})
