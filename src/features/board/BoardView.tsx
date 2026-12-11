import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MeasuringStrategy,
  MouseSensor,
  TouchSensor,
  closestCorners,
  pointerWithin,
  rectIntersection,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import type {
  CollisionDetection,
  DragEndEvent,
  DragOverEvent,
  DragStartEvent,
  UniqueIdentifier,
} from '@dnd-kit/core'
import {
  SortableContext,
  arrayMove,
  horizontalListSortingStrategy,
  sortableKeyboardCoordinates,
} from '@dnd-kit/sortable'

import { Button, ConfirmButton } from '../../components/ui'
import { nowIso } from '../../lib/id'
import { byPosition } from '../../lib/ordering'
import { isDockList } from '../../lib/dock'
import type { DockSlot } from '../../lib/dock'
import {
  isDoneList,
  isOngoingList,
  isReminderList,
  isTodayList,
  isWaitingList,
} from '../../lib/lists'
import { isSeparator } from '../../lib/separator'
import { useStore } from '../../lib/state'
import type { Board, Card, ID, Label } from '../../lib/types'
import {
  PLAN_DROP_EVENT,
  PLAN_HOVER_EVENT,
  RAIL_GRID_ATTR,
} from '../calendar/DayRail'
import { BoardDock, DOCK_DROP_PREFIX, ensureDockList } from './BoardDock'
import { dotStyle } from '../../lib/palette'
import { nestColumn, readLinks } from '../../lib/nesting'
import type { Nesting } from '../../lib/nesting'
import { cardWindowOpen } from './CardDetail'
import { CardFace } from './CardTile'
import { ListColumn, tabTitle } from './ListColumn'
import { PoolPanel } from './PoolPanel'
import { WaitingPanel, useWaitingFilter } from './WaitingPanel'

/** `list:<id>` pour les colonnes, l'identifiant nu pour les cartes : les deux familles cohabitent dans un même DndContext. */
const LIST_PREFIX = 'list:'

type Arrangement = Record<ID, ID[]>

/**
 * Détection de collision.
 *
 * Règle commune aux deux familles : **dnd-kit ne décale les voisins que si
 * `over` appartient au même `SortableContext` que l'élément déplacé.** Laissé à
 * lui-même, `closestCorners` renvoie n'importe quel droppable — une carte
 * pendant qu'on déplace une colonne, une colonne pendant qu'on déplace une
 * carte — et l'aperçu de réorganisation ne se produit jamais.
 *
 * On filtre donc les collisions par type selon ce qui est déplacé.
 */
const collisionForBoard: CollisionDetection = (args) => {
  const typeOf = (id: UniqueIdentifier) =>
    args.droppableContainers.find((container) => container.id === id)?.data.current?.type
  const dragged = args.active.data.current?.type

  if (dragged === 'card') {
    const within = pointerWithin(args)
    // La barre du bas flotte au-dessus du tableau : viser une section l'emporte
    // sur la colonne qu'elle recouvre.
    const dock = within.filter((collision) => typeOf(collision.id) === 'dock')
    if (dock.length > 0) return dock
    const cards = within.filter((collision) => typeOf(collision.id) === 'card')
    if (cards.length > 0) return cards
    const containers = within.filter((collision) => typeOf(collision.id) === 'container')
    if (containers.length > 0) return containers
    // Hors de tout (entre deux colonnes, capteur clavier…) : au plus proche,
    // toujours sans les sortables de liste.
    return rectIntersection(args).filter((collision) => typeOf(collision.id) !== 'list')
  }

  if (dragged === 'list') {
    // Ne garder QUE les colonnes : les cartes et les zones de dépôt qu'elles
    // contiennent gagnaient sinon la collision, et les colonnes voisines
    // restaient immobiles jusqu'au dépôt.
    const onlyLists = (collisions: ReturnType<CollisionDetection>) =>
      collisions.filter((collision) => typeOf(collision.id) === 'list')
    const within = onlyLists(pointerWithin(args))
    if (within.length > 0) return within
    // Pointeur entre deux colonnes ou hors du tableau : la plus proche.
    return onlyLists(closestCorners(args))
  }

  return closestCorners(args)
}

