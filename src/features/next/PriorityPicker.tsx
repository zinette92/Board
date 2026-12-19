import { useEffect, useRef, useState } from 'react'

import { cx } from '../../components/ui'
import { CARD_PRIORITIES, PRIORITY_LABELS } from '../../lib/priority'
import type { CardPriority } from '../../lib/types'

/**
 * La pastille de priorité d'une tâche, qui ouvre les trois niveaux au clic.
 *
 * Pas de couleur par niveau : les couleurs disent déjà le domaine, et deux
 * codes de couleur sur la même ligne ne se lisent plus. La priorité se marque
 * donc par le **poids** — encre pleine pour « haute », contour pour
 * « normale », gris pour « basse ».
 */
export function PriorityPicker({
  value,
  onChange,
  size = 'sm',
}: {
  value: CardPriority
  onChange: (next: CardPriority) => void
  size?: 'sm' | 'md'
}) {
  const [open, setOpen] = useState(false)
  const host = useRef<HTMLDivElement>(null)

  // Un clic ailleurs referme : sans cela, le menu resterait sur l'écran après
  // qu'on a cliqué une autre tâche.
  useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent) => {
      if (!host.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  return (
    <div ref={host} className="relative shrink-0">
      <button
        type="button"
        title="Changer la priorité"
        onClick={(event) => {
          event.stopPropagation()
          setOpen((v) => !v)
        }}
        className={cx(
          'rounded-full font-semibold whitespace-nowrap transition-colors',
          size === 'md' ? 'px-3 py-1 text-xs' : 'px-2.5 py-0.5 text-[11px]',
          toneOf(value),
        )}
      >
        {PRIORITY_LABELS[value]}
      </button>

      {open ? (
        <div className="absolute top-full right-0 z-30 mt-1 w-32 overflow-hidden rounded-xl border border-line bg-surface shadow-lg">
          {CARD_PRIORITIES.map((level) => (
            <button
              key={level}
              type="button"
              onClick={(event) => {
                event.stopPropagation()
                setOpen(false)
                if (level !== value) onChange(level)
              }}
              className={cx(
                'flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] transition-colors hover:bg-surface-2',
                level === value ? 'font-semibold text-ink' : 'text-muted',
              )}
            >
              <span className={cx('size-2 rounded-full', dotOf(level))} />
              {PRIORITY_LABELS[level]}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

/** Les trois niveaux côte à côte, pour la fiche d'une carte. */
export function PrioritySegments({
  value,
  onChange,
}: {
  value: CardPriority
  onChange: (next: CardPriority) => void
}) {
  return (
    <div className="inline-flex gap-1 rounded-xl border border-line bg-surface-2 p-1">
      {CARD_PRIORITIES.map((level) => (
        <button
          key={level}
          type="button"
          onClick={() => onChange(level)}
          className={cx(
            'rounded-lg px-3.5 py-1.5 text-[13px] transition-colors',
            level === value
              ? 'bg-surface font-semibold text-ink shadow-sm'
              : 'text-muted hover:text-ink',
          )}
        >
          {PRIORITY_LABELS[level]}
        </button>
      ))}
    </div>
  )
}

function toneOf(value: CardPriority): string {
  // Seule la priorité haute se signale. Normale et basse portent la même
  // pastille : c'est le mot qui les distingue, pas un dégradé de gris.
  if (value === 'high') return 'bg-ink text-bg'
  return 'border border-line text-muted'
}

function dotOf(value: CardPriority): string {
  if (value === 'high') return 'bg-ink'
  if (value === 'normal') return 'bg-muted'
  return 'bg-line'
}
