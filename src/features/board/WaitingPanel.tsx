import { useCallback, useEffect, useMemo, useState } from 'react'
import { useDroppable } from '@dnd-kit/core'
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable'

import { Button, Pill, TextArea, cx } from '../../components/ui'
import { today } from '../../lib/dates'
import type { Nesting } from '../../lib/nesting'
import { dotStyle } from '../../lib/palette'
import { isSeparator } from '../../lib/separator'
import { useStore } from '../../lib/state'
import type { Card, Goal, ID, Label, List } from '../../lib/types'
import { CardTile, SeparatorTile } from './CardTile'
import { LabelGrid } from './LabelGrid'

/** L'étiquette choisie et les cartes mises de côté : gardées sur la machine. */
const LABEL_KEY = 'waiting-panel-label'
const HIDDEN_KEY = 'waiting-panel-hidden'

function read(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function write(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    /* Mode privé, stockage refusé : le choix ne survivra pas, rien de grave. */
  }
}

/**
 * Ce qui s'affiche dans le panneau d'attente : une étiquette à la fois, et
 * les cartes mises de côté à la main (demande user).
 *
 * L'état vit ici mais le tri se fait dans [[features/board/BoardView.tsx]] :
 * c'est lui qui bâtit l'ordre des colonnes, et le glisser-déposer y lit les
 * voisins d'une carte lâchée. Une carte retirée de l'affichage sans l'être de
 * cet ordre, et une carte déposée atterrirait à côté d'une invisible.
 */
export type WaitingFilter = {
  /** L'étiquette seule à l'écran, ou null pour tout voir. */
  label: ID | null
  pickLabel: (labelId: ID | null) => void
  hidden: ReadonlySet<ID>
  /** Masquer d'un coup : une mère part avec ses filles. */
  hide: (cardIds: ID[]) => void
  showAll: () => void
  /** Cette carte s'affiche-t-elle ? */
  keeps: (card: Card) => boolean
}

export function useWaitingFilter(): WaitingFilter {
  const [label, setLabel] = useState<ID | null>(() => read(LABEL_KEY))
  const [hidden, setHidden] = useState<ReadonlySet<ID>>(() => {
    // Un stockage abîmé (format d'une version précédente, bricolage) ne doit
    // pas emporter l'application : au pire, rien n'est masqué.
    try {
      const saved: unknown = JSON.parse(read(HIDDEN_KEY) ?? '[]')
      return new Set(Array.isArray(saved) ? saved.filter((id) => typeof id === 'string') : [])
    } catch {
      return new Set<ID>()
    }
  })

  useEffect(() => write(LABEL_KEY, label), [label])
  useEffect(() => write(HIDDEN_KEY, JSON.stringify([...hidden])), [hidden])

  const hide = useCallback((cardIds: ID[]) => {
    setHidden((prev) => {
      const next = new Set(prev)
      for (const cardId of cardIds) next.add(cardId)
      return next
    })
  }, [])
  const showAll = useCallback(() => setHidden(new Set()), [])
  const keeps = useCallback(
    (card: Card) =>
      !hidden.has(card.id) && (label === null || card.labelIds.includes(label)),
    [hidden, label],
  )

  return useMemo(
    () => ({ label, pickLabel: setLabel, hidden, hide, showAll, keeps }),
    [label, hidden, hide, showAll, keeps],
  )
}

/**
 * WAITING, à droite et à demeure.
 *
 * Mise en attente, une carte sort du champ de vision : au milieu des colonnes
 * elle dérivait vers la droite du tableau et, avec elle, les relances datées.
 * Elle n'est donc plus une colonne parmi d'autres mais un **panneau ancré au
 * bord de l'écran** — le défilement horizontal du tableau ne l'emporte plus,
 * et ce qui attend reste sous les yeux pendant qu'on travaille.
 *
 * Elle reste pourtant la liste WAITING ordinaire : mêmes cartes, même base,
 * même nom ([[lib/lists.ts]]). On y dépose une carte comme dans n'importe
 * quelle colonne, et on l'en ressort de même.
 */
