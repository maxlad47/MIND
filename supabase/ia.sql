-- MIND — quotas de l'IA. À exécuter UNE FOIS dans Supabase > SQL Editor (sans danger si relancé). Ne contient aucun secret.
-- Chaque appel aux fonctions ai-personalize / ai-weekly-analysis est noté ici : 20 par compte et 300 au total sur 24 h
-- (shared/ai-guard.ts). Sans cette table, les fonctions IA refusent tout appel (l'app garde alors le moteur de règles).
-- Inaccessible depuis l'app : RLS activée, aucune politique, droits retirés aux rôles de l'API publique.

create table if not exists public.ai_calls (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  at timestamptz not null default now()
);
create index if not exists ai_calls_user_at on public.ai_calls (user_id, at desc);
create index if not exists ai_calls_at on public.ai_calls (at desc);

alter table public.ai_calls enable row level security;
revoke all on public.ai_calls from anon, authenticated;
grant select, insert, delete on public.ai_calls to service_role;

-- Ménage : on ne garde que 7 jours d'historique (pg_cron est déjà activé pour la synchro Garmin).
select cron.schedule('mind-ai-calls-cleanup', '17 3 * * *', $$ delete from public.ai_calls where at < now() - interval '7 days' $$);
