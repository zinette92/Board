import { useEffect, useState } from 'react'
import { useDroppable } from '@dnd-kit/core'
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable'

import {
  Button,
  IconButton,
  InlineEdit,
  TextArea,
  TextInput,
  cx,
} from '../../components/ui'
import { isSeparator } from '../../lib/separator'
import { useStore } from '../../lib/state'
import type { Card, Goal, ID, Label, List } from '../../lib/types'
import { CardTile, SeparatorTile } from './CardTile'
import { LabelGrid } from './LabelGrid'

/** Panneau replié ou non, et onglet ouvert : des choix d'affichage, gardés sur la machine. */
const FOLD_KEY = 'pool-panel-folded'
const TAB_KEY = 'pool-panel-tab'

/**
 * La réserve, ancrée à gauche.
 *
 * Le tableau en colonnes qui défilent ne tenait plus : au milieu de l'écran,
 * il n'y a de place que pour **le travail en cours**. Tout ce qui attend son
 * tour — TODAY, THIS WEEK, et les autres listes — vit donc ici, dans un
 * panneau à demeure, un onglet par liste.
 *
 * Ce sont des listes ordinaires ([[features/board/ListColumn.tsx]] en
 * montrerait autant) : mêmes cartes, même base, aucune colonne spéciale. On y
 * dépose une carte comme ailleurs, et un onglet survolé pendant un glissement
 * s'ouvre tout seul — c'est ainsi qu'une tâche passe de la semaine au jour,
 * puis du jour au travail en cours.
 */
