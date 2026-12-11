/**
 * Les colonnes vers lesquelles l'outil envoie des cartes de lui-même.
 *
 * Elles sont désignées par **nom**, comme la destination d'une automatisation
 * ([[lib/models.ts]]) et comme les sections de la barre du bas
 * ([[lib/dock.ts]]) : aucune colonne « spéciale » en base, le user réordonne
 * et renomme son tableau sans rien casser. Si le nom n'existe pas encore, la
 * liste est créée au moment de l'envoi plutôt que de perdre la carte.
 */

import { daysBetween, toDay } from './dates'

/** Une copie de carte modèle atterrit ici : c'est une tâche à faire. */
export const LIST_TODAY = 'TODAY'

/**
 * Cette liste est-elle TODAY ? Elle ouvre la réserve, à gauche
 * ([[features/board/PoolPanel.tsx]]) : c'est là qu'on puise la journée, mais
 * ce n'est pas encore le travail en cours.
 */
export function isTodayList(list: { name: string }): boolean {
  return list.name.trim().toLowerCase() === LIST_TODAY.toLowerCase()
}

/** Ce qu'on a prévu pour demain. */
export const LIST_TOMORROW = 'TOMORROW'

/**
 * Cette liste est-elle TOMORROW ? Elle se vide toute seule : au passage de
 * minuit, ses cartes rejoignent TODAY ([[lib/state.tsx]], `drainTomorrow`).
 * C'est une liste ordinaire par ailleurs — on y dépose, on en sort.
 */
export function isTomorrowList(list: { name: string }): boolean {
  return list.name.trim().toLowerCase() === LIST_TOMORROW.toLowerCase()
}

/**
 * Minuit est-il passé pour cette carte de TOMORROW ?
 *
 * Le jour où elle a été posée là, c'est `updatedAt` — tout déplacement de
 * carte le rafraîchit. Elle part donc dès que le jour a changé, et pas avant :
 * déposée à 00 h 30, elle attend le lendemain.
 *
 * Le jour est lu en heure LOCALE, et non par un `slice(0, 10)` sur l'ISO :
 * entre minuit et 1 h (2 h l'été), la date UTC est encore celle de la veille
 * et la carte filerait aussitôt dans TODAY.
 */
export function movesToToday(card: { updatedAt: string }, day: string): boolean {
  return toDay(new Date(card.updatedAt)) < day
}

/** Ce sur quoi on travaille maintenant — pas la journée, l'instant. */
export const LIST_ONGOING = 'ONGOING'

/**
 * Cette liste est-elle ONGOING ? C'est **le focus** : la seule colonne au
 * milieu du tableau ([[features/board/BoardView.tsx]]). Tout le reste attend
 * son tour dans la réserve, à gauche.
 */
export function isOngoingList(list: { name: string }): boolean {
  return list.name.trim().toLowerCase() === LIST_ONGOING.toLowerCase()
}

/** Une carte mise en attente rejoint cette colonne. */
export const LIST_WAITING = 'WAITING'

/**
 * Cette liste est-elle WAITING ? Elle ne défile plus avec le tableau : elle
 * tient le panneau ancré à droite ([[features/board/WaitingPanel.tsx]]).
 * Reconnue par son nom, comme les sections de la barre du bas.
 */
export function isWaitingList(list: { name: string }): boolean {
  return list.name.trim().toLowerCase() === LIST_WAITING.toLowerCase()
}

/** Une carte cochée « terminée » y remonte en tête. */
export const LIST_DONE = 'DONE'

/**
 * Cette liste est-elle DONE ? Elle ne s'affiche plus sur le tableau : ce qui
 * est fait se relit par semaine, dans le journal des terminées
 * ([[features/board/DoneArchive.tsx]]), pas dans une colonne de 122 cartes
 * qu'on n'ouvre jamais.
 */
export function isDoneList(list: { name: string }): boolean {
  return list.name.trim().toLowerCase() === LIST_DONE.toLowerCase()
}

/** Une semaine de travail devant soi : à sept jours de l'échéance, c'est ici. */
export const LIST_THIS_WEEK = 'THIS WEEK'

export function isThisWeekList(list: { name: string }): boolean {
  return list.name.trim().toLowerCase() === LIST_THIS_WEEK.toLowerCase()
}

/** Les cartes datées encore loin patientent là, hors de la réserve du jour. */
export const LIST_REMINDER = 'REMINDER'

/**
 * Cette liste est-elle REMINDER ? Son onglet, à gauche de THIS WEEK, n'affiche
 * pas que ses cartes : il rassemble TOUTES les cartes datées du tableau, où
 * qu'elles soient ([[features/board/PoolPanel.tsx]]). D'où son nom au
 * singulier d'une liste et son rôle de vue.
 */
export function isReminderList(list: { name: string }): boolean {
  return list.name.trim().toLowerCase() === LIST_REMINDER.toLowerCase()
}

/**
 * Les quatre listes que la date d'une carte commande : elle s'y range toute
 * seule, à mesure que l'échéance approche ([[lib/state.tsx]], `routeByDue`).
 * Partout ailleurs — ONGOING, l'attente — une carte datée ne bouge pas : on
 * l'y a mise exprès (demande user).
 */
export function isRoutedList(list: { name: string }): boolean {
  return (
    isReminderList(list) || isThisWeekList(list) || isTomorrowList(list) || isTodayList(list)
  )
}

/**
 * Où une carte datée doit se trouver le jour `day`.
 *
 * Le jour même (ou en retard) : TODAY. La veille : TOMORROW. Dans la semaine :
 * THIS WEEK. Au-delà : REMINDER, où elle attend son tour sans encombrer la
 * réserve — son onglet continue de la montrer.
 */
export function listForDue(dueOn: string, day: string): string {
  const days = daysBetween(day, dueOn)
  if (days <= 0) return LIST_TODAY
  if (days === 1) return LIST_TOMORROW
  if (days <= 7) return LIST_THIS_WEEK
  return LIST_REMINDER
}
