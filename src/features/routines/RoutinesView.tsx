import { useMemo, useState } from 'react'

import {
  Button,
  ConfirmButton,
  IconButton,
  Modal,
  Pill,
  Select,
  TextInput,
  cx,
} from '../../components/ui'
import { byPosition } from '../../lib/ordering'
import { chipStyle } from '../../lib/palette'
import {
  WEEKDAYS,
  cleanMinutes,
  formatMinutes,
  frequencyLabel,
  makeRoutineStep,
  routineMinutes,
} from '../../lib/routines'
import { useStore } from '../../lib/state'
import type { ID, Routine, RoutineFrequency, RoutineStep } from '../../lib/types'

/** Les quatre rythmes proposés, dans l'ordre du plus simple au plus souple. */
const KINDS: { value: RoutineFrequency['kind']; label: string }[] = [
  { value: 'daily', label: 'Tous les jours' },
  { value: 'weekdays', label: 'Des jours précis' },
  { value: 'perWeek', label: 'X fois par semaine' },
  { value: 'perMonth', label: 'X fois par mois' },
]

/** Le rythme par défaut de chaque forme, quand on bascule de l'une à l'autre. */
function defaultFrequency(kind: RoutineFrequency['kind']): RoutineFrequency {
  switch (kind) {
    case 'daily':
      return { kind: 'daily' }
    case 'weekdays':
      return { kind: 'weekdays', days: [1, 3, 5] }
    case 'perWeek':
      return { kind: 'perWeek', count: 3 }
    case 'perMonth':
      return { kind: 'perMonth', count: 1 }
  }
}

/**
 * Les routines : des suites d'étapes minutées, tenues à un rythme choisi.
 *
 * Une routine n'est pas une tâche — elle ne se termine jamais, elle revient.
 * Elle a donc son onglet plutôt qu'une colonne du tableau. Ce qu'on voit sans
 * ouvrir la fiche est ce qui sert à décider : le titre, l'étiquette, le temps
 * qu'elle coûte, et à quelle fréquence elle tombe.
 */
export function RoutinesView({ hasWallpaper }: { hasWallpaper: boolean }) {
  const store = useStore()
  const [openId, setOpenId] = useState<ID | null>(null)
  const [draftTitle, setDraftTitle] = useState('')
  const [composing, setComposing] = useState(false)

  const routines = useMemo(
    () => store.routines.filter((item) => item.archivedAt === null).sort(byPosition),
    [store.routines],
  )
  const labelsById = useMemo(
    () => new Map(store.labels.map((label) => [label.id, label] as const)),
    [store.labels],
  )
  const open = openId ? (store.routines.find((item) => item.id === openId) ?? null) : null

  const create = async () => {
    const title = draftTitle.trim()
    if (!title) {
      setComposing(false)
      return
    }
    const created = await store.createRoutine(title)
    setDraftTitle('')
    setComposing(false)
    // La fiche s'ouvre aussitôt : une routine sans étape ne sert à rien.
    if (created) setOpenId(created.id)
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-3 pt-3 pb-6">
      <div
        className={cx(
          'flex flex-col gap-4',
          hasWallpaper && 'rounded-2xl border border-line bg-bg p-4 shadow-lg',
        )}
      >
        <div className="flex flex-wrap items-center gap-2">
          {composing ? (
            <>
              <TextInput
                autoFocus
                value={draftTitle}
                placeholder="Nom de la routine…"
                className="h-8 w-64 py-0"
                onChange={(event) => setDraftTitle(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void create()
                  if (event.key === 'Escape') {
                    setDraftTitle('')
                    setComposing(false)
                  }
                }}
              />
              <Button variant="primary" size="sm" onClick={() => void create()}>
                Créer
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setComposing(false)}>
                Annuler
              </Button>
            </>
          ) : (
            <Button variant="primary" size="sm" onClick={() => setComposing(true)}>
              + Nouvelle routine
            </Button>
          )}
          <span className="ml-auto text-xs text-muted">
            {routines.length} routine{routines.length > 1 ? 's' : ''}
          </span>
        </div>

        {routines.length === 0 ? (
          <p className="rounded-xl border border-dashed border-line p-8 text-center text-sm text-muted">
            Aucune routine. Une routine, c'est une suite d'étapes minutées qu'on retient une fois
            pour ne plus avoir à y penser.
          </p>
        ) : (
          <div className="grid gap-2.5 [grid-template-columns:repeat(auto-fill,minmax(16rem,1fr))]">
            {routines.map((routine) => {
              const label = routine.labelId ? labelsById.get(routine.labelId) : undefined
              const minutes = routineMinutes(routine)
              return (
                <button
                  key={routine.id}
                  type="button"
                  onClick={() => setOpenId(routine.id)}
                  className="flex flex-col gap-1.5 rounded-xl border border-line bg-surface p-3 text-left transition-colors hover:border-accent/60"
                >
                  {label ? (
                    <span
                      className="w-fit rounded border px-1.5 py-px text-[10px] leading-tight font-medium"
                      style={chipStyle(label.color)}
                    >
                      {label.name}
                    </span>
                  ) : null}
                  <span className="font-display text-sm font-bold">{routine.title}</span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Pill tone={minutes > 0 ? 'accent' : 'muted'}>⏱ {formatMinutes(minutes)}</Pill>
                    <Pill>{frequencyLabel(routine.frequency)}</Pill>
                  </div>
                  <span className="text-xs text-muted">
                    {routine.steps.length === 0
                      ? 'Aucune étape'
                      : `${routine.steps.length} étape${routine.steps.length > 1 ? 's' : ''}`}
                  </span>
                </button>
              )
            })}
          </div>
        )}
      </div>

      {open ? <RoutineDetail routine={open} onClose={() => setOpenId(null)} /> : null}
    </div>
  )
}

