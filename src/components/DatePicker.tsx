import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'

import { addDays, parseDay, parseTimeInput, toDay, today } from '../lib/dates'
import { Button, IconButton, cx } from './ui'

/**
 * Échap ferme le popover — et lui seul. En capture avec arrêt immédiat, pour
 * passer AVANT l'écouteur de la modale hôte, qui fermerait toute la fiche.
 */
function useEscapeFirst(active: boolean, onEscape: () => void) {
  useEffect(() => {
    if (!active) return
    const handler = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopImmediatePropagation()
      onEscape()
    }
    document.addEventListener('keydown', handler, { capture: true })
    return () => document.removeEventListener('keydown', handler, { capture: true })
  }, [active, onEscape])
}

const WEEKDAYS = ['lu', 'ma', 'me', 'je', 've', 'sa', 'di']

const MONTH_ARROW =
  'grid size-8 shrink-0 place-items-center rounded-full text-base leading-none text-muted transition-colors hover:bg-surface-2 hover:text-ink'

/** Les dates que l'on pose sans réfléchir, en bas du calendrier. */
const QUICK_DAYS = [
  { label: "Aujourd'hui", plus: 0 },
  { label: 'Demain', plus: 1 },
  { label: '+7 j', plus: 7 },
]

const monthFormatter = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' })

/** Les heures que l'on pose le plus souvent — un geste au lieu d'une frappe. */
const QUICK_TIMES = ['09:00', '12:00', '14:00', '18:00']

/**
 * L'heure : des jetons pour les heures courantes, un champ pour le reste.
 *
 * « 10 » donne 10:00, « 1020 » donne 10:20, « 930 » donne 09:30 — les
 * séparateurs sont ignorés, l'heure est toujours sur 24 heures. Ni roues
 * maison (elles inversaient les chiffres), ni champ natif (qui impose l'AM/PM
 * quand la langue du navigateur le veut).
 */
function TimeFields({
  time,
  onChange,
}: {
  time: string | null
  onChange: (next: string | null) => void
}) {
  /** Ce que le user est en train de taper ; null = on affiche la valeur posée. */
  const [draft, setDraft] = useState<string | null>(null)

  const commit = () => {
    if (draft === null) return
    const parsed = parseTimeInput(draft)
    setDraft(null)
    // Saisie incomprise : on revient à la valeur d'avant plutôt que d'inventer.
    if (parsed !== null || draft.trim() === '') onChange(parsed)
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        <span className="text-[11px] font-semibold tracking-wide text-muted uppercase">Heure</span>
        <input
          aria-label="Heure"
          inputMode="numeric"
          placeholder="--:--"
          value={draft ?? time ?? ''}
          // Un clic sélectionne tout : on tape par-dessus sans effacer d'abord.
          onFocus={(event) => event.target.select()}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              commit()
              event.currentTarget.blur()
            }
            if (event.key === 'Escape') setDraft(null)
          }}
          className="ml-auto h-9 w-[4.75rem] rounded-xl border border-line bg-surface text-center text-base font-semibold text-ink tabular-nums shadow-sm transition-colors placeholder:font-normal placeholder:text-muted/40 focus:border-accent focus:ring-2 focus:ring-accent/25 focus:outline-none"
        />
        {time ? (
          <IconButton label="Sans heure" onClick={() => onChange(null)}>
            ✕
          </IconButton>
        ) : null}
      </div>
      <div className="flex gap-1">
        {QUICK_TIMES.map((quick) => (
          <button
            key={quick}
            type="button"
            onClick={() => onChange(quick)}
            className={cx(
              'flex-1 rounded-full py-1 text-[11px] font-semibold tabular-nums transition-colors',
              time === quick
                ? 'bg-accent text-accent-ink'
                : 'bg-surface-2 text-muted hover:text-ink',
            )}
          >
            {quick}
          </button>
        ))}
      </div>
    </div>
  )
}

/**
 * Sélecteur de date à la française (semaine au lundi, libellés fr), en popover
 * ancré sur un déclencheur fourni par l'appelant — avec champ heure en option.
 * La sélection s'applique immédiatement ; sans heure, choisir un jour referme.
 */
