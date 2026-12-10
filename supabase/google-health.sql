-- MIND — Google Health (Fitbit, Pixel Watch). À exécuter dans Supabase > SQL Editor, APRÈS garmin.sql et securite.sql.
-- (Ne contient aucun secret.)

-- ============================================================ BLOC 1 : tables + protection (à exécuter d'abord, sans danger si relancé)

-- Jetons Google de chaque utilisateur, CHIFFRÉS (AES-GCM) par l'Edge Function. Jamais lisibles depuis l'app.
create table if not exists public.google_health_integrations (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  health_user_id text unique,           -- identifiant Google Health : relie une notification Google au compte MIND
  refresh_enc text not null,            -- jeton de rafraîchissement, chiffré
  access_enc text,                      -- jeton d'accès (1 h), chiffré
  access_exp bigint,                    -- fin de validité du jeton d'accès (ms epoch)
  scopes text[] not null default '{}',  -- portées accordées sur l'écran Google
  last_sync timestamptz,
  status text not null default 'liee' check (status in ('liee', 'a_renouveler')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.google_health_integrations enable row level security;
revoke all on public.google_health_integrations from anon, authenticated;

-- Autorisation donnée par le coach (interrupteur de la fiche client), indépendante de celle de Garmin.
create table if not exists public.google_health_access (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  allowed boolean not null default false
);
alter table public.google_health_access enable row level security;
revoke all on public.google_health_access from anon, authenticated;

-- Le serveur (Edge Functions, rôle service_role) doit pouvoir lire et écrire ces tables : sur ce projet,
-- les nouvelles tables ne lui sont pas accordées d'office (sinon : « permission denied for table … »).
grant select, insert, update, delete on public.google_health_integrations to service_role;
grant select, insert, update, delete on public.google_health_access to service_role;

-- Le statut de liaison Google (`gh`) est écrit par le serveur seul, comme celui de Garmin (`gl`).
create or replace function public.records_guard() returns trigger language plpgsql set search_path = public as $$
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'authenticated' then return new; end if;
  if split_part(new.id, ':', 1) <> new.kind then
    raise exception 'records : identifiant % incohérent avec le type %', new.id, new.kind using errcode = '22023';
  end if;
  if new.kind in ('gl', 'gh') then
    raise exception 'records : le statut de liaison de la montre est écrit par le serveur' using errcode = '42501';
  end if;
  if octet_length(new.data::text) > 1048576 then
    raise exception 'records : enregistrement trop volumineux (% octets)', octet_length(new.data::text) using errcode = '54000';
  end if;
  return new;
end $$;

-- ============================================================ BLOC 2 : synchro de secours toutes les 30 minutes
-- (Google prévient déjà MIND à chaque nouveauté ; ceci rattrape une notification perdue.)
-- La clé service_role n'est PAS écrite dans la tâche : elle est lue dans le coffre chiffré de Supabase (Vault). Une seule fois, dans le
-- SQL Editor : select vault.create_secret('<la clé service_role, onglet Legacy API keys>', 'mind_service_role_key');
-- (remplacer tout le texte entre apostrophes, chevrons compris). Fait le 10/12/2026 : l'ancienne tâche, aux chevrons laissés, n'avait jamais tourné.
select cron.schedule('mind-google-health-sync', '7,37 * * * *', $$
  select net.http_post(
    url := 'https://awlpnsqphnmtzhbkadiy.supabase.co/functions/v1/google-health-sync?forceFunctionRegion=eu-west-1',
    headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'mind_service_role_key'), 'Content-Type', 'application/json'),
    body := '{}'::jsonb, timeout_milliseconds := 30000);
$$);