/** Le point (x, y) est-il au-dessus de la grille du rail d'agenda ? */
function overRail(x: number, y: number): boolean {
  const grid = document.querySelector(`[${RAIL_GRID_ATTR}]`)
  if (!grid) return false
  const box = grid.getBoundingClientRect()
  return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom
}

export function BoardView({ board, onOpenCard }: { board: Board; onOpenCard: (id: ID) => void }) {
  const store = useStore()
  const [activeId, setActiveId] = useState<UniqueIdentifier | null>(null)
  /**
   * Le geste est parti d'un onglet du bureau. Noté au départ, et non relu en
   * route : sortie d'ONGOING, la carte redevient une vignette dans la liste
   * survolée, et l'aperçu changerait de forme sous le pointeur.
   */
  const [dragFromTab, setDragFromTab] = useState(false)
  /** Arrangement provisoire pendant un glissement, pour voir la carte changer de colonne en direct. */
  const [dragArrangement, setDragArrangement] = useState<Arrangement | null>(null)
  /**
   * Liste réduite ouverte le temps d'un survol. Jamais écrite en base : à la
   * fin du geste l'état retombe à `null` et la colonne se referme seule.
   */
  const [peeked, setPeeked] = useState<ID | null>(null)

  // Fond d'écran du tableau : clé absente = jamais chargé pour ce tableau.
  const wallpaper = store.wallpapers[board.id]
  useEffect(() => {
    if (wallpaper === undefined) void store.loadWallpaper(board.id)
  }, [wallpaper, store, board.id])

  /** Toutes les listes du tableau, dans l'ordre : c'est la référence des positions. */
  const allLists = useMemo(
    () =>
      store.lists
        .filter((list) => list.boardId === board.id && list.archivedAt === null)
        .sort(byPosition),
    [store.lists, board.id],
  )

  /**
   * Toutes les listes qui portent des cartes sur le tableau : MODELS, PIN,
   * INBOX et BACKLOG vivent dans la barre du bas, DONE dans son journal, et
   * toutes en sont exclues. C'est la référence pour le glisser-déposer — le
   * panneau d'attente en fait partie, même s'il s'affiche à l'écart.
   */
  const columns = useMemo(
    () => allLists.filter((list) => !isDockList(list) && !isDoneList(list)),
    [allLists],
  )

  /** WAITING : plus une colonne qui défile, un panneau ancré à droite. */
  const waitingList = useMemo(() => columns.find(isWaitingList), [columns])

  /** Les colonnes du tableau proprement dit, hors panneau d'attente. */
  const lists = useMemo(() => columns.filter((list) => !isWaitingList(list)), [columns])

  /**
   * Le focus : ONGOING, ce sur quoi on travaille maintenant, seule colonne au
   * milieu de l'écran. À défaut (liste renommée, tableau neuf) TODAY puis la
   * première colonne font l'affaire — mieux vaut un milieu habité qu'un vide.
   */
  const focusList = useMemo(
    () => lists.find(isOngoingList) ?? lists.find(isTodayList) ?? lists[0],
    [lists],
  )

  /**
   * La réserve, à gauche, un onglet par liste, dans l'ordre du tableau — que
   * le user range lui-même en déplaçant les onglets (`reorderList`). Il y
   * avait ici une règle « TODAY en tête quoi qu'il arrive » : un ordre imposé
   * et un ordre qu'on choisit ne peuvent pas coexister, c'est le choix qui
   * gagne.
   */
  const poolLists = useMemo(
    () => lists.filter((list) => list.id !== focusList?.id),
    [lists, focusList],
  )

  /**
   * Déplacer un onglet sur un autre. Même règle que partout ailleurs : venu
   * de la gauche, il se pose APRÈS la cible ; venu de la droite, AVANT. Sans
   * cela, la dernière place serait inatteignable.
   *
   * L'index attendu par `moveList` se compte sur toutes les listes du tableau
   * — la barre du bas et les panneaux compris —, pas sur les seuls onglets.
   */
  const reorderList = (movedId: ID, targetId: ID) => {
    if (movedId === targetId) return
    const from = allLists.findIndex((list) => list.id === movedId)
    const to = allLists.findIndex((list) => list.id === targetId)
    if (from === -1 || to === -1) return
    const at = allLists
      .filter((list) => list.id !== movedId)
      .findIndex((list) => list.id === targetId)
    void store.moveList(movedId, from < to ? at + 1 : at)
  }

  /* ----------------------------------------------- Raccourcis de survol --
   * C archive la carte sous le curseur, D la duplique sur place. (R réduisait
   * la liste survolée : plus aucune colonne ne se réduit, les deux panneaux
   * sont ancrés et le milieu doit rester habité.)
   *
   * Le survol est résolu à la frappe par elementFromPoint sur la dernière
   * position connue de la souris : aucun état React, aucun re-rendu, et cela
   * reste juste après un défilement (coordonnées viewport des deux côtés).
   */
  const mouse = useRef({ x: -1, y: -1 })
  /** Titre de la carte en cours de glissement, ou null : lu par les écouteurs. */
  const draggedTitle = useRef<string | null>(null)
  /** Étiquettes de la carte saisie : elles désignent l'agenda d'arrivée. */
  const draggedLabels = useRef<string[]>([])

  useEffect(() => {
    const onMove = (event: MouseEvent) => {
      mouse.current = { x: event.clientX, y: event.clientY }
      // Une carte traîne au-dessus du rail : il faut qu'il montre l'heure visée.
      if (draggedTitle.current === null) return
      globalThis.dispatchEvent(
        new CustomEvent(PLAN_HOVER_EVENT, {
          detail: { clientY: overRail(event.clientX, event.clientY) ? event.clientY : null },
        }),
      )
    }

    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return
      const key = event.key.toLowerCase()
      if (key !== 'c' && key !== 'd') return
      // Une fiche ouverte en fenêtre prend tout le clavier : sans cela, « c »
      // archivait la carte restée sous le curseur, derrière la fenêtre.
      if (cardWindowOpen()) return
      // Jamais pendant une saisie : le raccourci mangerait la lettre tapée.
      const target = event.target as HTMLElement | null
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return

      const at = document.elementFromPoint(mouse.current.x, mouse.current.y)
      if (!at) return
      const cardEl = at.closest('[data-card-id]')
      if (!cardEl) return
      const id = cardEl.getAttribute('data-card-id') as ID
      if (key === 'c') void store.updateCard(id, { archivedAt: nowIso() })
      if (key === 'd') void store.duplicateCard(id)
      event.preventDefault()
    }

    window.addEventListener('mousemove', onMove, { passive: true })
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('keydown', onKey)
    }
  }, [store, board.id])

  const labelsById = useMemo(
    () => new Map(store.labels.map((label) => [label.id, label] as const)),
    [store.labels],
  )
  const goalsById = useMemo(
    () => new Map(store.goals.map((goal) => [goal.id, goal] as const)),
    [store.goals],
  )

  const boardCards = useMemo(
    () => store.cards.filter((card) => card.boardId === board.id && card.archivedAt === null),
    [store.cards, board.id],
  )

  /** Qui est née de quelle étape, et de quelle carte ([[lib/nesting.ts]]). */
  const links = useMemo(() => readLinks(boardCards), [boardCards])

  /** REMINDER : l'onglet qui rassemble les cartes datées ([[lib/lists.ts]]). */
  const reminderList = useMemo(() => poolLists.find(isReminderList), [poolLists])

  /**
   * Ce qu'il montre : toutes les cartes datées du tableau, où qu'elles
   * vivent — plus celles qu'on a parquées dans la liste elle-même, pour
   * qu'une carte déposée là ne disparaisse pas. De la plus proche échéance à
   * la plus lointaine ; les cartes sans date ferment la marche.
   */
  const reminderCards = useMemo(() => {
    if (!reminderList) return []
    const shown = new Set(
      allLists.filter((list) => !isDockList(list) && !isDoneList(list)).map((list) => list.id),
    )
    return boardCards
      .filter(
        (card) =>
          card.doneAt === null &&
          !isSeparator(card.title) &&
          shown.has(card.listId) &&
          (card.dueOn !== null || card.listId === reminderList.id),
      )
      .sort(
        (a, b) =>
          (a.dueOn ?? '9999-99-99').localeCompare(b.dueOn ?? '9999-99-99') ||
          a.position - b.position,
      )
  }, [boardCards, allLists, reminderList])

  /** Ce que le panneau d'attente affiche ([[features/board/WaitingPanel.tsx]]). */
  const waitingFilter = useWaitingFilter()

  /**
   * Les familles repliées à la main. Un choix d'affichage, gardé en mémoire
   * et jamais écrit en base : au rechargement, tout est déplié — ce qui
   * attend doit se voir.
   */
  const [folded, setFolded] = useState<ReadonlySet<ID>>(() => new Set<ID>())
  const toggleFold = useCallback((cardId: ID) => {
    setFolded((prev) => {
      const next = new Set(prev)
      if (!next.delete(cardId)) next.add(cardId)
      return next
    })
  }, [])

  /**
   * L'ordre d'affichage de chaque colonne, familles rangées : une carte née
   * d'une étape se glisse sous sa mère quand les deux sont dans la même
   * colonne (demande user). C'est aussi l'ordre dont le glisser-déposer se
   * sert plus bas — les deux ne peuvent pas diverger.
   */
  const nested = useMemo(() => {
    const arrangement: Arrangement = {}
    const depth = new Map<ID, number>()
    const daughters = new Map<ID, number>()
    // `columns` et non `lists` : sans la liste d'attente ici, une carte lâchée
    // sur le panneau n'aurait aucune colonne d'accueil et reviendrait d'où elle
    // vient.
    for (const list of columns) {
      const ids = boardCards
        .filter((card) => card.listId === list.id)
        // Le panneau d'attente trie par étiquette et met des cartes de côté
        // ([[features/board/WaitingPanel.tsx]]). Le tri se fait ici, dans
        // l'ordre même que lit le glisser-déposer : une carte retirée de
        // l'affichage mais restée dans cet ordre, et une carte lâchée se
        // poserait à côté d'une invisible.
        .filter((card) => list.id !== waitingList?.id || waitingFilter.keeps(card))
        .sort(byPosition)
        .map((card) => card.id)
      // Le bureau n'affiche pas des vignettes mais des onglets : rien ne s'y
      // replie, sinon une carte disparaîtrait sans rien pour la rappeler.
      const column = nestColumn(
        ids,
        links,
        (id) => list.id !== focusList?.id && folded.has(id),
      )
      arrangement[list.id] = column.ids
      for (const [id, level] of column.depth) depth.set(id, level)
      for (const [id, count] of column.daughters) daughters.set(id, count)
    }
    return { arrangement, depth, daughters }
  }, [columns, boardCards, links, folded, focusList, waitingList, waitingFilter])

  const baseArrangement = nested.arrangement

  /** Ce que les colonnes ont besoin de savoir pour afficher leurs familles. */
  const nesting = useMemo<Nesting>(
    () => ({
      motherOf: links.motherOf,
      depthOf: nested.depth,
      daughtersOf: nested.daughters,
      folded,
      toggleFold,
      openCard: onOpenCard,
    }),
    [links, nested, folded, toggleFold, onOpenCard],
  )

  const arrangement = dragArrangement ?? baseArrangement
  const cardsById = useMemo(
    () => new Map(store.cards.map((card) => [card.id, card] as const)),
    [store.cards],
  )

  /** Les cartes d'une liste, dans l'ordre affiché — arrangement de glissement compris. */
  const cardsOfList = (listId: ID): Card[] =>
    (arrangement[listId] ?? [])
      .map((id) => cardsById.get(id))
      .filter((card): card is Card => card !== undefined)

  const sensors = useSensors(
    // Souris : un petit seuil, pour que le clic ouvre encore la carte.
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // Tactile : appui maintenu, sinon le défilement de la page devient impossible.
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const containerOf = (arr: Arrangement, cardId: UniqueIdentifier): ID | undefined =>
    Object.keys(arr).find((listId) => arr[listId].includes(String(cardId)))

  /** Résout ce qui est survolé en une colonne : soit la colonne elle-même, soit celle de la carte survolée. */
  const resolveContainer = (arr: Arrangement, overId: UniqueIdentifier | undefined): ID | undefined => {
    if (overId === undefined) return undefined
    const raw = String(overId)
    if (raw.startsWith(LIST_PREFIX)) return raw.slice(LIST_PREFIX.length)
    if (arr[raw]) return raw
    return containerOf(arr, raw)
  }

  const onDragStart = (event: DragStartEvent) => {
    setActiveId(event.active.id)
    setDragFromTab(event.active.data.current?.tab === true)
    if (event.active.data.current?.type !== 'card') return
    setDragArrangement(baseArrangement)
    const dragged = cardsById.get(String(event.active.id))
    draggedTitle.current = dragged?.title ?? ''
    draggedLabels.current = (dragged?.labelIds ?? [])
      .map((id) => labelsById.get(id)?.name)
      .filter((name): name is string => name !== undefined)
  }

  const onDragOver = (event: DragOverEvent) => {
    const { active, over } = event
    if (active.data.current?.type !== 'card' || !over) return

    // Une carte survole une liste réduite : on la déplie pour qu'elle se vise
    // comme les autres. Hors d'une liste réduite, rien n'est déplié.
    const hovered = resolveContainer(dragArrangement ?? baseArrangement, over.id)
    const folded = lists.find((list) => list.id === hovered && list.collapsed)
    setPeeked(folded?.id ?? null)

    setDragArrangement((current) => {
      const arr = current ?? baseArrangement
      const from = containerOf(arr, active.id)
      const to = resolveContainer(arr, over.id)
      if (!from || !to || from === to) return arr

      const overRaw = String(over.id)
      const target = arr[to]
      const overIndex = target.indexOf(overRaw)
      // Sous la moitié de la carte survolée → on s'insère après elle : c'est ce
      // qui fait que les cartes « s'écartent » du bon côté avant le dépôt.
      const activeTop = active.rect.current.translated?.top
      const below =
        overIndex !== -1 &&
        activeTop !== undefined &&
        activeTop > over.rect.top + over.rect.height / 2
      // Survol de la colonne elle-même, et non d'une carte : la place est en
      // TÊTE — dernier arrivé, premier affiché.
      const insertAt = overIndex === -1 ? 0 : overIndex + (below ? 1 : 0)

      return {
        ...arr,
        [from]: arr[from].filter((id) => id !== String(active.id)),
        [to]: [...target.slice(0, insertAt), String(active.id), ...target.slice(insertAt)],
      }
    })
  }

  const onDragEnd = async (event: DragEndEvent) => {
    const { active, over } = event
    setActiveId(null)
    // Le geste est fini : une liste dépliée pour l'occasion se referme.
    setPeeked(null)
    const title = draggedTitle.current
    const labels = draggedLabels.current
    draggedTitle.current = null
    draggedLabels.current = []
    globalThis.dispatchEvent(new CustomEvent(PLAN_HOVER_EVENT, { detail: { clientY: null } }))

    /*
     * Lâchée sur une section de la barre du bas : la carte y déménage. La
     * liste de la section naît ici si elle n'existait pas encore.
     */
    const overId = over ? String(over.id) : ''
    if (overId.startsWith(DOCK_DROP_PREFIX)) {
      setDragArrangement(null)
      const slot = overId.slice(DOCK_DROP_PREFIX.length) as DockSlot
      const target = await ensureDockList(store, board.id, allLists, slot)
      if (target) await store.moveCard(String(active.id), target.id, Number.MAX_SAFE_INTEGER)
      return
    }

    /*
     * Lâchée sur le rail d'agenda : la carte ne change pas de liste, elle se
     * pose dans la journée. Le test est géométrique et non par `over` — le
     * rail n'appartient pas au DndContext du tableau, il vit au-dessus de
     * toute l'application.
     */
    if (title !== null && overRail(mouse.current.x, mouse.current.y)) {
      setDragArrangement(null)
      globalThis.dispatchEvent(
        new CustomEvent(PLAN_DROP_EVENT, { detail: { clientY: mouse.current.y, title, labels } }),
      )
      return
    }

    if (active.data.current?.type === 'list') {
      setDragArrangement(null)
      if (!over || over.id === active.id) return
      // `collisionForBoard` ne renvoie que des colonnes pendant un drag de
      // colonne : `over.id` est donc toujours un `list:<id>`, plus besoin de
      // remonter depuis une carte comme auparavant.
      const from = allLists.findIndex((list) => `${LIST_PREFIX}${list.id}` === String(active.id))
      const to = allLists.findIndex((list) => `${LIST_PREFIX}${list.id}` === String(over.id))
      if (from === -1 || to === -1 || from === to) return
      await store.moveList(allLists[from].id, to)
      return
    }

    const arr = dragArrangement ?? baseArrangement
    const cardId = String(active.id)
    const to = resolveContainer(arr, over?.id)
    if (!to) {
      setDragArrangement(null)
      return
    }

    const column = arr[to]
    const currentIndex = column.indexOf(cardId)
    const overRaw = over ? String(over.id) : ''
    const overIndex = column.indexOf(overRaw)
    const finalColumn =
      currentIndex !== -1 && overIndex !== -1 && currentIndex !== overIndex
        ? arrayMove(column, currentIndex, overIndex)
        : column
    const finalIndex = finalColumn.indexOf(cardId)

    // Placement par voisins visibles : indépendant de tout état d'affichage.
    const before = finalIndex > 0 ? finalColumn[finalIndex - 1] : null
    const after = finalIndex < finalColumn.length - 1 ? finalColumn[finalIndex + 1] : null

    await store.moveCardBetween(cardId, to, before, after)
    // Après l'écriture seulement : sinon l'ancien ordre réapparaîtrait un instant.
    setDragArrangement(null)
  }

  const activeCard = activeId ? cardsById.get(String(activeId)) : undefined
  const activeList =
    activeId && String(activeId).startsWith(LIST_PREFIX)
      ? lists.find((list) => list.id === String(activeId).slice(LIST_PREFIX.length))
      : undefined

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <DndContext
        sensors={sensors}
        collisionDetection={collisionForBoard}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDragEnd={(event) => void onDragEnd(event)}
        onDragCancel={() => {
          setActiveId(null)
          setDragArrangement(null)
          setPeeked(null)
        }}
        // Une liste réduite qui s'ouvre en plein glissement déplace tout ce
        // qui la suit : sans re-mesure permanente, dnd-kit viserait les
        // anciennes positions.
        measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
      >
        {/* Trois zones ancrées, et rien qui défile horizontalement : la
            réserve à gauche, le travail en cours au milieu, ce qui attend à
            droite. Le tableau en colonnes montrait tout à la fois — donc rien
            en particulier. */}
        <div className="flex min-h-0 flex-1">
          <PoolPanel
            boardId={board.id}
            lists={poolLists}
            cardsOf={cardsOfList}
            onReorder={reorderList}
            labelsById={labelsById}
            goalsById={goalsById}
            onOpenCard={onOpenCard}
            nesting={nesting}
            viewListId={reminderList?.id}
            viewCards={reminderCards}
            focusListId={focusList?.id}
          />

          {/* `items-start` : la colonne prend la hauteur de son contenu, comme
              sur Trello. Le fond d'écran, lui, est posé au niveau de l'app
              entière et reste visible de part et d'autre. */}
          <div className="flex min-h-0 flex-1 items-start justify-center overflow-auto px-3 pt-3 pb-24">
            {focusList ? (
              <SortableContext
                items={[`${LIST_PREFIX}${focusList.id}`]}
                strategy={horizontalListSortingStrategy}
              >
                <ListColumn
                  focus
                  key={focusList.id}
                  list={focusList}
                  cards={cardsOfList(focusList.id)}
                  labelsById={labelsById}
                  goalsById={goalsById}
                  onOpenCard={onOpenCard}
                  hasWallpaper={Boolean(wallpaper)}
                  peeking={peeked === focusList.id}
                />
              </SortableContext>
            ) : (
              <p className="pt-12 text-sm text-muted">
                Aucune colonne — crée « ONGOING » depuis la réserve, à gauche.
              </p>
            )}
          </div>

          {waitingList ? (
            <WaitingPanel
              list={waitingList}
              cards={cardsOfList(waitingList.id)}
              everything={boardCards.filter((card) => card.listId === waitingList.id)}
              labelsById={labelsById}
              goalsById={goalsById}
              onOpenCard={onOpenCard}
              nesting={nesting}
              filter={waitingFilter}
            />
          ) : null}
        </div>

        <DragOverlay dropAnimation={null}>
          {activeCard && dragFromTab ? (
            // Un onglet qu'on déplace reste un onglet : pas la peine de faire
            // surgir la carte entière (demande user).
            <div className="flex items-center gap-1.5 rounded-lg border border-accent/50 bg-surface px-2 py-1 text-xs font-semibold text-accent shadow-lg">
              <span
                aria-hidden
                className="size-2 shrink-0 rounded-full"
                style={(() => {
                  const color = activeCard.labelIds
                    .map((id) => labelsById.get(id))
                    .find((label) => label !== undefined)?.color
                  return color ? dotStyle(color) : undefined
                })()}
              />
              <span className="min-w-0 truncate">{tabTitle(activeCard.title)}</span>
            </div>
          ) : activeCard ? (
            // Légèrement transparent : on voit le tableau se réorganiser dessous.
            <div className="w-72 opacity-80">
              <CardFace
                card={activeCard}
                labels={activeCard.labelIds
                  .map((id) => labelsById.get(id))
                  .filter((label): label is Label => label !== undefined)}
                goal={activeCard.goalId ? goalsById.get(activeCard.goalId) : undefined}
                dragging
              />
            </div>
          ) : activeList ? (
            activeList.collapsed ? (
              <div className="flex w-11 flex-col items-center gap-2 rounded-xl border border-accent bg-surface-2 py-2 shadow-lg">
                <span className="text-xs text-muted">↔</span>
                <span className="text-sm font-semibold [writing-mode:vertical-rl]">
                  {activeList.name}
                </span>
              </div>
            ) : (
              <div className="w-72 rounded-xl border border-accent bg-surface-2 px-2.5 py-2 text-sm font-semibold shadow-lg">
                {activeList.name}
              </div>
            )
          ) : null}
        </DragOverlay>

        {/* DANS le DndContext : c'est ce qui permet de lâcher une carte du
            tableau sur une section. La barre est en position fixe, sa place
            dans l'arbre n'a aucune conséquence visuelle. */}
        <BoardDock boardId={board.id} lists={allLists} onOpenCard={onOpenCard} />
      </DndContext>
    </div>
  )
}

