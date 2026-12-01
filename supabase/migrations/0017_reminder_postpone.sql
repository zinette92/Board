-- Reporter une échéance de rappel sans toucher à son rythme.
--
-- Valider un rappel qu'on n'a pas fait est un mensonge qui se paie plus tard.
-- « Reporter » devait donc exister — y compris pour un rappel qui se répète,
-- le cas le plus fréquent (« Buy sunscreen », tous les ans, mais pas en
-- décembre).
--
-- Deux listes de dates, à côté de `done_on` qui garde les validations :
--   skip_on  : les occurrences retirées de la série (reportées ailleurs)
--   extra_on : les occurrences ajoutées (les dates d'arrivée des reports)
--
-- Le rythme lui-même n'est jamais touché : un annuel reporté reste annuel.
-- Les deux listes sont élaguées au-delà d'un an, comme `done_on`.

alter table public.reminders
  add column if not exists skip_on text[] not null default '{}',
  add column if not exists extra_on text[] not null default '{}';

-- Contrôle : les deux colonnes doivent apparaître ci-dessous.
select column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_name = 'reminders' and column_name in ('skip_on', 'extra_on');
