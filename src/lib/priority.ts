/**
 * La priorité d'une carte — haute, normale, basse.
 *
 * C'est elle qui groupe la journée dans la nouvelle interface, et non la
 * position de la carte dans sa colonne : ranger ne doit plus être le moyen de
 * hiérarchiser. Elle est indépendante de l'étiquette ; une tâche de santé peut
 * être prioritaire, une tâche business secondaire.
 */

import { CARD_PRIORITIES } from './types'
import type { Card, CardPriority } from './types'

export { CARD_PRIORITIES }
export type { CardPriority }

export const PRIORITY_LABELS: Record<CardPriority, string> = {
  high: 'Haute',
  normal: 'Normale',
  low: 'Basse',
}

/** Le titre de la section qui réunit les cartes de ce niveau. */
export const PRIORITY_SECTIONS: Record<CardPriority, string> = {
  high: 'Priorité haute',
  normal: 'Priorité normale',
  low: 'Autres tâches planifiées',
}

const RANK: Record<CardPriority, number> = { high: 0, normal: 1, low: 2 }

/** De la plus urgente à la moins urgente, puis dans l'ordre de la colonne. */
export function byPriority(a: Card, b: Card): number {
  return RANK[a.priority] - RANK[b.priority] || a.position - b.position
}

/** Les cartes de ce niveau, dans l'ordre de leur colonne. */
export function atPriority(cards: Card[], priority: CardPriority): Card[] {
  return cards.filter((card) => card.priority === priority).sort((a, b) => a.position - b.position)
}
