import { useEffect, useMemo, useState } from 'react'

import {
  Button,
  ConfirmButton,
  IconButton,
  Pill,
  ProgressBar,
  TextInput,
  cx,
} from '../../components/ui'
import { formatFullDay, today } from '../../lib/dates'
import { cleanTargetDays, dayState, habitProgress, lastDays } from '../../lib/habits'
import { byPosition } from '../../lib/ordering'
import { useStore } from '../../lib/state'
import type { Habit, HabitScope } from '../../lib/types'

/** Panneau replié ou non : un choix d'affichage, gardé sur la machine. */
const FOLD_KEY = 'habits-panel-folded'

/** Pas plus de trois objectifs quotidiens : au-delà, ce n'est plus une priorité. */
const DAILY_MAX = 3

/** Combien de journées la bande de cases montre. */
const STRIP = 14

const TABS: { scope: HabitScope; label: string }[] = [
  { scope: 'daily', label: 'Quotidien' },
  { scope: 'long', label: 'Longue traîne' },
]

/**
 * La régularité, ancrée à gauche.
 *
 * Un objectif tenu n'a pas besoin d'être écrit, il a besoin d'être **vu** :
 * le panneau reste donc à l'écran en permanence, face au panneau d'attente de
 * droite. Deux rayons — les trois objectifs du jour, et la longue traîne —
 * parce que « marcher 30 minutes » et « écrire un livre en 300 jours » ne se
 * regardent pas au même rythme.
 *
 * La mécanique vit dans [[lib/habits.ts]] : chaque journée qui passe est
 * tenue par défaut, on ne vient que signaler les échecs, et deux échecs qui
 * se suivent remettent la série à zéro.
 */
