-- La priorité d'une carte : haute, normale, basse.
--
-- Jusqu'ici l'importance d'une tâche se lisait à sa position dans la colonne —
-- ce qui oblige à ranger pour hiérarchiser, et ne survit pas au déplacement
-- d'une carte. La nouvelle interface groupe la journée par priorité : il faut
-- donc la porter sur la carte, indépendamment de son étiquette (une tâche de
-- santé peut être prioritaire, une tâche business secondaire).
--
-- Trois valeurs seulement, et `normal` par défaut : toutes les cartes qui
-- existent deviennent « normale », aucune n'est promue ni enterrée.

alter table public.cards
  add column if not exists priority text not null default 'normal';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'cards_priority_check'
  ) then
    alter table public.cards
      add constraint cards_priority_check check (priority in ('high', 'normal', 'low'));
  end if;
end $$;

-- Contrôle : la colonne, son défaut et sa contrainte doivent apparaître.
select column_name, data_type, column_default, is_nullable
from information_schema.columns
where table_name = 'cards' and column_name = 'priority';
