-- MIND — suppression de comptes (par le coach, ou par chacun pour le sien) + durcissement. À exécuter dans Supabase > SQL Editor (sans danger si relancé).
--
-- Supprimer le compte (auth.users) efface en cascade : profil, enregistrements (questionnaires, programmes, séances,
-- commentaires, records, santé…), boîte de réception, clé Garmin chiffrée et autorisation Garmin.
-- Seul le coach peut l'appeler, et jamais sur un compte coach (ni sur le sien).

create or replace function public.delete_client(target uuid) returns void
language plpgsql security definer set search_path = public, auth as $$
begin
  if not public.is_coach() then
    raise exception 'Réservé au coach' using errcode = '42501';
  end if;
  if target = auth.uid() or exists (select 1 from public.profiles where id = target and role = 'coach') then
    raise exception 'Un compte coach ne peut pas être supprimé ici' using errcode = '42501';
  end if;
  -- notifications du coach qui pointent vers ce client (« Douleur signalée », « a répondu »…)
  delete from public.inbox where data ->> 'link' = '/coach/client/' || target::text;
  delete from auth.users where id = target;
  -- compte sans ligne auth (ne devrait pas arriver) : on efface quand même le profil
  delete from public.profiles where id = target;
end $$;

revoke all on function public.delete_client(uuid) from public, anon;
grant execute on function public.delete_client(uuid) to authenticated;

-- ------------------------------------------------------------------------------------------------
-- Chaque utilisateur supprime lui-même son compte (Profil → « Supprimer mon compte »).
-- Même cascade que ci-dessus : profil, enregistrements, boîte de réception, clés Garmin / Google chiffrées.
-- Refusé pour un compte coach (il administre les autres comptes).

create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = public, auth as $$
declare me uuid := auth.uid();
begin
  if me is null then
    raise exception 'Connexion requise' using errcode = '42501';
  end if;
  if exists (select 1 from public.profiles where id = me and role = 'coach') then
    raise exception 'Un compte coach ne peut pas être supprimé ici' using errcode = '42501';
  end if;
  delete from public.inbox where data ->> 'link' = '/coach/client/' || me::text;
  delete from auth.users where id = me;
  delete from public.profiles where id = me;
end $$;

revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- ------------------------------------------------------------------------------------------------
-- Durcissement (contrôle de sécurité Supabase, 2026-12-10) : fonctions qui n'ont pas à être appelables depuis l'API.
-- handle_new_user est une fonction de trigger (création du profil à l'inscription) : le trigger continue de marcher.
-- is_coach reste utilisable par les comptes connectés (règles d'accès), mais plus sans connexion.
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.is_coach() from public, anon;
grant execute on function public.is_coach() to authenticated;