export function HabitsPanel() {
  const store = useStore()
  const day = today()
  const [folded, setFolded] = useState(() => {
    try {
      return localStorage.getItem(FOLD_KEY) === '1'
    } catch {
      return false
    }
  })
  const [scope, setScope] = useState<HabitScope>('daily')
  const [showDone, setShowDone] = useState(false)
  const [composing, setComposing] = useState(false)
  const [draft, setDraft] = useState('')
  const [days, setDays] = useState('30')

  useEffect(() => {
    try {
      localStorage.setItem(FOLD_KEY, folded ? '1' : '0')
    } catch {
      /* Stockage refusé : le pli ne vit que le temps de la session. */
    }
  }, [folded])

  const sorted = useMemo(() => [...store.habits].sort(byPosition), [store.habits])
  const living = sorted.filter((habit) => habit.archivedAt === null)
  const current = living.filter((habit) => habit.scope === scope)
  const archived = sorted.filter((habit) => habit.archivedAt !== null && habit.scope === scope)
  const full = scope === 'daily' && current.length >= DAILY_MAX

  /**
   * Cible atteinte : l'objectif se range tout seul, et libère la place. Le
   * calcul étant dérivé du temps qui passe, aucun geste du user ne déclenche
   * ce moment — il faut donc le guetter à l'affichage.
   */
  useEffect(() => {
    for (const habit of store.habits) {
      if (habit.archivedAt === null && habitProgress(habit, day).reached) {
        void store.setHabitArchived(habit.id, true)
      }
    }
  }, [store, day])

  const submit = async () => {
    const title = draft.trim()
    const target = cleanTargetDays(days)
    if (!title || target === null) return
    await store.createHabit(title, scope, target)
    setDraft('')
    setComposing(false)
  }

  if (folded) {
    return (
      <aside
        className="mt-3 ml-3 flex w-11 shrink-0 cursor-pointer flex-col items-center gap-2 self-start rounded-xl border border-line bg-surface-2/85 py-2 backdrop-blur-sm"
        onClick={() => setFolded(false)}
        title="Rouvrir le panneau Régularité"
      >
        <span aria-hidden className="text-xs text-muted">
          ↔
        </span>
        <span className="font-display text-sm font-bold [writing-mode:vertical-rl]">
          RÉGULARITÉ
        </span>
        <span className="text-xs font-medium text-muted tabular-nums [writing-mode:vertical-rl]">
          {living.length}
        </span>
      </aside>
    )
  }

  return (
    <aside className="flex min-h-0 w-80 shrink-0 flex-col border-r border-line bg-surface-2/85 backdrop-blur-sm">
      <header className="flex items-center gap-1.5 border-b border-line px-3 py-2.5">
        <span className="font-display text-sm font-bold tracking-wide">RÉGULARITÉ</span>
        <IconButton
          label="Replier le panneau"
          className="ml-auto text-[10px]"
          onClick={() => setFolded(true)}
        >
          ⇥⇤
        </IconButton>
      </header>

      {/* Les deux rayons. Le compteur du quotidien dit combien de places restent. */}
      <div className="flex gap-1 border-b border-line px-2 py-1.5">
        {TABS.map((tab) => (
          <button
            key={tab.scope}
            type="button"
            onClick={() => {
              setScope(tab.scope)
              setShowDone(false)
              setComposing(false)
            }}
            className={cx(
              'flex-1 rounded-lg px-2 py-1 text-xs font-semibold transition-colors',
              scope === tab.scope
                ? 'bg-accent/15 text-accent'
                : 'text-muted hover:bg-surface hover:text-ink',
            )}
          >
            {tab.label}
            {tab.scope === 'daily' ? (
              <span className="ml-1 tabular-nums opacity-70">
                {living.filter((habit) => habit.scope === 'daily').length}/{DAILY_MAX}
              </span>
            ) : null}
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        <div className="flex flex-col gap-2">
          {current.map((habit) => (
            <HabitCard key={habit.id} habit={habit} day={day} />
          ))}
        </div>

        {current.length === 0 ? (
          <p className="py-6 text-center text-xs text-muted">
            {scope === 'daily'
              ? 'Trois objectifs du jour, pas un de plus.'
              : 'Les objectifs longs, ceux qui se comptent en mois.'}
          </p>
        ) : null}

        {archived.length > 0 ? (
          <div className="mt-3 border-t border-line pt-2">
            <button
              type="button"
              className="w-full px-1 py-1 text-left text-xs font-semibold tracking-wide text-muted uppercase hover:text-ink"
              onClick={() => setShowDone((open) => !open)}
            >
              {showDone ? '▾' : '▸'} Terminés ({archived.length})
            </button>
            {showDone ? (
              <div className="mt-1 flex flex-col gap-1">
                {archived.map((habit) => (
                  <div
                    key={habit.id}
                    className="flex items-center gap-1.5 rounded-lg border border-line bg-surface/60 px-2 py-1.5"
                  >
                    <span className="min-w-0 flex-1 truncate text-sm text-muted">
                      {habit.title}
                    </span>
                    <Pill tone="ok">{habit.targetDays} j</Pill>
                    <IconButton
                      label="Relancer cet objectif"
                      onClick={() => void store.restartHabit(habit.id)}
                    >
                      ↩
                    </IconButton>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="border-t border-line p-2">
        {composing ? (
          <div className="flex flex-col gap-1.5">
            <TextInput
              autoFocus
              value={draft}
              placeholder="Objectif — ex. 30 min de marche"
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void submit()
                if (event.key === 'Escape') setComposing(false)
              }}
            />
            <div className="flex items-center gap-1.5">
              <label className="flex items-center gap-1.5 text-xs text-muted">
                Tenir
                <TextInput
                  value={days}
                  inputMode="numeric"
                  className="h-7 w-16 shrink-0 basis-16 py-0 text-center"
                  onChange={(event) => setDays(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') void submit()
                  }}
                />
                jours
              </label>
              <Button
                variant="primary"
                size="sm"
                className="ml-auto"
                disabled={!draft.trim() || cleanTargetDays(days) === null}
                onClick={() => void submit()}
              >
                Créer
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setComposing(false)}>
                Annuler
              </Button>
            </div>
          </div>
        ) : full ? (
          <p className="px-1 py-1 text-center text-xs text-muted">
            Trois objectifs du jour : c'est le maximum.
          </p>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            className="w-full justify-start"
            onClick={() => setComposing(true)}
          >
            + Nouvel objectif
          </Button>
        )}
      </div>
    </aside>
  )
}

/** Une série : son compteur, sa barre, et la bande des quatorze derniers jours. */
function HabitCard({ habit, day }: { habit: Habit; day: string }) {
  const store = useStore()
  const [menu, setMenu] = useState(false)
  const progress = habitProgress(habit, day)
  const strip = lastDays(STRIP, day)
  const missedToday = habit.missedDays.includes(day)

  return (
    <div className="rounded-xl border border-line bg-surface/70 p-2">
      <div className="flex items-start gap-1.5">
        <span className="min-w-0 flex-1 text-sm leading-snug font-medium">{habit.title}</span>
        <span className="shrink-0 text-xs font-semibold tabular-nums">
          {progress.count}
          <span className="text-muted"> / {habit.targetDays}</span>
        </span>
        <IconButton label="Actions de l'objectif" onClick={() => setMenu((open) => !open)}>
          ⋯
        </IconButton>
      </div>

      <ProgressBar
        className="mt-1.5"
        ratio={progress.count / habit.targetDays}
        tone={missedToday ? 'warn' : 'accent'}
      />

      {/* Chaque case est une journée. Pleine par défaut — c'est le temps qui
          coche — et on vient seulement signaler celles qu'on n'a pas tenues. */}
      <div className="mt-2 flex items-center gap-[3px]">
        {strip.map((item) => {
          const state = dayState(habit, item, day)
          return (
            <button
              key={item}
              type="button"
              disabled={state === 'outside'}
              title={
                state === 'outside'
                  ? formatFullDay(item)
                  : `${formatFullDay(item)} — ${state === 'missed' ? 'pas tenue' : 'tenue'}`
              }
              onClick={() => void store.toggleHabitDay(habit.id, item)}
              className={cx(
                'h-4 flex-1 rounded-sm border transition-colors',
                state === 'done' && 'border-accent/50 bg-accent/70 hover:bg-accent',
                state === 'missed' && 'border-danger/60 bg-danger/25 hover:bg-danger/40',
                state === 'outside' && 'border-line bg-surface-2',
              )}
            />
          )
        })}
      </div>

      <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-muted">
        <span>depuis le {formatFullDay(progress.seriesStart)}</span>
        {progress.restarts > 0 ? (
          <span className="ml-auto" title="Deux jours ratés d'affilée remettent à zéro.">
            {progress.restarts} redémarrage{progress.restarts > 1 ? 's' : ''}
          </span>
        ) : null}
      </div>

      {menu ? (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-line pt-2">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setMenu(false)
              void store.updateHabit(habit.id, {
                scope: habit.scope === 'daily' ? 'long' : 'daily',
              })
            }}
          >
            → {habit.scope === 'daily' ? 'Longue traîne' : 'Quotidien'}
          </Button>
          <ConfirmButton
            confirmLabel="Repartir de zéro ?"
            onConfirm={() => {
              setMenu(false)
              void store.restartHabit(habit.id)
            }}
          >
            Remettre à zéro
          </ConfirmButton>
          <ConfirmButton
            confirmLabel="Supprimer ?"
            onConfirm={() => {
              setMenu(false)
              void store.deleteHabit(habit.id)
            }}
          >
            Supprimer
          </ConfirmButton>
        </div>
      ) : null}
    </div>
  )
}
