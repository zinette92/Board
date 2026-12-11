/**
 * La parenté entre cartes.
 *
 * Une étape de checklist peut devenir une carte — par l'icône 🗂, ou en
 * mettant l'étape en attente. La carte née de l'étape reste liée à elle
 * (`ChecklistItem.cardId`) : la cocher coche l'étape.
 *
 * Le lien est donc posé sur l'étape, et se lit à l'envers : pour savoir de
 * quelle carte une carte est née, il faut balayer les checklists de toutes
 * les autres. C'est le rôle de ce module, avec le rangement qui s'ensuit —
 * dans une colonne, une fille s'affiche sous sa mère (demande user).
 */
import type { Card, ID } from './types'

export type Links = {
  /** La carte dont une étape a donné naissance à celle-ci. */
  motherOf: Map<ID, Card>
  /** Les cartes nées des étapes de celle-ci, dans l'ordre des étapes. */
  daughtersOf: Map<ID, Card[]>
}

/**
 * Qui est née de qui, dans un jeu de cartes donné. Une carte n'a qu'une mère
 * — si deux étapes pointent la même carte, la première rencontrée gagne.
 */
export function readLinks(cards: Card[]): Links {
  const byId = new Map(cards.map((card) => [card.id, card] as const))
  const motherOf = new Map<ID, Card>()
  const daughtersOf = new Map<ID, Card[]>()
  for (const card of cards) {
    if (card.archivedAt !== null) continue
    for (const checklist of card.checklists) {
      for (const item of checklist.items) {
        if (!item.cardId || item.cardId === card.id) continue
        const daughter = byId.get(item.cardId)
        if (!daughter || daughter.archivedAt !== null || motherOf.has(daughter.id)) continue
        motherOf.set(daughter.id, card)
        daughtersOf.set(card.id, [...(daughtersOf.get(card.id) ?? []), daughter])
      }
    }
  }
  return { motherOf, daughtersOf }
}

/** Ce qu'une colonne a besoin de savoir pour afficher ses familles. */
export type Nesting = {
  /** La mère d'une carte, où qu'elle soit. */
  motherOf: Map<ID, Card>
  /** Le décalage d'affichage d'une carte, dans sa colonne. */
  depthOf: Map<ID, number>
  /** Combien de filles une carte a sous elle, dans sa colonne. */
  daughtersOf: Map<ID, number>
  /** Les mères dont la famille est repliée. */
  folded: ReadonlySet<ID>
  toggleFold: (cardId: ID) => void
  openCard: (cardId: ID) => void
}

export type Nested = {
  /** Les cartes de la colonne : chaque fille sous sa mère, les pliées en moins. */
  ids: ID[]
  /** Décalage d'affichage : 0 une carte ordinaire, 1 une fille, 2 une petite-fille. */
  depth: Map<ID, number>
  /** Combien de filles chaque mère a dans cette colonne — les pliées comprises. */
  daughters: Map<ID, number>
}

/**
 * Range une colonne en familles : chaque fille vient juste sous sa mère,
 * décalée. Une fille dont la mère est ailleurs (ONGOING, par exemple) garde
 * sa place de carte ordinaire — c'est sa vignette qui dira d'où elle vient.
 *
 * L'ordre renvoyé est celui qui s'affiche ET celui dont le glisser-déposer se
 * sert pour calculer les voisins ([[features/board/BoardView.tsx]]) : les
 * deux ne peuvent pas diverger, sinon une carte lâchée atterrit ailleurs
 * qu'où on la voit.
 */
export function nestColumn(ids: ID[], links: Links, folded: (cardId: ID) => boolean): Nested {
  const here = new Set(ids)
  const rank = new Map(ids.map((id, index) => [id, index] as const))
  const daughtersHere = (id: ID) =>
    (links.daughtersOf.get(id) ?? [])
      .filter((daughter) => here.has(daughter.id) && links.motherOf.get(daughter.id)?.id === id)
      .sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0))

  const out: ID[] = []
  const depth = new Map<ID, number>()
  const daughters = new Map<ID, number>()
  const seen = new Set<ID>()

  /**
   * Une famille repliée est tenue pour vue, sans être affichée : sinon le
   * rattrapage plus bas la ferait réapparaître à plat, en fin de colonne.
   */
  const bury = (id: ID) => {
    if (seen.has(id)) return
    seen.add(id)
    for (const daughter of daughtersHere(id)) bury(daughter.id)
  }

  const walk = (id: ID, level: number) => {
    if (seen.has(id)) return
    seen.add(id)
    out.push(id)
    depth.set(id, level)
    const next = daughtersHere(id)
    if (next.length > 0) daughters.set(id, next.length)
    if (folded(id)) {
      for (const daughter of next) bury(daughter.id)
      return
    }
    for (const daughter of next) walk(daughter.id, level + 1)
  }

  for (const id of ids) {
    const mother = links.motherOf.get(id)
    // Elle passera sous sa mère, à son tour.
    if (mother && here.has(mother.id)) continue
    walk(id, 0)
  }
  // Rattrapage : une boucle de parenté (A fille de B, B fille de A) ne laisse
  // aucune racine. Mieux vaut des cartes à plat qu'une colonne qui en perd.
  for (const id of ids) {
    if (seen.has(id)) continue
    seen.add(id)
    out.push(id)
    depth.set(id, 0)
  }
  return { ids: out, depth, daughters }
}

/**
 * Le titre d'une fille, sans le rappel de sa mère : rangée sous elle,
 * « Asian Dream : Relance marque : UE » se lit « UE ».
 */
export function withoutMother(title: string, mother: Card | undefined): string {
  if (!mother) return title
  const prefix = `${mother.title.trim()} : `
  const rest = title.startsWith(prefix) ? title.slice(prefix.length).trim() : ''
  return rest || title
}
