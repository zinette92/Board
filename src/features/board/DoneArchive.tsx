import { useMemo, useState } from 'react'

import { IconButton, Modal, Pill, cx } from '../../components/ui'
import { parseDay } from '../../lib/dates'
import { chipStyle } from '../../lib/palette'
import { periodWindowAt } from '../../lib/periods'
import { isSeparator } from '../../lib/separator'
import { useStore } from '../../lib/state'
import type { Card, ID } from '../../lib/types'

const LONG_DAY = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'long',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
})

const HOUR = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' })

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** « Lundi 30 nov. 2026 ». */
const longDay = (day: string) => capitalize(LONG_DAY.format(parseDay(day)))

/** Le lundi de la semaine qui contient ce jour — la clé d'une semaine. */
const mondayOf = (day: string) => periodWindowAt('weekly', 0, day).from

/**
 * Le journal des tâches terminées, semaine par semaine.
 *
 * La colonne DONE ne vivait plus : 122 cartes empilées qu'on n'ouvre jamais,
 * et qui prenaient une place sur le tableau. Ce qu'on veut d'une tâche faite,
 * ce n'est pas la retrouver — c'est voir **ce qu'on a abattu cette
 * semaine-là**. D'où ce journal : les semaines à gauche, leur récolte à
 * droite, et plus rien sur le tableau.
 */
export function DoneArchive({
  onClose,
  onOpenCard,
}: {
  onClose: () => void
  onOpenCard: (id: ID) => void
}) {
  const store = useStore()

  /** Les cartes terminées, rangées par semaine, les plus récentes d'abord. */
  const weeks = useMemo(() => {
    const byWeek = new Map<string, Card[]>()
    for (const card of store.cards) {
      if (card.doneAt === null || isSeparator(card.title)) continue
      const key = mondayOf(card.doneAt.slice(0, 10))
      const bucket = byWeek.get(key)
      if (bucket) bucket.push(card)
      else byWeek.set(key, [card])
    }
    // La semaine en cours figure toujours, même vide : c'est celle qu'on
    // regarde, et une liste qui commence à la semaine dernière déroute.
    const current = mondayOf(new Date().toISOString().slice(0, 10))
    if (!byWeek.has(current)) byWeek.set(current, [])

    return [...byWeek.entries()]
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([from, cards]) => ({
        from,
        to: periodWindowAt('weekly', 0, from).to,
        cards: cards.sort((a, b) => (b.doneAt ?? '').localeCompare(a.doneAt ?? '')),
      }))
  }, [store.cards])

  const [picked, setPicked] = useState<string>(() => weeks[0]?.from ?? '')
  const week = weeks.find((item) => item.from === picked) ?? weeks[0]
  const total = weeks.reduce((count, item) => count + item.cards.length, 0)

  const labelsById = useMemo(
    () => new Map(store.labels.map((label) => [label.id, label] as const)),
    [store.labels],
  )

  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={
        <span className="flex items-baseline gap-2">
          <span className="font-display text-base font-bold">Terminées</span>
          <span className="text-xs text-muted tabular-nums">{total} au total</span>
        </span>
      }
    >
      <div className="flex min-h-[26rem] gap-3">
        {/* Les semaines, de la plus récente à la plus ancienne. */}
        <div className="max-h-[60vh] w-60 shrink-0 overflow-y-auto border-r border-line pr-2">
          <div className="flex flex-col gap-1">
            {weeks.map((item) => (
              <button
                key={item.from}
                type="button"
                onClick={() => setPicked(item.from)}
                className={cx(
                  'rounded-lg border px-2 py-1.5 text-left transition-colors',
                  item.from === week?.from
                    ? 'border-accent bg-accent/10'
                    : 'border-transparent hover:bg-surface-2',
                )}
              >
                <span className="block text-xs leading-snug font-medium">{longDay(item.from)}</span>
                <span className="block text-xs leading-snug text-muted">
                  → {longDay(item.to)}
                </span>
                <span className="mt-0.5 block text-[11px] text-muted tabular-nums">
                  {item.cards.length === 0
                    ? 'rien pour l’instant'
                    : `${item.cards.length} tâche${item.cards.length > 1 ? 's' : ''}`}
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* La récolte de la semaine choisie. */}
        <div className="max-h-[60vh] min-w-0 flex-1 overflow-y-auto">
          {week && week.cards.length > 0 ? (
            <ul className="flex flex-col gap-1.5">
              {week.cards.map((card) => {
                const labels = card.labelIds
                  .map((id) => labelsById.get(id))
                  .filter((label) => label !== undefined)
                return (
                  <li
                    key={card.id}
                    className="flex items-center gap-2 rounded-lg border border-line bg-surface px-2.5 py-2"
                  >
                    <span aria-hidden className="shrink-0 text-ok">
                      ✓
                    </span>
                    <button
                      type="button"
                      className="min-w-0 flex-1 truncate text-left text-sm hover:underline"
                      onClick={() => {
                        onClose()
                        onOpenCard(card.id)
                      }}
                    >
                      {card.title}
                    </button>
                    {labels.map((label) => (
                      <span
                        key={label.id}
                        className="shrink-0 rounded border px-1.5 py-px text-[10px] leading-tight font-medium"
                        style={chipStyle(label.color)}
                      >
                        {label.name}
                      </span>
                    ))}
                    {card.archivedAt !== null ? <Pill tone="warn">archivée</Pill> : null}
                    <span className="shrink-0 text-xs text-muted tabular-nums">
                      {card.doneAt ? HOUR.format(new Date(card.doneAt)) : ''}
                    </span>
                    <IconButton
                      label="Remettre à faire"
                      onClick={() => void store.setCardDone(card.id, false)}
                    >
                      ↩
                    </IconButton>
                  </li>
                )
              })}
            </ul>
          ) : (
            <p className="grid h-full place-items-center p-8 text-center text-sm text-muted">
              Rien de terminé cette semaine-là.
            </p>
          )}
        </div>
      </div>
    </Modal>
  )
}
