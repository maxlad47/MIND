-- MIND — Garmin (clé personnelle). À exécuter UNE FOIS dans Supabase > SQL Editor.
-- (Ne contient aucun secret. Le secret GARMIN_KEY_SECRET vit dans les secrets Supabase, pas ici.)

-- ============================================================ BLOC 1 : tables (à exécuter d'abord)

-- Clé Garmin de chaque utilisateur, CHIFFRÉE (AES-GCM) par l'Edge Function. Jamais lisible depuis l'app :
-- RLS activée, aucune politique, et tous les droits retirés aux rôles de l'API publique.
create table if not exists public.integrations (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  provider text not null default 'garmin_personal',
  key_enc text not null,
  token_enc text,                       -- jeton d'accès de 24 h, chiffré lui aussi
  token_exp bigint,                     -- fin de validité du jeton (ms epoch)
  expires_at date not null,             -- expiration de la clé (choisie à la création chez Garmin)
  last_sync timestamptz,
  status text not null default 'liee' check (status in ('liee', 'a_renouveler')),
  notified text[] not null default '{}',-- rappels d'expiration déjà envoyés (j10, j2)
  provider_user_id text,                -- accès officiel Starter : identifiant Garmin de l'utilisateur
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.integrations enable row level security;
revoke all on public.integrations from anon, authenticated;

-- Autorisation donnée par le coach (interrupteur de la fiche client). Lue seulement par l'Edge Function ;
-- le coach la modifie via l'action « allow » de garmin-personal-link (un client ne peut donc pas se l'accorder).
create table if not exists public.garmin_access (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  allowed boolean not null default false
);
alter table public.garmin_access enable row level security;
revoke all on public.garmin_access from anon, authenticated;

-- ============================================================ BLOC 2 : (retiré) synchro de la clé personnelle
-- La clé personnelle Garmin a été remplacée par l'accès officiel Starter : Garmin envoie lui-même les données (garmin-push),
-- il n'y a plus rien à synchroniser. Voir BLOC 4 pour arrêter l'ancienne tâche planifiée.

-- ============================================================ BLOC 3 : accès officiel Starter (à exécuter AVANT d'activer Starter, sans danger si relancé)
-- Identifiant Garmin de l'utilisateur : relie une notification Garmin au compte MIND (un compte Garmin = un seul compte MIND).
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

-- ============================================================ BLOC 4 : retrait des clés personnelles (une fois tout le monde passé sur Starter)
-- Arrête la synchro toutes les 30 minutes (elle appelait garmin-personal-sync, aux États-Unis) et efface les clés personnelles restantes.
-- Sans danger si relancé, ou si la tâche est déjà supprimée (c'est le cas depuis le 10/12/2026).
select cron.unschedule(jobid) from cron.job where jobname = 'mind-garmin-sync';
delete from public.integrations where provider = 'garmin_personal';
