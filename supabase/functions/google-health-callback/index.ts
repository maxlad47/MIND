// Retour de l'écran de consentement Google : échange le code, enregistre les jetons chiffrés, première synchro, puis renvoie dans MIND.
// Déployée SANS vérification de jeton Supabase (`--no-verify-jwt`) : c'est Google qui redirige le navigateur ici ; le `state` signé protège l'appel.
import { makeGoogleDeps } from '../_google.ts'
import { handleCallback } from '../../../shared/google/handlers.ts'

Deno.serve(async (req) => {
  const params = Object.fromEntries(new URL(req.url).searchParams)
  try {
    const out = await handleCallback(makeGoogleDeps(), params)
    return new Response(null, { status: 302, headers: { location: out.redirect } })
  } catch {
    return new Response('La liaison a échoué. Retourne dans MIND et réessaie.', { status: 500 })
  }
})
