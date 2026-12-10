// Retour de l'écran d'autorisation Garmin (Starter) : échange le code, enregistre les jetons chiffrés, demande le rattrapage, puis renvoie dans MIND.
// Déployée SANS vérification de jeton Supabase (`--no-verify-jwt`) : c'est Garmin qui redirige le navigateur ici ; le `state` signé protège l'appel.
// Adresse déclarée sur le portail Garmin : https://<projet>.supabase.co/functions/v1/garmin-callback
import { makeStarterDeps, starterConfig } from '../_garmin.ts'
import { toEurope } from '../_region.ts'
import { handleCallback } from '../../../shared/garmin/starter.ts'

Deno.serve(async (req) => {
  const eu = toEurope(req) // si la fonction a démarré hors d'Europe : renvoi en Irlande avant tout traitement
  if (eu) return eu
  const params = Object.fromEntries(new URL(req.url).searchParams)
  try {
    const out = await handleCallback(makeStarterDeps(), starterConfig(), params)
    return new Response(null, { status: 302, headers: { location: out.redirect } })
  } catch (e) {
    console.error('garmin-callback', e instanceof Error ? e.message : String(e)) // jamais de jeton dans ce message
    return new Response('La liaison a échoué. Retourne dans MIND et réessaie.', { status: 500 })
  }
})
