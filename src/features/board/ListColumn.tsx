import { useEffect, useState } from 'react'
import { useDroppable } from '@dnd-kit/core'
import {
  SortableContext,
  horizontalListSortingStrategy,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'

import {
  Button,
  ConfirmButton,
  IconButton,
  InlineEdit,
  TextArea,
  cx,
} from '../../components/ui'
import { nowIso } from '../../lib/id'
import { LIST_TODAY } from '../../lib/lists'
import { LABEL_COLOR_NAMES, dotStyle, listTintStyle } from '../../lib/palette'
import { isSeparator } from '../../lib/separator'
import { useStore } from '../../lib/state'
import { CardDetail } from './CardDetail'
import { LabelGrid } from './LabelGrid'
import { SeparatorTile } from './CardTile'
import { LABEL_COLORS } from '../../lib/types'
import type { Card, Goal, ID, Label, List } from '../../lib/types'
import { CardTile } from './CardTile'

export function ListColumn({
  list,
  cards,
  labelsById,
  goalsById,
  onOpenCard,
  hasWallpaper,
  peeking = false,
  focus = false,
}: {
  list: List
  cards: Card[]
  labelsById: Map<ID, Label>
  goalsById: Map<ID, Goal>
  onOpenCard: (cardId: ID) => void
  hasWallpaper: boolean
  /**
   * Le travail en cours : seule colonne au milieu de l'écran
   * ([[features/board/BoardView.tsx]]). Elle est plus large — c'est là que se
   * passe la journée — et ne se replie pas, un milieu vide n'aurait aucun sens.
   */
  focus?: boolean
  /**
   * Liste réduite, dépliée le temps qu'une carte la survole. Purement
   * visuel : `list.collapsed` reste vrai en base, la colonne se referme
   * donc d'elle-même au dépôt.
   */
  peeking?: boolean
}) {
  const store = useStore()
  const [composing, setComposing] = useState(false)
  const [draft, setDraft] = useState('')
  const [menuOpen, setMenuOpen] = useState(false)
  /**
   * Titre validé, étiquette pas encore choisie : la grille prend la place du
   * champ. La carte ne naît qu'une fois l'étiquette désignée — c'est ce qui
   * garantit la règle « une carte, une étiquette ».
   *
   * DÉCLARÉ ICI, avec les autres états. Plus bas, il tombait APRÈS le retour
   * anticipé des listes réduites : le nombre de hooks changeait d'un rendu à
   * l'autre, et React arrêtait l'application (erreur #310) dès qu'une liste
   * se repliait ou qu'un glissement en dépliait une.
   */
  const [picking, setPicking] = useState<string | null>(null)
  /**
   * Carte ouverte sur le bureau du milieu (`focus`). Null = la première.
   * Déclaré ici pour la même raison que `picking` : le nombre de hooks ne doit
   * pas dépendre de ce qu'on affiche.
   */
  const [openTab, setOpenTab] = useState<ID | null>(null)

  const sortable = useSortable({
    id: `list:${list.id}`,
    data: { type: 'list', listId: list.id },
  })

  // Zone de dépôt distincte du sortable de la colonne : elle accepte les cartes,
  // y compris quand la liste est vide et n'a donc aucune carte comme cible.
  const { setNodeRef: setDropRef, isOver } = useDroppable({
    id: list.id,
    data: { type: 'container', listId: list.id },
  })

  const tint = listTintStyle(list.color, hasWallpaper)
  const sortStyle = {
    transform: CSS.Translate.toString(sortable.transform),
    transition: sortable.transition,
  }

  /* ------------------------------------------------------------ Liste réduite */
  // Barre verticale à la Trello : un clic n'importe où la rouvre. Elle reste
  // triable (glisser) et accepte le dépôt de cartes. Survolée par une carte en
  // cours de glissement, elle s'ouvre le temps du geste (`peeking`) et se
  // comporte alors exactement comme une colonne ordinaire.
  // `!focus` : la colonne du milieu ne se réduit jamais, même si un vieil état
  // `collapsed` traîne en base — l'écran n'aurait plus de centre.
  if (list.collapsed && !peeking && !focus) {
    return (
      <section
        ref={(node) => {
          sortable.setNodeRef(node)
          setDropRef(node)
        }}
        data-list-id={list.id}
        style={{
          ...sortStyle,
          ...tint,
          ...(isOver ? { borderColor: 'var(--accent)' } : {}),
        }}
        className={cx(
          'flex max-h-full w-11 shrink-0 cursor-pointer flex-col items-center gap-2 rounded-xl border py-2',
          !list.color && !hasWallpaper && 'bg-surface-2',
          isOver ? 'border-accent' : 'border-line',
          sortable.isDragging && 'opacity-50',
        )}
        {...sortable.attributes}
        {...sortable.listeners}
        onClick={() => void store.updateList(list.id, { collapsed: false })}
        title={`Développer « ${list.name} »`}
      >
        <span aria-hidden className="text-xs text-muted">
          ↔
        </span>
        {/* Pas de `flex-1` ici : dans une colonne à hauteur de contenu, une
            base flex de 0 écraserait le nom à hauteur nulle. Taille naturelle,
            plafonnée avec points de suspension. */}
        <span className="font-display max-h-64 overflow-hidden text-sm font-bold text-ellipsis whitespace-nowrap [writing-mode:vertical-rl]">
          {list.name}
        </span>
        <span className="text-xs font-medium text-muted tabular-nums [writing-mode:vertical-rl]">
          {cards.length}
        </span>
      </section>
    )
  }

  const create = async (title: string, labelId?: ID) => {
    const created = await store.createCard(list.boardId, list.id, title, labelId)
    setDraft('')
    setPicking(null)
    setComposing(false)
    if (!created) return
    // Titre validé → la carte s'ouvre aussitôt pour être complétée : sur le
    // bureau, c'est son onglet qui prend la main, comme un nouvel onglet de
    // navigateur ; ailleurs, la fiche.
    if (focus) setOpenTab(created.id)
    else onOpenCard(created.id)
  }

  const closeComposer = () => {
    setDraft('')
    setPicking(null)
    setComposing(false)
  }

  const submitDraft = async () => {
    const title = draft.trim()
    if (!title) {
      setComposing(false)
      return
    }
    // Un séparateur n'est pas une tâche : ni étiquette, ni fiche qui s'ouvre.
    if (isSeparator(title)) {
      await store.createCard(list.boardId, list.id, title)
      setDraft('')
      setComposing(false)
      return
    }
    // Aucune étiquette à proposer : on ne bloque pas la création pour autant.
    if (store.labels.length > 0) {
      setPicking(title)
      return
    }
    await create(title)
  }

  /**
   * Le champ de création. En pied de colonne d'ordinaire ; sur le bureau, sous
   * les onglets, ouvert par leur « + » (demande user : on ajoute une tâche là
   * où sont les tâches, comme un onglet de navigateur).
   */
  const composer =
    picking !== null ? (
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
            if (event.key === 'Escape') closeComposer()
          }}
        />
        <div className="flex items-center gap-1.5">
          <Button variant="primary" size="sm" onClick={() => void submitDraft()}>
            Ajouter
          </Button>
          <Button variant="ghost" size="sm" onClick={closeComposer}>
            Annuler
          </Button>
        </div>
      </div>
    ) : null

  /* Les onglets du bureau : les vraies tâches, sans les traits de séparation
     — un séparateur n'a rien à ouvrir. La carte montrée est celle qu'on a
     choisie, sinon la première : l'onglet choisi peut avoir quitté la liste. */
  const tasks = cards.filter((card) => !isSeparator(card.title))
  const shown = tasks.find((card) => card.id === openTab) ?? tasks[0]

  return (
    <section
      ref={sortable.setNodeRef}
      // Cible du raccourci de survol (R réduit / rouvre la liste).
      data-list-id={list.id}
      style={{
        ...sortStyle,
        ...tint,
        ...(isOver ? { borderColor: 'var(--accent)' } : {}),
      }}
      className={cx(
        'relative flex max-h-full shrink-0 flex-col rounded-xl border',
        // Le bureau porte une fiche entière, carte et plan de travail côte à
        // côte : il lui faut la place des deux, et non celle d'une colonne de
        // vignettes. 80rem = la largeur de la fiche déployée (48rem) + le plan
        // à côté, pour que la carte garde EXACTEMENT l'allure qu'elle a dans
        // la modale (demande user). `max-w-full` le ramène dans l'écran quand
        // il manque.
        focus ? 'w-[80rem] max-w-full' : 'w-72',
        !list.color && !hasWallpaper && 'bg-surface-2',
        isOver ? 'border-accent' : 'border-line',
        sortable.isDragging && 'opacity-50',
      )}
    >
      <header
        ref={sortable.setActivatorNodeRef}
        {...sortable.attributes}
        {...sortable.listeners}
        className="flex cursor-grab items-center gap-1 px-2.5 py-2 active:cursor-grabbing"
      >
        <InlineEdit
          value={list.name}
          onSubmit={(name) => store.updateList(list.id, { name })}
          className="font-display min-w-0 flex-1 truncate text-sm font-bold"
          placeholder="Nom de la liste"
        />
        <span className="text-xs text-muted tabular-nums">
          {cards.filter((card) => !isSeparator(card.title)).length}
        </span>
        {focus ? null : (
          <IconButton
            label="Réduire la liste"
            className="text-[10px]"
            onClick={() => void store.updateList(list.id, { collapsed: true })}
          >
            ⇥⇤
          </IconButton>
        )}
        <IconButton label="Actions de la liste" onClick={() => setMenuOpen((open) => !open)}>
          ⋯
        </IconButton>
      </header>

      {menuOpen ? <ListMenu list={list} onClose={() => setMenuOpen(false)} /> : null}

      {/* Le travail en cours ne se lit pas en vignettes : la carte s'ouvre
          ici même, et les onglets passent de l'une à l'autre. Ailleurs, la
          pile de cartes habituelle. */}
      {focus ? (
        <div ref={setDropRef} className="flex min-h-6 flex-1 flex-col overflow-hidden">
          <div className="flex flex-wrap items-center gap-1 border-b border-line px-2 py-1.5">
            <SortableContext items={tasks.map((card) => card.id)} strategy={horizontalListSortingStrategy}>
              {tasks.map((card) => (
                <DeskTab
                  key={card.id}
                  card={card}
                  active={shown?.id === card.id}
                  color={card.labelIds
                    .map((id) => labelsById.get(id))
                    .find((label) => label !== undefined)?.color}
                  onPick={() => setOpenTab(card.id)}
                  // Retirée du bureau : en tête de TODAY, là où l'on repuise
                  // la journée — pas au fond d'une liste où on l'oublierait.
                  onSendBack={() => void store.sendCardTo(card.id, LIST_TODAY, 'start')}
                />
              ))}
            </SortableContext>
            <IconButton
              label="Nouvelle tâche"
              className={cx('text-base', composer && 'bg-accent/15 text-accent')}
              onClick={() => {
                if (composer) closeComposer()
                else setComposing(true)
              }}
            >
              +
            </IconButton>
            {shown ? (
              <IconButton
                label="Ouvrir la fiche en grand"
                className="ml-auto"
                onClick={() => onOpenCard(shown.id)}
              >
                ⤢
              </IconButton>
            ) : null}
          </div>
          {composer ? (
            <div className="border-b border-line px-3 py-2">
              <div className="max-w-md">{composer}</div>
            </div>
          ) : null}
          {shown ? (
            <div className="min-h-0 flex-1 overflow-y-auto">
              {/* `key` : changer d'onglet reconstruit la fiche, sinon les
                  champs garderaient la saisie de la carte précédente. */}
              <CardDetail
                inline
                key={shown.id}
                cardId={shown.id}
                onClose={() => setOpenTab(null)}
              />
            </div>
          ) : (
            <p className="px-3 py-10 text-center text-xs text-muted">
              Rien en cours.
              <br />
              Dépose ici la tâche du moment.
            </p>
          )}
        </div>
      ) : (
      <div ref={setDropRef} className="min-h-6 flex-1 overflow-y-auto px-2 pb-1">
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
            ))}
          </div>
        </SortableContext>
        {cards.length === 0 ? (
          <p className="py-3 text-center text-xs text-muted">Dépose une carte ici</p>
        ) : null}
      </div>
      )}

      {/* Sur le bureau, on ajoute par le « + » des onglets : pas de pied. */}
      {focus ? null : (
        <div className="p-2 pt-1">
          {composer ?? (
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
      )}
    </section>
  )
}