export function PoolPanel({
  boardId,
  lists,
  cardsOf,
  labelsById,
  goalsById,
  onOpenCard,
}: {
  boardId: ID
  /** Les listes de réserve, dans l'ordre du tableau. */
  lists: List[]
  /** Les cartes d'une liste, dans l'ordre d'affichage (glissement compris). */
  cardsOf: (listId: ID) => Card[]
  labelsById: Map<ID, Label>
  goalsById: Map<ID, Goal>
  onOpenCard: (cardId: ID) => void
}) {
  const store = useStore()
  const [folded, setFolded] = useState(() => {
    try {
      return localStorage.getItem(FOLD_KEY) === '1'
    } catch {
      return false
    }
  })
  /** Onglet voulu. La liste a pu disparaître : c'est `active` qui tranche. */
  const [wanted, setWanted] = useState<string | null>(() => {
    try {
      return localStorage.getItem(TAB_KEY)
    } catch {
      return null
    }
  })
  const [composing, setComposing] = useState(false)
  const [draft, setDraft] = useState('')
  const [picking, setPicking] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [listDraft, setListDraft] = useState('')

  useEffect(() => {
    try {
      localStorage.setItem(FOLD_KEY, folded ? '1' : '0')
    } catch {
      /* Navigation privée, stockage refusé : le pli vit le temps de la session. */
    }
  }, [folded])

  const active = lists.find((list) => list.id === wanted) ?? lists[0]

  useEffect(() => {
    if (!active) return
    try {
      localStorage.setItem(TAB_KEY, active.id)
    } catch {
      /* Idem : l'onglet ouvert ne survivra pas au rechargement, rien de grave. */
    }
  }, [active])

  // Même zone de dépôt que n'importe quelle colonne : le tableau ne sait pas
  // que celle-ci s'affiche autrement. Sans liste de réserve, l'identifiant ne
  // correspond à aucune colonne et le dépôt ne fait rien — les crochets, eux,
  // doivent rester au même nombre d'un rendu à l'autre.
  const { setNodeRef: setDropRef, isOver } = useDroppable({
    id: active?.id ?? 'pool-none',
    data: { type: 'container', listId: active?.id },
  })

  const cards = active ? cardsOf(active.id) : []
  const countOf = (list: List) => cardsOf(list.id).filter((card) => !isSeparator(card.title)).length
  const total = lists.reduce((sum, list) => sum + countOf(list), 0)

  const openTab = (list: List) => {
    setWanted(list.id)
    setComposing(false)
    setPicking(null)
  }

  const create = async (title: string, labelId?: ID) => {
    if (!active) return
    const created = await store.createCard(boardId, active.id, title, labelId)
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
    // Un séparateur n'est pas une tâche : ni étiquette, ni fiche qui s'ouvre.
    if (isSeparator(title) && active) {
      await store.createCard(boardId, active.id, title)
      setDraft('')
      setComposing(false)
      return
    }
    if (store.labels.length > 0) {
      setPicking(title)
      return
    }
    await create(title)
  }

  const submitList = async () => {
    const name = listDraft.trim()
    setListDraft('')
    setAdding(false)
    if (!name) return
    const created = await store.createList(boardId, name)
    if (created) setWanted(created.id)
  }

  if (folded) {
    return (
      <aside
        ref={setDropRef}
        className={cx(
          'mt-3 ml-3 flex w-11 shrink-0 cursor-pointer flex-col items-center gap-2 self-start rounded-xl border py-2',
          isOver ? 'border-accent' : 'border-line',
          'bg-surface-2/85 backdrop-blur-sm',
        )}
        onClick={() => setFolded(false)}
        title="Rouvrir la réserve"
      >
        <span aria-hidden className="text-xs text-muted">
          ↔
        </span>
        <span className="font-display max-h-64 overflow-hidden text-sm font-bold text-ellipsis whitespace-nowrap [writing-mode:vertical-rl]">
          {active?.name ?? 'RÉSERVE'}
        </span>
        <span className="text-xs font-medium text-muted tabular-nums [writing-mode:vertical-rl]">
          {total}
        </span>
      </aside>
    )
  }

  return (
    <aside
      className={cx(
        'flex min-h-0 w-80 shrink-0 flex-col border-r bg-surface-2/85 backdrop-blur-sm',
        isOver ? 'border-accent' : 'border-line',
      )}
    >
      <header className="flex items-center gap-1.5 border-b border-line px-3 py-2.5">
        {active ? (
          <InlineEdit
            value={active.name}
            onSubmit={(name) => store.updateList(active.id, { name })}
            className="font-display min-w-0 flex-1 truncate text-sm font-bold tracking-wide"
            placeholder="Nom de la liste"
          />
        ) : (
          <span className="font-display flex-1 text-sm font-bold tracking-wide">RÉSERVE</span>
        )}
        {/* Le même compte que l'onglet : les séparateurs ne sont pas des tâches. */}
        <span className="text-xs text-muted tabular-nums">
          {active ? countOf(active) : 0}
        </span>
        <IconButton
          label="Replier le panneau"
          className="text-[10px]"
          onClick={() => setFolded(true)}
        >
          ⇥⇤
        </IconButton>
      </header>

      {/* Un onglet par liste de réserve. Survolé par une carte en cours de
          glissement, il s'ouvre : on voit où la carte va tomber. */}
      <div className="flex flex-wrap items-center gap-1 border-b border-line px-2 py-1.5">
        {lists.map((list) => (
          <PoolTab
            key={list.id}
            list={list}
            active={active?.id === list.id}
            count={countOf(list)}
            onPick={() => openTab(list)}
          />
        ))}
        <IconButton
          label="Nouvelle liste"
          className="ml-auto text-sm"
          onClick={() => setAdding(true)}
        >
          +
        </IconButton>
      </div>

      {adding ? (
        <div className="flex flex-col gap-1.5 border-b border-line p-2">
          <TextInput
            autoFocus
            value={listDraft}
            placeholder="Nom de la liste…"
            onChange={(event) => setListDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void submitList()
              if (event.key === 'Escape') {
                setListDraft('')
                setAdding(false)
              }
            }}
          />
          <div className="flex gap-1.5">
            <Button variant="primary" size="sm" onClick={() => void submitList()}>
              Ajouter
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setListDraft('')
                setAdding(false)
              }}
            >
              Annuler
            </Button>
          </div>
        </div>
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
                />
              ),
            )}
          </div>
        </SortableContext>
        {active === undefined ? (
          <p className="py-6 text-center text-xs text-muted">
            Aucune liste de réserve.
            <br />
            Crée-la avec le +.
          </p>
        ) : cards.length === 0 ? (
          <p className="py-6 text-center text-xs text-muted">
            Rien dans « {active.name} ».
            <br />
            Dépose une carte ici.
          </p>
        ) : null}
      </div>

      {active ? (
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
      ) : null}
    </aside>
  )
}

/**
 * Un onglet de la réserve, qui est aussi une zone de dépôt.
 *
 * L'identifiant `list:<id>` est celui que le tableau sait déjà résoudre en
 * colonne ([[features/board/BoardView.tsx]]) : lâcher une carte sur l'onglet
 * la range dans cette liste, même si ce n'est pas celle qu'on regarde.
 */
function PoolTab({
  list,
  active,
  count,
  onPick,
}: {
  list: List
  active: boolean
  count: number
  onPick: () => void
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: `list:${list.id}`,
    data: { type: 'container', listId: list.id },
  })

  // Survolé par une carte : l'onglet s'ouvre, et le dépôt se voit avant d'avoir
  // lieu. Sans cela, une carte lâchée sur un onglet fermé disparaîtrait de
  // l'écran sans explication.
  useEffect(() => {
    if (isOver && !active) onPick()
  }, [isOver, active, onPick])

  return (
    <button
      ref={setNodeRef}
      type="button"
      onClick={onPick}
      className={cx(
        'rounded-lg px-2 py-1 text-xs font-semibold transition-colors',
        active
          ? 'bg-accent/15 text-accent'
          : 'text-muted hover:bg-surface hover:text-ink',
        isOver && !active && 'ring-1 ring-accent',
      )}
      title={`Voir « ${list.name} »`}
    >
      {list.name}
      <span className="ml-1 tabular-nums opacity-70">{count}</span>
    </button>
  )
}
