import { cx } from '../../components/ui'
import { chipStyle } from '../../lib/palette'
import { useStore } from '../../lib/state'
import type { Card, CardPriority, Label } from '../../lib/types'

import { PriorityPicker } from './PriorityPicker'

/**
 * Une tâche, sur une ligne.
 *
 * Elle ne porte que ce qui aide à décider : le titre, le domaine, la priorité,
 * et la date **seulement quand elle apprend quelque chose** — c'est-à-dire
 * quand la tâche est en retard. Le reste (description, checklist, pièces
 * jointes) s'ouvre dans la fiche.
 */
export function TaskRow({
  card,
  labels,
  day,
  lit = false,
  onOpen,
}: {
  card: Card
  labels: Label[]
  day: string
  /** Sa fiche est ouverte : elle passe au-dessus du voile, seule éclairée. */
  lit?: boolean
  onOpen: (id: string) => void
}) {
  const store = useStore()
  const label = labels.find((item) => item.id === card.labelIds[0])
  const late = card.dueOn !== null && card.dueOn < day
  const high = card.priority === 'high'

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onOpen(card.id)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onOpen(card.id)
        }
      }}
      className={cx(
        'flex cursor-pointer items-center gap-3.5 rounded-2xl border px-4 py-3 transition-colors',
        high ? 'border-line bg-surface shadow-sm' : 'border-line bg-surface',
        card.priority === 'low' && 'bg-transparent',
        'hover:border-accent/40',
        // Hors du voile : il lui faut un fond à elle, même en priorité basse.
        lit && 'relative z-50 border-accent/40 bg-surface shadow-lg',
      )}
    >
      <button
        type="button"
        aria-label="Terminer la tâche"
        title="Terminer la tâche"
        onClick={(event) => {
          event.stopPropagation()
          void store.setCardDone(card.id, true)
        }}
        className="size-[22px] shrink-0 rounded-full border-[1.5px] border-line transition-colors hover:border-accent hover:bg-accent/10"
      />

      <p
        className={cx(
          'min-w-0 flex-1 truncate text-[15px] leading-snug',
          card.priority === 'low' ? 'font-normal text-ink' : 'font-medium text-ink',
        )}
      >
        {card.title}
      </p>

      {label ? (
        <span
          className="shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-medium"
          style={chipStyle(label.color)}
        >
          {label.name}
        </span>
      ) : null}

      <PriorityPicker
        value={card.priority}
        onChange={(next: CardPriority) => void store.updateCard(card.id, { priority: next })}
      />

      {late ? (
        <span className="shrink-0 text-xs font-semibold text-danger">en retard</span>
      ) : null}
    </div>
  )
}