/** Choix du fond d'écran du tableau — une image stockée en local, comme le reste. */
/**
 * Choix du fond d'écran du tableau. Vit dans les Réglages : un fond se change
 * deux fois par an, il n'a pas sa place en permanence dans l'en-tête.
 */
export function WallpaperPicker({ boardId }: { boardId: ID }) {
  const store = useStore()
  const input = useRef<HTMLInputElement>(null)
  const url = store.wallpapers[boardId] ?? null

  // Réglages peut être le premier écran ouvert : le fond n'a alors jamais été
  // lu. Le store déduplique les chargements, l'appel est donc sans risque.
  useEffect(() => {
    if (store.wallpapers[boardId] === undefined) void store.loadWallpaper(boardId)
  }, [store, boardId])

  return (
    <div className="flex flex-col gap-3">
      {url ? (
        <img
          src={url}
          alt="Fond actuel du tableau"
          className="max-h-44 w-full rounded-lg border border-line object-cover"
        />
      ) : (
        <p className="rounded-lg border border-dashed border-line p-5 text-center text-xs text-muted">
          Aucun fond pour l'instant.
        </p>
      )}
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) void store.setWallpaper(boardId, file)
          event.target.value = ''
        }}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" size="sm" onClick={() => input.current?.click()}>
          Choisir une image…
        </Button>
        {url ? (
          <ConfirmButton
            onConfirm={() => void store.clearWallpaper(boardId)}
            confirmLabel="Retirer ?"
          >
            Retirer le fond
          </ConfirmButton>
        ) : null}
      </div>
      <p className="text-xs text-muted">
        Les grandes images sont réduites à 2 560 px de côté avant d'être envoyées. Le fond reste
        visible sur le tableau, les objectifs, les rappels et le calendrier.
      </p>
    </div>
  )
}
