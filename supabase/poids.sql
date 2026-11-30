-- MIND — Poids (raccourci iPhone). À exécuter UNE FOIS dans Supabase > SQL Editor. Ne contient aucun secret.
-- Les pesées elles-mêmes vont dans `records` (kind 'wt') : mêmes règles que le reste, le client voit les siennes, le coach voit tout.

-- Clé de raccourci de chaque personne : seule son empreinte SHA-256 est gardée. Jamais lisible depuis l'app :
-- RLS activée, aucune politique, et tous les droits retirés aux rôles de l'API publique (seule l'Edge Function `poids` y accède).
create table if not exists public.shortcut_tokens (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  last_used timestamptz
);
alter table public.shortcut_tokens enable row level security;
revoke all on public.shortcut_tokens from anon, authenticated;
-- La table créée en ligne de commande n'hérite pas toujours des droits par défaut : on les donne explicitement à la clé serveur.
grant select, insert, update, delete on public.shortcut_tokens to service_role;
