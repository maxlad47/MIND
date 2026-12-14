// Séances du plan sur la montre Garmin (Training API). Action : { action: 'sync', today, items } → l'app envoie les séances de course
// des 7 prochains jours, déjà converties ; le serveur crée, met à jour, déplace ou retire chez Garmin (shared/garmin/workout-sync.ts).
// Appelée avec ?forceFunctionRegion=eu-west-1 (src/lib/garmin.ts) ; si elle démarre quand même hors d'Europe, elle refuse sans rien lire.
// Aucun jeton n'est renvoyé au navigateur ; rien ne part vers l'IA.
import { cors } from '../_cors.ts'
import { bearer, makeStarterDeps, starterConfig } from '../_garmin.ts'
import { handleWorkouts, type WorkoutSyncRequest } from '../../../shared/garmin/workout-sync.ts'

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return new Response('method not allowed', { status: 405, headers: cors })
  if (!(Deno.env.get('SB_REGION') ?? '').startsWith('eu-')) {
    return Response.json({ error: 'region', message: 'Service indisponible pour le moment. Réessaie dans un instant.' }, { status: 503, headers: cors })
  }
  try {
    const out = await handleWorkouts(makeStarterDeps(), starterConfig(), bearer(req), (await req.json().catch(() => ({}))) as WorkoutSyncRequest)
    return Response.json(out.body, { status: out.status, headers: cors })
  } catch (e) {
    console.error('garmin-workouts', e instanceof Error ? e.message : String(e)) // jamais de jeton dans ce message
    return Response.json({ error: 'server', message: 'Envoi des séances impossible pour le moment.' }, { status: 500, headers: cors })
  }
})
