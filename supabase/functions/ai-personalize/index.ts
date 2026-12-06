// Edge Function — couche IA (personalize). La clé Anthropic reste ici (secret Supabase), jamais dans le front.
// Réservée aux comptes connectés, avec quotas (voir supabase/functions/_ai.ts et shared/ai-guard.ts).
// Déploiement : npx supabase functions deploy ai-personalize --import-map supabase/functions/deno.json
import { serveAI } from '../_ai.ts'

serveAI('personalize')
