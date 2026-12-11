import { useEffect, useMemo, useRef, useState } from 'react'
import { useDndMonitor, useDroppable } from '@dnd-kit/core'
import type { DragOverEvent } from '@dnd-kit/core'
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable'

import {
  Button,
  ConfirmButton,
  IconButton,
  InlineEdit,
  TextArea,
  cx,
} from '../../components/ui'
import { nowIso } from '../../lib/id'
import { LIST_ONGOING } from '../../lib/lists'
import type { Nesting } from '../../lib/nesting'
import { isSeparator } from '../../lib/separator'
import { useStore } from '../../lib/state'
import type { Card, Goal, ID, Label, List } from '../../lib/types'
import { CardFace, CardTile, SeparatorTile } from './CardTile'
import { LabelGrid } from './LabelGrid'

/** L'onglet ouvert : un choix d'affichage, gardé sur la machine. */
const TAB_KEY = 'pool-panel-tab'

/** Le préfixe des zones de dépôt de colonne ([[features/board/BoardView.tsx]]). */
const LIST_DROP = 'list:'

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
  onReorder,
  labelsById,
  goalsById,
  onOpenCard,
  nesting,
  viewListId,
  viewCards,
  focusListId,
}: {
  boardId: ID
  /** Les listes de réserve, dans l'ordre du tableau. */
  lists: List[]
  /** Les cartes d'une liste, dans l'ordre d'affichage (glissement compris). */
  cardsOf: (listId: ID) => Card[]
  /** Ranger un onglet à la place d'un autre. */
  onReorder: (movedId: ID, targetId: ID) => void
  labelsById: Map<ID, Label>
  goalsById: Map<ID, Goal>
  onOpenCard: (cardId: ID) => void
  /** Les familles de cartes ([[lib/nesting.ts]]). */
  nesting: Nesting
  /**
   * L'onglet qui rassemble au lieu de contenir : REMINDER montre toutes les
   * cartes datées du tableau, où qu'elles vivent ([[lib/lists.ts]]).
   */
  viewListId: ID | undefined
  viewCards: Card[]
  /** ONGOING : ses cartes n'ont pas de flèche pour y être envoyées. */
  focusListId: ID | undefined
}) {
  const store = useStore()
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
  /** Menu contextuel d'un onglet : quelle liste, et où a eu lieu le clic droit. */
  const [menu, setMenu] = useState<{ listId: ID; x: number; y: number } | null>(null)
  /** Onglet en cours de déplacement, et celui qu'il survole. */
  const [dragTab, setDragTab] = useState<ID | null>(null)
  const [overTab, setOverTab] = useState<ID | null>(null)

  const active = lists.find((list) => list.id === wanted) ?? lists[0]
  const activeId = active?.id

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

  /** L'onglet ouvert est-il REMINDER, qui rassemble au lieu de contenir ? */
  const view = active !== undefined && active.id === viewListId
  const cards = view ? viewCards : active ? cardsOf(active.id) : []
  const countOf = (list: List) =>
    list.id === viewListId
      ? viewCards.length
      : cardsOf(list.id).filter((card) => !isSeparator(card.title)).length
  const labelsOf = (card: Card) =>
    card.labelIds.map((id) => labelsById.get(id)).filter((label): label is Label => label !== undefined)
  /** La liste visée par le clic droit — elle a pu être supprimée entre-temps. */
  const menuList = menu ? lists.find((list) => list.id === menu.listId) : undefined

  const openTab = (listId: ID) => {
    setWanted(listId)
    setComposing(false)
    setPicking(null)
  }

  /**
   * L'onglet survolé par une carte en l'air s'ouvre — une fois chacun par geste.
   *
   * C'était un effet de rendu posé dans l'onglet lui-même, et il bouclait
   * (React #185, « Maximum update depth exceeded ») : ouvrir un onglet déplace
   * la carte d'une liste à l'autre dans l'arrangement provisoire, donc change
   * le compte des deux onglets, donc leur largeur et la ligne où la barre se
   * replie ; dnd-kit re-mesure, désigne l'onglet voisin, qui s'ouvre, qui
   * redéplace la barre. Trois tours et l'application s'arrête.
   *
   * D'où deux garde-fous. L'ouverture part d'un ÉVÉNEMENT — `onDragOver` ne se
   * déclenche qu'au changement de cible, là où l'effet repartait à chaque
   * rendu. Et un onglet qui s'est ouvert de lui-même ne se rouvre plus avant le
   * dépôt : même si la cible se met à osciller, le va-et-vient s'éteint.
   */
  const autoOpened = useRef<Set<ID>>(new Set())
  const monitor = useMemo(
    () => ({
      onDragStart: () => autoOpened.current.clear(),
      onDragEnd: () => autoOpened.current.clear(),
      onDragCancel: () => autoOpened.current.clear(),
      onDragOver: ({ active: dragged, over }: DragOverEvent) => {
        if (dragged.data.current?.type !== 'card' || !over) return
        const raw = String(over.id)
        const listId = raw.startsWith(LIST_DROP) ? raw.slice(LIST_DROP.length) : raw
        // Ni la liste déjà ouverte, ni une carte, ni une colonne d'ailleurs.
        if (listId === activeId || autoOpened.current.has(listId)) return
        if (!lists.some((list) => list.id === listId)) return
        autoOpened.current.add(listId)
        openTab(listId)
      },
    }),
    [activeId, lists],
  )
  useDndMonitor(monitor)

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
        {/* Le même compte que l'onglet : les séparateurs ne sont pas des tâches.
            Aucun bouton de pli : la réserve est ancrée, elle ne se referme pas. */}
        <span className="text-xs text-muted tabular-nums">
          {active ? countOf(active) : 0}
        </span>
      </header>

      {/* Un onglet par liste de réserve. Survolé par une carte en cours de
          glissement, il s'ouvre : on voit où la carte va tomber. Clic droit :
          les actions de la liste. Et il se déplace : l'ordre des onglets est
          celui des listes du tableau. */}
      {/* Une seule ligne, quoi qu'il arrive (demande user) : les onglets se
          serrent et tronquent leur nom plutôt que de passer à la ligne. */}
      <div className="flex items-center gap-0.5 overflow-hidden border-b border-line px-1.5 py-1.5">
        {lists.map((list) => (
          <PoolTab
            key={list.id}
            list={list}
            active={active?.id === list.id}
            count={countOf(list)}
            onPick={() => openTab(list.id)}
            onMenu={(x, y) => setMenu({ listId: list.id, x, y })}
            dragging={dragTab === list.id}
            over={overTab === list.id && dragTab !== null && dragTab !== list.id}
            onDragStart={() => setDragTab(list.id)}
            onDragEnd={() => {
              setDragTab(null)
              setOverTab(null)
            }}
            onDragOverTab={() => setOverTab(list.id)}
            onDropTab={() => {
              if (dragTab !== null && dragTab !== list.id) onReorder(dragTab, list.id)
              setDragTab(null)
              setOverTab(null)
            }}
          />
        ))}
        {/* Pas de « + » : les listes de la réserve sont celles-là et pas
            d'autres. En ajouter une à la volée, c'était se refaire un tableau
            — et l'écran n'a de la place que pour le travail en cours. */}
      </div>

      <div ref={setDropRef} className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {view ? (
          /* REMINDER ne montre pas une liste mais une vue : ses cartes vivent
             ailleurs, dans TODAY, dans ONGOING, dans l'attente. On ne les
             déplace donc pas d'ici — elles s'ouvrent, se cochent, et partent
             dans ONGOING par leur flèche. */
          <div className="flex flex-col gap-1.5">
            {cards.map((card) => (
              <div
                key={card.id}
                role="button"
                tabIndex={0}
                className="cursor-pointer text-left"
                onClick={() => onOpenCard(card.id)}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter') return
                  event.preventDefault()
                  onOpenCard(card.id)
                }}
              >
                <CardFace
                  card={card}
                  labels={labelsOf(card)}
                  goal={card.goalId ? goalsById.get(card.goalId) : undefined}
                  onToggleDone={() => void store.setCardDone(card.id, card.doneAt === null)}
                  onSendOngoing={
                    card.listId === focusListId
                      ? undefined
                      : () => void store.sendCardTo(card.id, LIST_ONGOING, 'end')
                  }
                />
              </div>
            ))}
          </div>
        ) : (
          <SortableContext
            items={cards.map((card) => card.id)}
            strategy={verticalListSortingStrategy}
          >
            <div className="flex flex-col gap-1.5">
              {cards.map((card) =>
                isSeparator(card.title) ? (
                  <SeparatorTile key={card.id} card={card} />
                ) : (
                  <CardTile
                    key={card.id}
                    card={card}
                    labels={labelsOf(card)}
                    goal={card.goalId ? goalsById.get(card.goalId) : undefined}
                    onOpen={() => onOpenCard(card.id)}
                    onToggleDone={() => void store.setCardDone(card.id, card.doneAt === null)}
                    // En queue d'ONGOING : un nouvel onglet à droite, sans
                    // changer celui qu'on a sous les yeux.
                    onSendOngoing={() => void store.sendCardTo(card.id, LIST_ONGOING, 'end')}
                    nesting={nesting}
                  />
                ),
              )}
            </div>
          </SortableContext>
        )}
        {active === undefined ? (
          <p className="py-6 text-center text-xs text-muted">Aucune liste de réserve.</p>
        ) : cards.length === 0 ? (
          <p className="py-6 text-center text-xs text-muted">
            {view ? (
              'Aucune carte datée.'
            ) : (
              <>
                Rien dans « {active.name} ».
                <br />
                Dépose une carte ici.
              </>
            )}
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

      {menuList && menu ? (
        <TabMenu
          list={menuList}
          count={countOf(menuList)}
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
        />
      ) : null}
    </aside>
  )
}

