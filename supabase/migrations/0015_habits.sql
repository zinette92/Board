-- Les objectifs de régularité : tenir une chose un certain nombre de jours.
--
-- Rien du compteur n'est stocké — ni les jours tenus, ni la dernière coche.
-- Seuls le jour de départ et les journées ratées vivent ici ; le compte se
-- recalcule à l'affichage. La série reste donc juste même si l'outil n'a pas
-- été ouvert depuis un mois, et aucune tâche de fond n'a à cocher quoi que ce
-- soit chaque nuit.
--
-- Mêmes conventions que le reste : `user_id` sur chaque ligne, identifiant
-- fourni par le client, positions en `double precision`.

create table if not exists public.habits (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null default '',
  -- 'daily' : les trois objectifs du jour. 'long' : la longue traîne.
  scope text not null default 'daily',
  -- Le nombre de jours visé, choisi à la création.
  target_days integer not null default 30,
  -- Premier jour compté.
  started_on date not null default current_date,
  -- Les journées marquées « pas respectée », en 'YYYY-MM-DD'.
  missed_days text[] not null default '{}',
  position double precision not null,
  -- Rangé : cible atteinte ou objectif abandonné, mais toujours consultable.
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists habits_user_idx on public.habits (user_id, scope);

-- RLS : une ligne n'appartient qu'à son propriétaire, lecture comme écriture.
grant select, insert, update, delete on public.habits to authenticated;
alter table public.habits enable row level security;
drop policy if exists habits_owner on public.habits;
create policy habits_owner on public.habits for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Contrôle : la table, puis sa politique.
select column_name, data_type
from information_schema.columns
where table_name = 'habits'
order by ordinal_position;

select tablename, policyname from pg_policies
where schemaname = 'public' and tablename = 'habits';
