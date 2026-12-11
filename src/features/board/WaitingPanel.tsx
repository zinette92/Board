import { useState } from 'react'
import { useDroppable } from '@dnd-kit/core'
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable'

import { Button, Pill, TextArea, cx } from '../../components/ui'
import { today } from '../../lib/dates'
import type { Nesting } from '../../lib/nesting'
import { isSeparator } from '../../lib/separator'
import { useStore } from '../../lib/state'
import type { Card, Goal, ID, Label, List } from '../../lib/types'
import { CardTile, SeparatorTile } from './CardTile'
import { LabelGrid } from './LabelGrid'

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
  labelsById,
  goalsById,
  onOpenCard,
  nesting,
}: {
  list: List
  cards: Card[]
  labelsById: Map<ID, Label>
  goalsById: Map<ID, Goal>
  onOpenCard: (cardId: ID) => void
  /** Les familles de cartes ([[lib/nesting.ts]]). */
  nesting: Nesting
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

  const real = cards.filter((card) => !isSeparator(card.title))
  const day = today()
  /** Les relances échues : c'est elles qui justifient que le panneau reste ouvert. */
  const due = real.filter(
    (card) => card.waiting && card.waitingUntil !== null && card.waitingUntil <= day,
  ).length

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
        <span className="ml-auto text-xs text-muted tabular-nums">{real.length}</span>
      </header>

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
                  nesting={nesting}
                />
              ),
            )}
          </div>
        </SortableContext>
        {cards.length === 0 ? (
          <p className="py-6 text-center text-xs text-muted">
            Rien en attente.
            <br />
            Dépose une carte ici.
          </p>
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
