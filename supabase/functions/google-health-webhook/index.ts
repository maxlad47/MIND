// Notifications Google Health (« il y a du nouveau pour tel compte ») : réponse immédiate, puis synchro du compte en arrière-plan.
// Déployée SANS vérification de jeton Supabase (`--no-verify-jwt`) : le contrôle est le secret GOOGLE_HEALTH_WEBHOOK_SECRET,
// que Google renvoie tel quel dans l'en-tête Authorization (configuré une fois sur l'abonné, voir MISE_EN_LIGNE.md).
// Google peut appeler depuis les États-Unis, et la fonction tourne alors là-bas : elle ne lit RIEN en base et ne touche à aucune
// donnée de santé. Elle contrôle le secret et passe la notification brute à google-health-sync, forcée en Irlande (eu-west-1).
import { env } from '../_google.ts'
import { webhookAck } from '../../../shared/google/handlers.ts'

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response(null, { status: 405 })
  const ack = webhookAck(env('GOOGLE_HEALTH_WEBHOOK_SECRET'), { authorization: req.headers.get('authorization') ?? undefined, body: await req.json().catch(() => null) })
  if (ack.notifications?.length) {
    const work = fetch(`${env('SUPABASE_URL')}/functions/v1/google-health-sync?forceFunctionRegion=eu-west-1`, {
      method: 'POST',
      headers: { authorization: `Bearer ${env('SUPABASE_SERVICE_ROLE_KEY')}`, 'content-type': 'application/json' },
      body: JSON.stringify({ notifications: ack.notifications }),
    }).then((r) => r.body?.cancel()).catch(() => { /* la synchro planifiée rattrapera */ })
    if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(work)
    else await work
  }
  return new Response(null, { status: ack.status })
})