export function WaitingPanel({
  list,
  cards,
  everything,
  labelsById,
  goalsById,
  onOpenCard,
  nesting,
  filter,
}: {
  list: List
  /** Les cartes affichées : filtre et masquages déjà passés. */
  cards: Card[]
  /** Toutes celles de la liste : de quoi compter et bâtir la barre. */
  everything: Card[]
  labelsById: Map<ID, Label>
  goalsById: Map<ID, Goal>
  onOpenCard: (cardId: ID) => void
  /** Les familles de cartes ([[lib/nesting.ts]]). */
  nesting: Nesting
  filter: WaitingFilter
}) {
  const store = useStore()
  const [composing, setComposing] = useState(false)
  const [draft, setDraft] = useState('')
  const [picking, setPicking] = useState<string | null>(null)

  // Même zone de dépôt que n'importe quelle colonne : le tableau ne sait pas
  // que celle-ci s'affiche autrement.
  const { setNodeRef: setDropRef, isOver } = useDroppable({
    id: list.id,
    data: { type: 'container', listId: list.id },
  })

  const all = everything.filter((card) => !isSeparator(card.title))
  const day = today()
  /**
   * Les relances échues : c'est elles qui justifient que le panneau reste
   * ouvert. Comptées sur TOUTES les cartes — une relance qu'un filtre cache
   * est justement celle qu'il ne faut pas oublier.
   */
  const due = all.filter(
    (card) => card.waiting && card.waitingUntil !== null && card.waitingUntil <= day,
  ).length

  /**
   * Les étiquettes présentes en attente, dans l'ordre du tableau : la barre
   * ne propose que ce qui attend vraiment (demande user). Les cartes mises de
   * côté comptent encore — sinon un bouton disparaîtrait sous la main.
   */
  const tabs = useMemo(() => {
    const counts = new Map<ID, number>()
    for (const card of all) {
      for (const labelId of card.labelIds) counts.set(labelId, (counts.get(labelId) ?? 0) + 1)
    }
    return [...labelsById.values()]
      .filter((label) => counts.has(label.id))
      .map((label) => ({ label, count: counts.get(label.id) ?? 0 }))
  }, [all, labelsById])

  const hiddenCount = all.filter((card) => filter.hidden.has(card.id)).length

  /**
   * Masquer une carte emporte celles qui sont nées de ses étapes : une
   * famille se range d'un bloc, sinon les filles resteraient à l'écran sans
   * leur en-tête.
   */
  const hideFamily = (cardId: ID) => {
    const descends = (card: Card) => {
      const seen = new Set<ID>([card.id])
      let mother = nesting.motherOf.get(card.id)
      while (mother && !seen.has(mother.id)) {
        if (mother.id === cardId) return true
        seen.add(mother.id)
        mother = nesting.motherOf.get(mother.id)
      }
      return false
    }
    filter.hide([cardId, ...all.filter(descends).map((card) => card.id)])
  }

  const create = async (title: string, labelId?: ID) => {
    const created = await store.createCard(list.boardId, list.id, title, labelId)
    setDraft('')
    setPicking(null)
    setComposing(false)
    if (created) onOpenCard(created.id)
  }

  const submitDraft = async () => {
    const title = draft.trim()
    if (!title) {
      setComposing(false)
      return
    }
    if (store.labels.length > 0) {
      setPicking(title)
      return
    }
    await create(title)
  }

  return (
    <aside
      className={cx(
        'flex min-h-0 w-80 shrink-0 flex-col border-l bg-surface-2/85 backdrop-blur-sm',
        isOver ? 'border-accent' : 'border-line',
      )}
    >
      <header className="flex items-center gap-1.5 border-b border-line px-3 py-2.5">
        <span className="font-display text-sm font-bold tracking-wide">EN ATTENTE</span>
        {due > 0 ? (
          <Pill tone="danger" title="La date de relance est arrivée.">
            📣 {due} à relancer
          </Pill>
        ) : null}
        {/* Aucun bouton de pli : le panneau est ancré, ce qui attend reste
            sous les yeux — c'est toute sa raison d'être. */}
        <span className="ml-auto text-xs text-muted tabular-nums">{all.length}</span>
      </header>

      {/* Une étiquette à la fois, comme les onglets de la réserve. La barre ne
          s'affiche qu'à partir de deux étiquettes : en dessous, il n'y a rien
          à trier. */}
      {tabs.length > 1 ? (
        <div className="flex flex-wrap items-center gap-1 border-b border-line px-2 py-1.5">
          <button
            type="button"
            onClick={() => filter.pickLabel(null)}
            title="Tout ce qui attend"
            className={cx(
              'rounded-lg px-2 py-1 text-xs font-semibold transition-colors',
              filter.label === null
                ? 'bg-accent/15 text-accent'
                : 'text-muted hover:bg-surface hover:text-ink',
            )}
          >
            Tout
            <span className="ml-1 inline-block min-w-[2ch] text-center tabular-nums opacity-70">
              {all.length}
            </span>
          </button>
          {tabs.map(({ label, count }) => (
            <button
              key={label.id}
              type="button"
              onClick={() => filter.pickLabel(filter.label === label.id ? null : label.id)}
              title={`Ne voir que « ${label.name} »`}
              className={cx(
                'flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold transition-colors',
                filter.label === label.id
                  ? 'bg-accent/15 text-accent'
                  : 'text-muted hover:bg-surface hover:text-ink',
              )}
            >
              <span aria-hidden className="size-2 rounded-full" style={dotStyle(label.color)} />
              <span className="max-w-32 truncate">{label.name}</span>
              <span className="inline-block min-w-[2ch] text-center tabular-nums opacity-70">
                {count}
              </span>
            </button>
          ))}
        </div>
      ) : null}

      {/* Les cartes mises de côté : le compte reste à l'écran, sinon on
          oublierait qu'elles existent. */}
      {hiddenCount > 0 ? (
        <button
          type="button"
          onClick={filter.showAll}
          title="Remettre les cartes masquées dans la colonne"
          className="flex items-center gap-1.5 border-b border-line px-3 py-1.5 text-left text-xs text-muted transition-colors hover:bg-surface hover:text-ink"
        >
          <span aria-hidden>👁</span>
          {hiddenCount} masquée{hiddenCount > 1 ? 's' : ''} — tout afficher
        </button>
      ) : null}

      <div ref={setDropRef} className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        <SortableContext items={cards.map((card) => card.id)} strategy={verticalListSortingStrategy}>
          <div className="flex flex-col gap-1.5">
            {cards.map((card) =>
              isSeparator(card.title) ? (
                <SeparatorTile key={card.id} card={card} />
              ) : (
                <CardTile
                  key={card.id}
                  card={card}
                  labels={card.labelIds
                    .map((id) => labelsById.get(id))
                    .filter((label): label is Label => label !== undefined)}
                  goal={card.goalId ? goalsById.get(card.goalId) : undefined}
                  onOpen={() => onOpenCard(card.id)}
                  onToggleDone={() => void store.setCardDone(card.id, card.doneAt === null)}
                  onHide={() => hideFamily(card.id)}
                  nesting={nesting}
                />
              ),
            )}
          </div>
        </SortableContext>
        {cards.length === 0 ? (
          all.length > 0 ? (
            // La colonne n'est pas vide, c'est le filtre qui la vide : le dire,
            // sinon on croit avoir perdu ses cartes.
            <p className="py-6 text-center text-xs text-muted">
              Rien à voir avec ce filtre.
              <br />
              <button
                type="button"
                onClick={() => filter.pickLabel(null)}
                className="text-accent underline-offset-2 hover:underline"
              >
                Tout afficher
              </button>
            </p>
          ) : (
            <p className="py-6 text-center text-xs text-muted">
              Rien en attente.
              <br />
              Dépose une carte ici.
            </p>
          )
        ) : null}
      </div>

      <div className="border-t border-line p-2">
        {picking !== null ? (
          <LabelGrid
            hint={`Étiquette de « ${picking} » ?`}
            onPick={(labelId) => void create(picking, labelId)}
            onCancel={() => setPicking(null)}
          />
        ) : composing ? (
          <div className="flex flex-col gap-1.5">
            <TextArea
              autoFocus
              rows={2}
              value={draft}
              placeholder="Titre de la tâche…"
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault()
                  void submitDraft()
                }
                if (event.key === 'Escape') {
                  setDraft('')
                  setComposing(false)
                }
              }}
            />
            <div className="flex items-center gap-1.5">
              <Button variant="primary" size="sm" onClick={() => void submitDraft()}>
                Ajouter
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setDraft('')
                  setComposing(false)
                }}
              >
                Annuler
              </Button>
            </div>
          </div>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            className="w-full justify-start"
            onClick={() => setComposing(true)}
          >
            + Ajouter une tâche
          </Button>
        )}
      </div>
    </aside>
  )
}