export function DatePicker({
  day,
  time = null,
  withTime = false,
  onSelect,
  onClear,
  defaultOpen = false,
  trigger,
}: {
  day: string | null
  time?: string | null
  withTime?: boolean
  /** Reçoit le jour choisi et l'heure (inchangée si le jour seul bouge). */
  onSelect: (day: string, time: string | null) => void
  onClear?: () => void
  defaultOpen?: boolean
  /** Le déclencheur du popover — reçoit la fonction d'ouverture/fermeture. */
  trigger: (toggle: () => void) => ReactNode
}) {
  const [open, setOpen] = useState(defaultOpen)
  const [anchor, setAnchor] = useState(() => {
    const base = parseDay(day ?? today())
    return new Date(base.getFullYear(), base.getMonth(), 1)
  })

  const openPanel = () => {
    // Rouvrir sur le mois de la valeur courante, pas sur le dernier feuilleté.
    const base = parseDay(day ?? today())
    setAnchor(new Date(base.getFullYear(), base.getMonth(), 1))
    setOpen(true)
  }
  const close = () => setOpen(false)
  const toggle = () => (open ? close() : openPanel())
  useEscapeFirst(open, close)

  /**
   * Panneau en `position: fixed`, placé après mesure : sous le déclencheur si
   * la place suffit, au-dessus sinon, et toujours ramené dans l'écran — un
   * popover ne doit jamais demander de scroller pour être vu, ni être rogné
   * par le conteneur défilant d'une modale.
   */
  const triggerZone = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)

  useLayoutEffect(() => {
    if (!open) {
      setPos(null)
      return
    }
    const anchorRect = triggerZone.current?.getBoundingClientRect()
    const panelRect = panel.current?.getBoundingClientRect()
    if (!anchorRect || !panelRect) return
    const margin = 8
    let top = anchorRect.bottom + 6
    if (top + panelRect.height > window.innerHeight - margin) {
      top = anchorRect.top - panelRect.height - 6
    }
    top = Math.min(Math.max(margin, top), window.innerHeight - panelRect.height - margin)
    let left = anchorRect.left
    left = Math.min(Math.max(margin, left), window.innerWidth - panelRect.width - margin)
    setPos({ top, left })
    // `day`/`time` changent bien la hauteur (apparition du bouton « Sans heure »).
    // `anchor` NON : la grille fait 6 rangées en toutes saisons. L'exclure des
    // dépendances garantit qu'aucun changement de mois ne déplace le panneau.
  }, [open, day, time, withTime])

  const offset = (new Date(anchor.getFullYear(), anchor.getMonth(), 1).getDay() + 6) % 7
  // TOUJOURS 6 rangées, même quand le mois en occupe 5. Une grille à hauteur
  // variable ferait changer la hauteur du panneau d'un mois à l'autre : le
  // placement se recalculerait, les flèches ‹ › glisseraient sous le curseur et
  // l'on ne pourrait plus enchaîner les clics. Les cases en trop débordent sur
  // le mois suivant et sont grisées, comme celles du mois précédent.
  const cells = Array.from({ length: 6 * 7 }, (_, i) =>
    toDay(new Date(anchor.getFullYear(), anchor.getMonth(), 1 - offset + i)),
  )

  const currentMonth = anchor.getMonth()
  const todayDay = today()

  const pick = (picked: string) => {
    onSelect(picked, time ?? null)
    if (!withTime) close()
  }

  return (
    <div ref={triggerZone} className="relative inline-block">
      {trigger(toggle)}
      {open ? (
        <>
          {/* Voile transparent : un clic hors du calendrier le referme. */}
          <div className="fixed inset-0 z-10" onMouseDown={close} />
          <div
            ref={panel}
            className="fixed z-20 w-72 rounded-2xl border border-line bg-surface p-3 shadow-2xl"
            style={{ top: pos?.top ?? -9999, left: pos?.left ?? -9999 }}
          >
            <div className="mb-2 flex items-center">
              <span className="flex-1 text-sm font-semibold capitalize">
                {monthFormatter.format(anchor)}
              </span>
              <button
                type="button"
                aria-label="Mois précédent"
                onClick={() => setAnchor(new Date(anchor.getFullYear(), anchor.getMonth() - 1, 1))}
                className={MONTH_ARROW}
              >
                ‹
              </button>
              <button
                type="button"
                aria-label="Mois suivant"
                onClick={() => setAnchor(new Date(anchor.getFullYear(), anchor.getMonth() + 1, 1))}
                className={MONTH_ARROW}
              >
                ›
              </button>
            </div>

            <div className="grid grid-cols-7 gap-0.5">
              {WEEKDAYS.map((weekday) => (
                <span
                  key={weekday}
                  className="pb-1 text-center text-[10px] font-semibold tracking-wide text-muted/70 uppercase"
                >
                  {weekday}
                </span>
              ))}
              {cells.map((cell) => {
                const inMonth = Number(cell.slice(5, 7)) - 1 === currentMonth
                const isToday = cell === todayDay
                const selected = cell === day
                return (
                  <button
                    key={cell}
                    type="button"
                    onClick={() => pick(cell)}
                    className={cx(
                      // Des pastilles rondes, assez grandes pour le pouce : la
                      // grille serrée aux petits carrés faisait « calendrier
                      // d'intranet ».
                      'grid size-9 place-items-center rounded-full text-[13px] tabular-nums transition-colors',
                      selected
                        ? 'bg-accent font-bold text-accent-ink shadow-sm'
                        : cx(
                            'hover:bg-surface-2',
                            inMonth ? 'text-ink' : 'text-muted/40',
                            // Aujourd'hui se repère à son anneau, même quand un
                            // autre jour est choisi.
                            isToday && 'font-bold text-accent ring-1 ring-accent/50 ring-inset',
                          ),
                    )}
                  >
                    {Number(cell.slice(8, 10))}
                  </button>
                )
              })}
            </div>

            {withTime ? (
              <div className="mt-2.5 border-t border-line pt-2.5">
                <TimeFields
                  time={time ?? null}
                  onChange={(next) => onSelect(day ?? todayDay, next)}
                />
              </div>
            ) : null}

            <div className="mt-2.5 flex items-center gap-1 border-t border-line pt-2.5">
              {QUICK_DAYS.map((quick) => {
                const target = addDays(todayDay, quick.plus)
                return (
                  <button
                    key={quick.label}
                    type="button"
                    onClick={() => pick(target)}
                    className={cx(
                      'rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors',
                      day === target
                        ? 'bg-accent text-accent-ink'
                        : 'bg-surface-2 text-muted hover:text-ink',
                    )}
                  >
                    {quick.label}
                  </button>
                )
              })}
              {day && onClear ? (
                <Button
                  size="sm"
                  variant="ghost"
                  className="ml-auto text-danger"
                  onClick={() => {
                    onClear()
                    close()
                  }}
                >
                  Retirer
                </Button>
              ) : (
                <Button size="sm" variant="ghost" className="ml-auto" onClick={close}>
                  OK
                </Button>
              )}
            </div>
          </div>
        </>
      ) : null}
    </div>
  )
}
