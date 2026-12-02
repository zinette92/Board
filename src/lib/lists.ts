/**
 * Les colonnes vers lesquelles l'outil envoie des cartes de lui-même.
 *
 * Elles sont désignées par **nom**, comme la destination d'une automatisation
 * ([[lib/models.ts]]) et comme les sections de la barre du bas
 * ([[lib/dock.ts]]) : aucune colonne « spéciale » en base, le user réordonne
 * et renomme son tableau sans rien casser. Si le nom n'existe pas encore, la
 * liste est créée au moment de l'envoi plutôt que de perdre la carte.
 */

/** Une copie de carte modèle atterrit ici : c'est une tâche à faire. */
export const LIST_TODAY = 'TODAY'

/**
 * Cette liste est-elle TODAY ? C'est **le focus du jour** : la seule colonne
 * qui s'affiche au milieu du tableau ([[features/board/BoardView.tsx]]). Tout
 * le reste du travail attend son tour dans la réserve, à gauche
 * ([[features/board/PoolPanel.tsx]]).
 */
export function isTodayList(list: { name: string }): boolean {
  return list.name.trim().toLowerCase() === LIST_TODAY.toLowerCase()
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
