// Retour de l'écran de consentement Google : échange le code, enregistre les jetons chiffrés, première synchro, puis renvoie dans MIND.
// Déployée SANS vérification de jeton Supabase (`--no-verify-jwt`) : c'est Google qui redirige le navigateur ici ; le `state` signé protège l'appel.
import { makeGoogleDeps } from '../_google.ts'
import { toEurope } from '../_region.ts'
import { handleCallback } from '../../../shared/google/handlers.ts'

Deno.serve(async (req) => {
  const eu = toEurope(req) // si la fonction a démarré hors d'Irlande : renvoi en Irlande avant tout traitement
  if (eu) return eu
  const params = Object.fromEntries(new URL(req.url).searchParams)
  try {
    const out = await handleCallback(makeGoogleDeps(), params)
    return new Response(null, { status: 302, headers: { location: out.redirect } })
  } catch (e) {
    console.error('google-health-callback', e instanceof Error ? e.message : String(e)) // jamais de jeton dans ce message
    return new Response('La liaison a échoué. Retourne dans MIND et réessaie.', { status: 500 })
  }
})