/**
 * Un onglet du bureau du milieu : une carte en cours, réduite à son titre.
 *
 * C'est une carte déplaçable comme les autres (`type: 'card'`) et non un
 * simple bouton : sans cela, une tâche entrée dans ONGOING n'aurait plus
 * aucun moyen d'en sortir vers la réserve ou l'attente.
 */
function DeskTab({
  card,
  active,
  color,
  onPick,
  onSendBack,
}: {
  card: Card
  active: boolean
  /** Couleur de la première étiquette, pour la pastille. */
  color?: string
  onPick: () => void
  /** La croix du survol : la carte quitte le bureau et repart dans TODAY. */
  onSendBack: () => void
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: card.id,
    data: { type: 'card', listId: card.listId },
  })

  // Un `div` et non un `button` : la croix en est un, et un bouton ne se
  // pose pas dans un autre. `attributes` lui donne déjà rôle et tabulation.
  return (
    <div
      ref={setNodeRef}
      data-card-id={card.id}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      onClick={onPick}
      title={card.title}
      className={cx(
        'group flex max-w-52 min-w-0 cursor-grab items-center gap-1.5 rounded-lg border py-1 pr-1 pl-2 text-xs font-semibold transition-colors active:cursor-grabbing',
        active
          ? 'border-accent/50 bg-accent/15 text-accent'
          : 'border-transparent text-muted hover:bg-surface hover:text-ink',
        card.doneAt && 'line-through opacity-60',
        isDragging && 'opacity-40',
      )}
      {...attributes}
      {...listeners}
      // Les `listeners` portent peut-être leur propre `onKeyDown` : on le
      // chaîne au lieu de l'écraser, comme sur les vignettes.
      onKeyDown={(event) => {
        listeners?.onKeyDown?.(event)
        if (event.key === 'Enter') {
          event.preventDefault()
          onPick()
        }
      }}
    >
      <span
        aria-hidden
        className={cx('size-2 shrink-0 rounded-full', !color && 'border border-line')}
        style={color ? dotStyle(color) : undefined}
      />
      <span className="min-w-0 truncate">{card.title}</span>
      {/*
       * Invisible hors survol, mais toujours là : un bouton qui naîtrait au
       * survol élargirait l'onglet, et la barre se replierait sous le
       * pointeur — exactement le genre de va-et-vient de géométrie qui
       * faisait boucler le glisser-déposer de la réserve.
       */}
      <button
        type="button"
        title="Renvoyer dans TODAY"
        aria-label={`Renvoyer « ${card.title} » dans TODAY`}
        onPointerDown={(event) => event.stopPropagation()}
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation()
          onSendBack()
        }}
        className="grid size-4 shrink-0 place-items-center rounded text-[10px] leading-none text-muted no-underline opacity-0 transition-opacity group-hover:opacity-100 hover:bg-danger/15 hover:text-danger focus-visible:opacity-100"
      >
        ✕
      </button>
    </div>
  )
}

