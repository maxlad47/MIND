-- Nom légal du responsable des données (RGPD, art. 13) : affiché SEULEMENT aux comptes connectés (écran d'accord, Profil → Mes données),
-- jamais sur les pages publiques ni dans le code (le dépôt GitHub est public).
-- SQL Editor → colle tout, remplace <PRÉNOM NOM> par ton nom légal → Run. Ne commite jamais ce fichier avec le vrai nom.
insert into public.app_config (key, value) values ('controller_name', '<PRÉNOM NOM>')
  on conflict (key) do update set value = excluded.value;

create or replace function public.controller_name() returns text
  language sql stable security definer set search_path = public
as $$ select value from public.app_config where key = 'controller_name' $$;

revoke execute on function public.controller_name() from public, anon;
grant execute on function public.controller_name() to authenticated;
