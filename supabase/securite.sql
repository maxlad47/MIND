-- MIND — renforcement de la sécurité. À exécuter UNE FOIS dans Supabase > SQL Editor, après setup.sql (sans danger si relancé).
-- Ne contient aucun secret.
--
-- 1) Inscription sur invitation : un nouveau compte doit donner le code d'invitation du coach (le compte coach n'en a pas besoin).
--    Le coach voit et change le code dans l'app (onglet Clients). Les comptes existants ne sont pas touchés.
-- 2) Boîte de réception : un client ne peut plus déposer de notification que pour lui-même ou pour le coach.
-- 3) Enregistrements : l'identifiant doit correspondre au type, le statut de liaison Garmin (`gl`) reste écrit par le serveur
--    seul, et un enregistrement ne dépasse pas 1 Mo (le plus gros programme réel fait environ 65 Ko).

-- ============================================================ 1) invitation

insert into public.app_config (key, value)
values ('invite_code', upper(substr(md5(gen_random_uuid()::text), 1, 8)))
on conflict (key) do nothing;

create or replace function public.handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
declare
  coach boolean := lower(new.email) = lower((select value from public.app_config where key = 'coach_email'));
  code text := (select value from public.app_config where key = 'invite_code');
begin
  -- sans code configuré, l'inscription reste ouverte (comportement d'origine)
  if not coach and coalesce(code, '') <> ''
     and upper(trim(coalesce(new.raw_user_meta_data ->> 'invite_code', ''))) <> upper(code) then
    raise exception 'MIND : code d''invitation incorrect' using errcode = '42501';
  end if;
  insert into public.profiles (id, email, first_name, role)
  values (
    new.id, new.email, coalesce(new.raw_user_meta_data ->> 'first_name', split_part(new.email, '@', 1)),
    case when coach then 'coach'::public.app_role else 'client'::public.app_role end
  );
  return new;
end $$;

-- Lecture du code : coach seulement.
create or replace function public.invite_code() returns text language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_coach() then raise exception 'Réservé au coach' using errcode = '42501'; end if;
  return (select value from public.app_config where key = 'invite_code');
end $$;

-- Nouveau code : celui donné (4 à 32 lettres ou chiffres), ou un code aléatoire si vide. L'ancien ne marche plus.
create or replace function public.set_invite_code(code text default null) returns text language plpgsql security definer set search_path = public as $$
declare c text := upper(trim(coalesce(code, '')));
begin
  if not public.is_coach() then raise exception 'Réservé au coach' using errcode = '42501'; end if;
  if c = '' then c := upper(substr(md5(gen_random_uuid()::text), 1, 8)); end if;
  if c !~ '^[A-Z0-9]{4,32}$' then raise exception 'Code : 4 à 32 lettres ou chiffres' using errcode = '22023'; end if;
  insert into public.app_config (key, value) values ('invite_code', c) on conflict (key) do update set value = excluded.value;
  return c;
end $$;

revoke all on function public.invite_code() from public, anon;
revoke all on function public.set_invite_code(text) from public, anon;
grant execute on function public.invite_code() to authenticated;
grant execute on function public.set_invite_code(text) to authenticated;

-- ============================================================ 2) boîte de réception

create or replace function public.is_coach_id(uid uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = uid and role = 'coach')
$$;
revoke all on function public.is_coach_id(uuid) from public, anon;
grant execute on function public.is_coach_id(uuid) to authenticated;

drop policy if exists inbox_insert on public.inbox;
create policy inbox_insert on public.inbox for insert to authenticated
  with check (user_id = auth.uid() or public.is_coach() or public.is_coach_id(user_id));

-- une notification reste courte (titre, texte, lien)
alter table public.inbox drop constraint if exists inbox_data_size;
alter table public.inbox add constraint inbox_data_size check (octet_length(data::text) <= 8192) not valid;

-- ============================================================ 3) enregistrements

create or replace function public.records_guard() returns trigger language plpgsql set search_path = public as $$
begin
  -- seules les écritures venues de l'app (comptes connectés) sont contrôlées ; le serveur (service_role) et le SQL Editor passent
  if coalesce(auth.jwt() ->> 'role', '') <> 'authenticated' then return new; end if;
  if split_part(new.id, ':', 1) <> new.kind then
    raise exception 'records : identifiant % incohérent avec le type %', new.id, new.kind using errcode = '22023';
  end if;
  if new.kind in ('gl', 'gh') then -- statut de liaison Garmin / Google Health
    raise exception 'records : le statut de liaison de la montre est écrit par le serveur' using errcode = '42501';
  end if;
  if octet_length(new.data::text) > 1048576 then
    raise exception 'records : enregistrement trop volumineux (% octets)', octet_length(new.data::text) using errcode = '54000';
  end if;
  return new;
end $$;

drop trigger if exists records_guard on public.records;
create trigger records_guard before insert or update on public.records for each row execute function public.records_guard();