/**
 * Menu ⋯ de la liste, en popover ancré comme sur Trello. Deux options, pas
 * une de plus : la couleur et l'archivage.
 */
function ListMenu({ list, onClose }: { list: List; onClose: () => void }) {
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
      <div className="fixed inset-0 z-40" onMouseDown={onClose} />
      <div className="absolute top-11 right-1 z-50 w-64 rounded-xl border border-line bg-surface p-3 shadow-xl">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="min-w-0 truncate text-xs font-semibold text-muted">
            Liste « {list.name} »
          </span>
          <IconButton label="Fermer" onClick={onClose}>
            ✕
          </IconButton>
        </div>

        <span className="mb-1.5 block text-xs font-semibold tracking-wide text-muted uppercase">
          Couleur
        </span>
        <div className="grid grid-cols-4 gap-1.5">
          {LABEL_COLORS.map((color) => (
            <button
              key={color}
              type="button"
              title={LABEL_COLOR_NAMES[color]}
              onClick={() => store.updateList(list.id, { color })}
              className="grid h-7 place-items-center rounded-md text-xs font-bold text-white/90 transition-transform hover:scale-105"
              style={dotStyle(color)}
            >
              {list.color === color ? '✓' : ''}
            </button>
          ))}
        </div>
        <Button
          size="sm"
          className="mt-1.5 w-full"
          disabled={list.color === null}
          onClick={() => store.updateList(list.id, { color: null })}
        >
          ✕ Supprimer la couleur
        </Button>

        <div className="my-2.5 border-t border-line" />

        {/* Liste de modèles : ses cartes deviennent des gabarits, duplicables
            et programmables. La liste elle-même reste une liste ordinaire. */}
        <label className="flex cursor-pointer items-start gap-2 px-1 py-1">
          <input
            type="checkbox"
            className="mt-0.5 size-3.5 accent-[var(--accent)]"
            checked={list.isTemplate}
            onChange={(event) => store.updateList(list.id, { isTemplate: event.target.checked })}
          />
          <span className="text-xs text-muted">
            <span className="font-medium text-ink">Liste de modèles</span> — ses cartes se
            dupliquent et peuvent partir dans une autre liste à une date choisie.
          </span>
        </label>

        <div className="my-2.5 border-t border-line" />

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
      </div>
    </>
  )
}
