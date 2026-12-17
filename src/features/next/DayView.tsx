import { useMemo, useState } from 'react'

import { cx } from '../../components/ui'
import { parseDay, toDay } from '../../lib/dates'
import { dockListOf } from '../../lib/dock'
import {
  LIST_TODAY,
  isOngoingList,
  isThisWeekList,
  isTodayList,
  isTomorrowList,
  isWaitingList,
} from '../../lib/lists'
import { PRIORITY_SECTIONS, atPriority } from '../../lib/priority'
import { isSeparator } from '../../lib/separator'
import { useStore } from '../../lib/state'
import type { Board, Card, ID, List } from '../../lib/types'

import { TaskRow } from './TaskRow'

/**
 * Les listes accessibles à droite, dans l'ordre où elles se présentent. La
 * journée vit en tête, toujours visible : c'est le retour au point de départ.
 */
const RAIL = [
  { key: 'tomorrow', title: 'Demain', list: 'TOMORROW' },
  { key: 'week', title: 'Cette semaine', list: 'THIS WEEK' },
  { key: 'waiting', title: 'En attente', list: 'WAITING' },
  { key: 'backlog', title: 'Backlog', list: 'BACKLOG' },
  { key: 'inbox', title: 'Inbox', list: 'INBOX' },
  { key: 'pin', title: 'Pin', list: 'PIN' },
  { key: 'models', title: 'Modèles', list: 'MODELS' },
] as const

type RailKey = (typeof RAIL)[number]['key']

const dayFormatter = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
})

/**
 * La vue du jour — le cœur de l'interface.
 *
 * Ce qui est prévu aujourd'hui, groupé par priorité et rien d'autre : le
 * backlog, l'inbox et l'attente restent fermés à droite, à portée de clic.
 * Ouvrir l'une de ces réserves remplace la journée au centre, sans changer la
 * façon de lire — la priorité d'abord, là aussi.
 */
