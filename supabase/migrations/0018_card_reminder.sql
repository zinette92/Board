-- Une carte née d'un rappel, et l'échéance qu'elle porte.
--
-- Un rappel dit « c'est aujourd'hui », il ne dit pas « voilà le travail ». Le
-- « + » de l'onglet Rappels transforme donc l'échéance en carte au sommet de
-- TODAY — et cocher cette carte vaut validation de l'échéance, dans les deux
-- sens, pour ne pas pointer deux fois la même chose.
--
-- Deux colonnes, car un rappel qui se répète a plusieurs échéances : l'identité
-- du rappel ne suffit pas à dire LAQUELLE la carte acquitte.
--
-- Le rappel peut disparaître sans emporter la carte : elle est seulement
-- détachée, comme pour `goal_id`.

alter table public.cards
  add column if not exists reminder_id uuid references public.reminders(id) on delete set null,
  add column if not exists reminder_on date;

-- Contrôle : les deux colonnes doivent apparaître ci-dessous.
select column_name, data_type, is_nullable
from information_schema.columns
where table_name = 'cards' and column_name in ('reminder_id', 'reminder_on');