/**
 * Les actions d'une liste de réserve, au clic droit sur son onglet.
 *
 * Deux sorties, et la distance qui les sépare est voulue : **archiver** range
 * la liste sans rien perdre — les cartes restent dans la recherche et
 * l'archive —, **supprimer** efface la liste ET ses tâches, sans retour. Le
 * nombre de tâches est écrit sur le bouton : c'est ce qu'on s'apprête à
 * perdre.
 */
function TabMenu({
  list,
  count,
  x,
  y,
  onClose,
}: {
  list: List
  count: number
  x: number
  y: number
  onClose: () => void
}) {
  const store = useStore()

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <>
      {/* Voile transparent : un clic hors du menu le referme. */}
      <div className="fixed inset-0 z-40" onMouseDown={onClose} onContextMenu={onClose} />
      <div
        className="fixed z-50 w-60 rounded-xl border border-line bg-surface p-3 shadow-xl"
        // Collé au curseur, puis ramené dans l'écran s'il déborde en bas.
        style={{ left: x, top: Math.min(y, Math.max(8, window.innerHeight - 170)) }}
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="min-w-0 truncate text-xs font-semibold text-muted">
            Liste « {list.name} »
          </span>
          <IconButton label="Fermer" onClick={onClose}>
            ✕
          </IconButton>
        </div>

        <ConfirmButton
          className="w-full"
          confirmLabel="Confirmer l'archivage"
          onConfirm={() => {
            onClose()
            void store.updateList(list.id, { archivedAt: nowIso() })
          }}
        >
          Archiver cette liste
        </ConfirmButton>

        <div className="my-2 border-t border-line" />

        <ConfirmButton
          className="w-full"
          confirmLabel={
            count === 0
              ? 'Confirmer la suppression'
              : `Supprimer ${count} tâche${count > 1 ? 's' : ''} — définitif`
          }
          onConfirm={() => {
            onClose()
            void store.deleteList(list.id)
          }}
        >
          Supprimer la liste
        </ConfirmButton>
        <p className="mt-1.5 px-1 text-[11px] leading-snug text-muted">
          {count === 0
            ? 'La liste est vide : il n’y a rien à perdre.'
            : `La suppression emporte les ${count} tâche${count > 1 ? 's' : ''} de la liste, sans retour. L’archivage, lui, les garde.`}
        </p>
      </div>
    </>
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
  onMenu,
  dragging,
  over,
  onDragStart,
  onDragEnd,
  onDragOverTab,
  onDropTab,
}: {
  list: List
  active: boolean
  count: number
  onPick: () => void
  /** Clic droit : les actions de la liste, à l'endroit du clic. */
  onMenu: (x: number, y: number) => void
  /** Cet onglet est celui qu'on déplace. */
  dragging: boolean
  /** Un autre onglet le survole : c'est ici qu'il se posera. */
  over: boolean
  onDragStart: () => void
  onDragEnd: () => void
  onDragOverTab: () => void
  onDropTab: () => void
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: `${LIST_DROP}${list.id}`,
    data: { type: 'container', listId: list.id },
  })

  return (
    <button
      ref={setNodeRef}
      type="button"
      onClick={onPick}
      onContextMenu={(event) => {
        event.preventDefault()
        onMenu(event.clientX, event.clientY)
      }}
      /* Glisser-déposer natif, et non dnd-kit : l'onglet est déjà une zone de
         dépôt du tableau pour les cartes. Deux systèmes d'événements séparés,
         donc aucun risque qu'un geste prenne l'autre pour lui. */
      draggable
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = 'move'
        // Firefox refuse de démarrer un glissement sans données.
        event.dataTransfer.setData('text/plain', list.id)
        onDragStart()
      }}
      onDragEnd={onDragEnd}
      onDragOver={(event) => {
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        onDragOverTab()
      }}
      onDrop={(event) => {
        event.preventDefault()
        onDropTab()
      }}
      className={cx(
        'flex min-w-0 items-center gap-0.5 rounded-lg px-1 py-1 text-[11px] font-semibold tracking-tight transition-colors',
        active
          ? 'bg-accent/15 text-accent'
          : 'text-muted hover:bg-surface hover:text-ink',
        (isOver && !active) || over ? 'ring-1 ring-accent' : '',
        dragging && 'opacity-40',
      )}
      title={`Voir « ${list.name} » — glisser pour ranger`}
    >
      <span className="truncate">{list.name}</span>
      {/* Largeur fixe, et non ajustée au nombre : pendant un glissement le
          compte bouge (la carte en l'air est déjà comptée dans sa liste
          d'arrivée), et un chiffre de plus suffisait à décaler la barre sous le
          curseur — donc à désigner un autre onglet, qui s'ouvrait, qui la
          décalait encore. Deux chiffres couvrent ce qu'une liste de réserve
          porte. */}
      <span className="inline-block min-w-[1.5ch] shrink-0 text-center tabular-nums opacity-70">
        {count}
      </span>
    </button>
  )
}