export function DayView({
  board,
  day,
  openCardId = null,
  railHidden = false,
  onOpenCard,
  onOpenDone,
}: {
  board: Board
  day: string
  /** La carte ouverte dans le tiroir : sa ligne reste éclairée. */
  openCardId?: ID | null
  /** Une fiche est ouverte à droite : elle prend la place des listes. */
  railHidden?: boolean
  onOpenCard: (id: ID) => void
  onOpenDone: () => void
}) {
  const store = useStore()
  /** Réserve ouverte au centre, ou null : la journée. */
  const [open, setOpen] = useState<RailKey | null>(null)
  const [low, setLow] = useState(true)
  const [draft, setDraft] = useState<string | null>(null)

  const lists = useMemo(
    () => store.lists.filter((list) => list.boardId === board.id && list.archivedAt === null),
    [store.lists, board.id],
  )

  /** Les cartes vivantes du tableau : ni archivées, ni terminées, ni séparateurs. */
  const live = useMemo(
    () =>
      store.cards.filter(
        (card) =>
          card.boardId === board.id &&
          card.archivedAt === null &&
          card.doneAt === null &&
          !isSeparator(card.title),
      ),
    [store.cards, board.id],
  )

  const listOf = useMemo(() => {
    const byId = new Map(lists.map((list) => [list.id, list]))
    return (card: Card): List | undefined => byId.get(card.listId)
  }, [lists])

  /** La journée : ce qu'on fait maintenant et ce qui est prévu pour aujourd'hui. */
  const todayCards = useMemo(
    () =>
      live.filter((card) => {
        const list = listOf(card)
        return list !== undefined && (isTodayList(list) || isOngoingList(list))
      }),
    [live, listOf],
  )

  const railCards = useMemo(() => {
    const pick = (key: RailKey): Card[] => {
      if (key === 'tomorrow')
        return live.filter((card) => {
          const list = listOf(card)
          return list !== undefined && isTomorrowList(list)
        })
      if (key === 'week')
        return live.filter((card) => {
          const list = listOf(card)
          return list !== undefined && isThisWeekList(list)
        })
      if (key === 'waiting')
        return live.filter((card) => {
          const list = listOf(card)
          // L'attente est portée par la colonne OU par la carte elle-même.
          return card.waiting || (list !== undefined && isWaitingList(list))
        })
      // backlog, inbox, pin, models : les quatre réserves de la barre du bas.
      const dock = dockListOf(lists, key)
      return dock ? live.filter((card) => card.listId === dock.id) : []
    }
    return new Map(RAIL.map((entry) => [entry.key, pick(entry.key)]))
  }, [live, listOf, lists])

  /** Terminées aujourd'hui — le troisième chiffre de l'en-tête, et le journal. */
  const doneToday = useMemo(
    () =>
      store.cards.filter(
        (card) =>
          card.boardId === board.id &&
          card.doneAt !== null &&
          toDay(new Date(card.doneAt)) === day,
      ).length,
    [store.cards, board.id, day],
  )

  const section = open === null ? null : RAIL.find((entry) => entry.key === open)
  const cards = open === null ? todayCards : (railCards.get(open) ?? [])
  const high = atPriority(cards, 'high')
  const normal = atPriority(cards, 'normal')
  const rest = atPriority(cards, 'low')

  /** Où atterrit une tâche créée ici : la réserve ouverte, ou TODAY. */
  const landing = section?.list ?? LIST_TODAY

  async function create(title: string) {
    const name = title.trim()
    if (!name) return
    const list =
      lists.find((item) => item.name.trim().toLowerCase() === landing.toLowerCase()) ??
      (await store.createList(board.id, landing))
    if (!list) return
    await store.createCard(board.id, list.id, name)
  }

  return (
    <div className="flex min-h-0 flex-1">
      <main className="min-w-0 flex-1 overflow-y-auto px-9 py-7">
        <header className="mb-7">
          <div className="flex items-center gap-4">
            {section ? (
              <button
                type="button"
                aria-label="Revenir à la journée"
                onClick={() => setOpen(null)}
                className="grid size-9 shrink-0 place-items-center rounded-xl border border-line bg-surface text-muted transition-colors hover:text-ink"
              >
                ←
              </button>
            ) : null}
            <h1 className="font-display text-[26px] leading-tight font-semibold tracking-tight">
              {section ? section.title : capitalize(dayFormatter.format(parseDay(day)))}
            </h1>
            <button
              type="button"
              onClick={() => setDraft('')}
              className="ml-auto inline-flex h-10 shrink-0 items-center gap-2 rounded-xl bg-accent px-4 text-sm font-semibold text-accent-ink transition-opacity hover:opacity-90"
            >
              + Nouvelle tâche
            </button>
          </div>

          <p className={cx('mt-2 text-[13px] text-muted', section && 'pl-13')}>
            {section ? (
              `${count(cards.length, 'tâche')} dans cette réserve`
            ) : (
              <>
                {count(cards.length, 'tâche')} aujourd'hui · {high.length} prioritaire
                {high.length > 1 ? 's' : ''} ·{' '}
                <button
                  type="button"
                  onClick={onOpenDone}
                  className="underline-offset-2 hover:text-ink hover:underline"
                >
                  {doneToday} terminée{doneToday > 1 ? 's' : ''}
                </button>
              </>
            )}
          </p>
        </header>

        {draft !== null ? (
          <form
            className="mb-5"
            onSubmit={(event) => {
              event.preventDefault()
              void create(draft)
              setDraft('')
            }}
          >
            <input
              autoFocus
              value={draft}
              placeholder={`Titre de la tâche — elle part dans ${landing}`}
              onChange={(event) => setDraft(event.target.value)}
              onBlur={() => {
                if (draft.trim() === '') setDraft(null)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Escape') setDraft(null)
              }}
              className="w-full rounded-2xl border border-accent bg-surface px-4 py-3 text-[15px] ring-2 ring-accent/25 outline-none"
            />
          </form>
        ) : null}

        <Group
          title={PRIORITY_SECTIONS.high}
          cards={high}
          day={day}
          lit={openCardId}
          onOpen={onOpenCard}
        />
        <Group
          title={PRIORITY_SECTIONS.normal}
          cards={normal}
          day={day}
          lit={openCardId}
          onOpen={onOpenCard}
        />

        {rest.length > 0 ? (
          low ? (
            <Group
              title={PRIORITY_SECTIONS.low}
              cards={rest}
              day={day}
              lit={openCardId}
              onOpen={onOpenCard}
              onFold={() => setLow(false)}
            />
          ) : (
            <button
              type="button"
              onClick={() => setLow(true)}
              className="flex w-full items-center gap-2.5 rounded-2xl border border-line px-4 py-3 text-left transition-colors hover:border-accent/40"
            >
              <span className="text-xs text-muted">›</span>
              <span className="text-xs font-semibold tracking-[0.08em] text-muted uppercase">
                {PRIORITY_SECTIONS.low}
              </span>
              <span className="text-xs font-semibold">{rest.length}</span>
              <span className="ml-auto text-xs text-muted">repliée</span>
            </button>
          )
        ) : null}

        {cards.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-line px-4 py-8 text-center text-sm text-muted">
            {section ? 'Cette réserve est vide.' : 'Rien de prévu aujourd’hui.'}
          </p>
        ) : null}
      </main>

      {/* Les listes : fermées, comptées, à un clic. */}
      {railHidden ? null : (
      <aside className="w-[280px] shrink-0 overflow-y-auto py-7 pr-6">
        <h2 className="mb-3 pl-3 text-xs font-semibold tracking-[0.08em] text-muted uppercase">
          Listes
        </h2>
        <div className="rounded-2xl border border-line bg-surface p-1.5">
          <button
            type="button"
            onClick={() => setOpen(null)}
            className={cx(
              'flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm transition-colors',
              open === null ? 'bg-accent/10 font-semibold text-accent' : 'hover:bg-surface-2',
            )}
          >
            Aujourd'hui
            <b
              className={cx(
                'ml-auto text-[13px] font-semibold tabular-nums',
                open === null ? 'text-accent' : 'text-muted',
              )}
            >
              {todayCards.length}
            </b>
          </button>
          {RAIL.map((entry) => {
            const items = railCards.get(entry.key) ?? []
            const active = open === entry.key
            return (
              <button
                key={entry.key}
                type="button"
                onClick={() => setOpen(active ? null : entry.key)}
                className={cx(
                  'flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm transition-colors',
                  active ? 'bg-accent/10 font-semibold text-accent' : 'hover:bg-surface-2',
                )}
              >
                {entry.title}
                <b
                  className={cx(
                    'ml-auto text-[13px] font-semibold tabular-nums',
                    active ? 'text-accent' : 'text-muted',
                  )}
                >
                  {items.length}
                </b>
              </button>
            )
          })}
        </div>
        <p className="mt-3.5 px-3 text-xs leading-relaxed text-muted">
          Ces listes restent fermées : elles s'ouvrent au clic, au centre, et ne chargent jamais
          la vue du jour.
        </p>
      </aside>
      )}
    </div>
  )
}

function Group({
  title,
  cards,
  day,
  lit,
  onOpen,
  onFold,
}: {
  title: string
  cards: Card[]
  day: string
  /** La carte dont la fiche est ouverte, s'il y en a une. */
  lit: ID | null
  onOpen: (id: ID) => void
  onFold?: () => void
}) {
  const store = useStore()
  if (cards.length === 0) return null
  return (
    <section className="mb-7">
      <h2 className="mb-3 flex items-center gap-2 text-xs font-semibold tracking-[0.08em] text-muted uppercase">
        {onFold ? (
          <button type="button" onClick={onFold} className="text-muted hover:text-ink">
            ⌄
          </button>
        ) : null}
        {title}
        <span className="font-semibold text-ink">{cards.length}</span>
      </h2>
      <div className="flex flex-col gap-2.5">
        {cards.map((card) => (
          <TaskRow
            key={card.id}
            card={card}
            labels={store.labels}
            day={day}
            lit={card.id === lit}
            onOpen={onOpen}
          />
        ))}
      </div>
    </section>
  )
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

function count(n: number, word: string): string {
  return `${n} ${word}${n > 1 ? 's' : ''}`
}