/** La fiche d'une routine : son titre, son étiquette, son rythme, ses étapes. */
function RoutineDetail({ routine, onClose }: { routine: Routine; onClose: () => void }) {
  const store = useStore()
  const minutes = routineMinutes(routine)

  const patch = (next: Partial<Routine>) => void store.updateRoutine(routine.id, next)

  const setStep = (id: ID, next: Partial<RoutineStep>) =>
    patch({
      steps: routine.steps.map((step) => (step.id === id ? { ...step, ...next } : step)),
    })

  const moveStep = (index: number, delta: number) => {
    const target = index + delta
    if (target < 0 || target >= routine.steps.length) return
    const steps = [...routine.steps]
    const [moved] = steps.splice(index, 1)
    steps.splice(target, 0, moved)
    patch({ steps })
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={
        <TextInput
          value={routine.title}
          className="h-8 py-0 font-semibold"
          onChange={(event) => patch({ title: event.target.value })}
        />
      }
      footer={
        <div className="flex w-full items-center gap-2">
          <span className="text-sm font-semibold">
            Total <span className="text-accent">{formatMinutes(minutes)}</span>
          </span>
          <ConfirmButton
            className="ml-auto"
            confirmLabel="Supprimer la routine ?"
            onConfirm={() => {
              onClose()
              void store.deleteRoutine(routine.id)
            }}
          >
            Supprimer
          </ConfirmButton>
          <Button onClick={onClose}>Fermer</Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1">
            <span className="text-xs font-semibold tracking-wide text-muted uppercase">
              Étiquette
            </span>
            <Select
              value={routine.labelId ?? ''}
              onChange={(event) => patch({ labelId: event.target.value || null })}
            >
              <option value="">Aucune</option>
              {store.labels.map((label) => (
                <option key={label.id} value={label.id}>
                  {label.name}
                </option>
              ))}
            </Select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-xs font-semibold tracking-wide text-muted uppercase">
              Fréquence
            </span>
            <Select
              value={routine.frequency.kind}
              onChange={(event) =>
                patch({
                  frequency: defaultFrequency(event.target.value as RoutineFrequency['kind']),
                })
              }
            >
              {KINDS.map((kind) => (
                <option key={kind.value} value={kind.value}>
                  {kind.label}
                </option>
              ))}
            </Select>
          </label>

          <FrequencyDetail
            frequency={routine.frequency}
            onChange={(frequency) => patch({ frequency })}
          />
        </div>

        <div>
          <div className="mb-1.5 flex items-center gap-2">
            <span className="text-xs font-semibold tracking-wide text-muted uppercase">Étapes</span>
            <span className="text-xs text-muted">— chacune avec sa durée</span>
          </div>

          <div className="flex flex-col gap-1.5">
            {routine.steps.map((step, index) => (
              <div key={step.id} className="flex items-center gap-1.5">
                <span className="w-5 shrink-0 text-right text-xs text-muted tabular-nums">
                  {index + 1}
                </span>
                <TextInput
                  value={step.title}
                  placeholder="Étape…"
                  className="h-8 min-w-0 flex-1 py-0"
                  onChange={(event) => setStep(step.id, { title: event.target.value })}
                />
                <TextInput
                  value={String(step.minutes)}
                  inputMode="numeric"
                  className="h-8 w-16 shrink-0 basis-16 py-0 text-center"
                  onChange={(event) => {
                    const value = cleanMinutes(event.target.value)
                    if (value !== null) setStep(step.id, { minutes: value })
                  }}
                />
                <span className="shrink-0 text-xs text-muted">min</span>
                <IconButton label="Monter l'étape" onClick={() => moveStep(index, -1)}>
                  ↑
                </IconButton>
                <IconButton label="Descendre l'étape" onClick={() => moveStep(index, 1)}>
                  ↓
                </IconButton>
                <IconButton
                  label="Retirer l'étape"
                  onClick={() =>
                    patch({ steps: routine.steps.filter((item) => item.id !== step.id) })
                  }
                >
                  ✕
                </IconButton>
              </div>
            ))}
          </div>

          <Button
            variant="ghost"
            size="sm"
            className="mt-1.5 w-full justify-start"
            onClick={() => patch({ steps: [...routine.steps, makeRoutineStep()] })}
          >
            + Ajouter une étape
          </Button>
        </div>
      </div>
    </Modal>
  )
}

/** Ce que la fréquence demande en plus : des jours, ou un nombre. */
function FrequencyDetail({
  frequency,
  onChange,
}: {
  frequency: RoutineFrequency
  onChange: (next: RoutineFrequency) => void
}) {
  if (frequency.kind === 'weekdays') {
    return (
      <div className="flex flex-col gap-1">
        <span className="text-xs font-semibold tracking-wide text-muted uppercase">Jours</span>
        <div className="flex gap-1">
          {WEEKDAYS.map((day) => {
            const active = frequency.days.includes(day.value)
            return (
              <button
                key={day.value}
                type="button"
                title={day.name}
                onClick={() =>
                  onChange({
                    kind: 'weekdays',
                    days: active
                      ? frequency.days.filter((item) => item !== day.value)
                      : [...frequency.days, day.value].sort((a, b) => a - b),
                  })
                }
                className={cx(
                  'size-8 rounded-lg border text-xs font-semibold transition-colors',
                  active
                    ? 'border-accent bg-accent/15 text-accent'
                    : 'border-line text-muted hover:border-accent/60 hover:text-ink',
                )}
              >
                {day.short}
              </button>
            )
          })}
        </div>
      </div>
    )
  }

  if (frequency.kind === 'perWeek' || frequency.kind === 'perMonth') {
    return (
      <label className="flex flex-col gap-1">
        <span className="text-xs font-semibold tracking-wide text-muted uppercase">
          Combien de fois
        </span>
        <TextInput
          value={String(frequency.count)}
          inputMode="numeric"
          className="h-9 w-20 shrink-0 basis-20 text-center"
          onChange={(event) => {
            const value = Number.parseInt(event.target.value.trim(), 10)
            if (Number.isFinite(value) && value >= 1 && value <= 99) {
              onChange({ kind: frequency.kind, count: value })
            }
          }}
        />
      </label>
    )
  }

  return null
}
