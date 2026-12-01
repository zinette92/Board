-- Les routines : une suite d'étapes minutées, tenue à un rythme choisi.
--
-- Une routine n'est pas une tâche — elle ne se termine jamais, elle revient.
-- Elle vit donc dans sa propre table plutôt que parmi les cartes.
--
-- Deux jsonb, comme les checklists d'une carte : les étapes et la fréquence
-- n'ont jamais besoin d'être interrogées une par une en SQL.
--   steps      : [{ "id": "...", "title": "...", "minutes": 10 }]
--   frequency  : { "kind": "daily" }
--              | { "kind": "weekdays", "days": [1,3,5] }   1 = lundi … 7 = dimanche
--              | { "kind": "perWeek",  "count": 3 }
--              | { "kind": "perMonth", "count": 1 }
--
-- Le temps total n'est PAS stocké : il se somme à l'affichage, pour qu'aucun
-- total périmé ne traîne derrière une durée modifiée.

create table if not exists public.routines (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null default '',
  -- Étiquette supprimée : la routine survit, simplement sans étiquette.
  label_id uuid references public.labels(id) on delete set null,
  steps jsonb not null default '[]'::jsonb,
  frequency jsonb not null default '{"kind":"daily"}'::jsonb,
  position double precision not null,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists routines_user_idx on public.routines (user_id);

-- RLS : une ligne n'appartient qu'à son propriétaire, lecture comme écriture.
grant select, insert, update, delete on public.routines to authenticated;
alter table public.routines enable row level security;
drop policy if exists routines_owner on public.routines;
create policy routines_owner on public.routines for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Contrôle : la table, puis sa politique.
select column_name, data_type
from information_schema.columns
where table_name = 'routines'
order by ordinal_position;

select tablename, policyname from pg_policies
where schemaname = 'public' and tablename = 'routines';
