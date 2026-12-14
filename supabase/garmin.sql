-- MIND — Garmin, accès officiel (Garmin Connect Developer Program, Starter). À exécuter dans Supabase > SQL Editor.
-- (Ne contient aucun secret : GARMIN_KEY_SECRET, GARMIN_CLIENT_ID/SECRET et GARMIN_PUSH_SECRET vivent dans les secrets Supabase.)

-- ============================================================ BLOC 1 : installation (fait en ligne ; sans danger si relancé)

-- Liaison Garmin de chaque utilisateur, jetons CHIFFRÉS (AES-GCM) par les Edge Functions. Jamais lisible depuis l'app :
-- RLS activée, aucune politique, et tous les droits retirés aux rôles de l'API publique.
create table if not exists public.integrations (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  provider text not null default 'garmin',
  key_enc text not null,                -- {jeton de renouvellement, permissions}, chiffré
  token_enc text,                       -- jeton d'accès de 24 h, chiffré lui aussi
  token_exp bigint,                     -- fin de validité du jeton d'accès (ms epoch)
  expires_at date not null,             -- fin de validité du jeton de renouvellement (~90 jours, renouvelé tout seul)
  last_sync timestamptz,
  status text not null default 'liee' check (status in ('liee', 'a_renouveler')),
  notified text[] not null default '{}',
  provider_user_id text,                -- identifiant Garmin de l'utilisateur
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.integrations enable row level security;
revoke all on public.integrations from anon, authenticated;
alter table public.integrations add column if not exists provider_user_id text;
create unique index if not exists integrations_garmin_user on public.integrations (provider_user_id) where provider = 'garmin';

-- Santé du jour reçue par notifications séparées (pas, sommeil, sports) : fusion atomique, jamais d'écrasement.
-- `sportsById` garde chaque activité une seule fois (une notification renvoyée n'est pas comptée deux fois) ;
-- `sports` et `sportKcal` (lus par l'app) en sont recalculés.
create or replace function public.garmin_merge_health(p_id text, p_client uuid, p_date text, p_patch jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare d jsonb; s jsonb;
begin
  insert into public.records (id, client_id, kind, data, updated_at)
    values ('hd:' || p_id, p_client, 'hd', jsonb_build_object('id', p_id, 'clientId', p_client, 'date', p_date), now())
    on conflict (id) do nothing;
  select data into d from public.records where id = 'hd:' || p_id and client_id = p_client for update;
  if d is null then raise exception 'garmin_merge_health : enregistrement % introuvable', p_id; end if;
  s := coalesce(d -> 'sportsById', '{}'::jsonb) || coalesce(p_patch -> 'sportsById', '{}'::jsonb);
  d := d || (p_patch - 'sportsById');
  if s <> '{}'::jsonb then
    d := d || jsonb_strip_nulls(jsonb_build_object(
      'sportsById', s,
      'sports', (select jsonb_agg(v -> 't') from jsonb_each(s) as e(k, v)),
      'sportKcal', (select sum((v ->> 'k')::numeric) from jsonb_each(s) as e(k, v) where v ? 'k')));
  end if;
  update public.records set data = d, updated_at = now() where id = 'hd:' || p_id;
end $$;
revoke all on function public.garmin_merge_health(text, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.garmin_merge_health(text, uuid, text, jsonb) to service_role;

-- ============================================================ BLOC 2 : nettoyage de l'ancienne méthode (clé personnelle) — une fois, sans danger si relancé
-- Arrête l'ancienne tâche planifiée (déjà supprimée le 10/12/2026), efface les clés personnelles restantes, les anciens états
-- de liaison (sans « via: starter ») et la table d'autorisation du coach, qui ne servaient qu'à la clé personnelle.
-- Les sorties et jours de santé déjà reçus restent.
select cron.unschedule(jobid) from cron.job where jobname = 'mind-garmin-sync';
delete from public.integrations where provider <> 'garmin';
delete from public.records where kind = 'gl' and coalesce(data ->> 'via', '') <> 'starter';
drop table if exists public.garmin_access;
alter table public.integrations alter column provider set default 'garmin';

-- ============================================================ BLOC 3 : séances du plan sur la montre (Training API) — sans danger si relancé
-- Correspondance séance MIND ↔ séance Garmin (et son placement dans le calendrier), pour mettre à jour ou retirer sans doublon.
-- `workout_id` vide = création en cours (réservation : deux synchros en même temps ne créent pas deux fois la même séance).
-- `hash` = empreinte du contenu envoyé : une séance inchangée n'est pas renvoyée. Jamais lisible depuis l'app (comme `integrations`).
create table if not exists public.garmin_workouts (
  user_id uuid not null references public.profiles (id) on delete cascade,
  session_id text not null,
  date date not null,
  hash text not null default '',
  workout_id bigint,
  schedule_id bigint,
  updated_at timestamptz not null default now(),
  primary key (user_id, session_id)
);
alter table public.garmin_workouts enable row level security;
revoke all on public.garmin_workouts from anon, authenticated;
-- Le serveur (Edge Functions, rôle service_role) doit pouvoir lire et écrire cette table : sur ce projet, les nouvelles tables
-- ne lui donnent aucun droit par défaut (vu le 14/12/2026 : « permission denied for table garmin_workouts »).
grant select, insert, update, delete on public.garmin_workouts to service_role;
