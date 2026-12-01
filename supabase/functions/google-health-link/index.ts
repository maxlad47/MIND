// Liaison Google Health. Actions : { action: 'connect', returnPath } → adresse de l'écran Google · { action: 'unlink' }
// · { action: 'allow', clientId, allowed } (coach seulement). Aucun jeton n'est jamais renvoyé au navigateur.
import { cors } from '../_cors.ts'
import { bearer, makeGoogleDeps } from '../_google.ts'
import { handleLink, type LinkRequest } from '../../../shared/google/handlers.ts'

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return new Response('method not allowed', { status: 405, headers: cors })
  try {
    const out = await handleLink(makeGoogleDeps(), bearer(req), (await req.json()) as LinkRequest)
    return Response.json(out.body, { status: out.status, headers: cors })
  } catch (e) {
    console.error('google-health-link', e instanceof Error ? e.message : String(e))
    return Response.json({ error: 'server', message: 'Une erreur est survenue. Réessaie dans un instant.' }, { status: 500, headers: cors })
  }
})
