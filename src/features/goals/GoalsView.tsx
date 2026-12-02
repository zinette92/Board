import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'

import {
  Button,
  ConfirmButton,
  Field,
  IconButton,
  InlineEdit,
  Modal,
  OverdueBadge,
  Pill,
  ProgressBar,
  TextArea,
  TextInput,
  cx,
} from '../../components/ui'
import {
  addDays,
  daysBetween,
  dueTone,
  formatDay,
  formatFullDay,
  today,
} from '../../lib/dates'
import { DatePicker } from '../../components/DatePicker'
import { HabitsPanel } from '../board/HabitsPanel'
import { makeMilestone } from '../../lib/create'
import {
  MILESTONE_LABELS,
  MILESTONE_TONES,
  PACE_TONES,
  formatAmount,
  formatWithUnit,
  goalProgress,
  smartCriteria,
} from '../../lib/goals'
import { byPosition, positionAtEnd, positionBetween } from '../../lib/ordering'
import { CATEGORY_COLORS } from '../../lib/palette'
import { useStore } from '../../lib/state'
import {
  SHORTER_PERIODS,
  formatRange,
  formatRangeShort,
  periodPosition,
  periodShort,
  periodWindowAt,
  weekNumber,
} from '../../lib/periods'
import {
  GOAL_CATEGORIES,
  GOAL_CATEGORY_LABELS,
  GOAL_KIND_HINTS,
  GOAL_KIND_LABELS,
  GOAL_KINDS,
  GOAL_PERIODS,
  GOAL_PERIOD_LABELS,
} from '../../lib/types'
import { newId } from '../../lib/id'
import type { Card, Goal, GoalCategory, GoalKind, GoalPeriod, ID } from '../../lib/types'

/**
 * Objectif en cours de glissement. Hors React : `dataTransfer.getData` est
 * indisponible pendant le survol (dragover), seul le drop y a droit.
 */
let draggingGoalId: ID | null = null

/** « 29 jours » : le user préfère les jours secs aux semaines converties. */
function days(count: number): string {
  return `${count} jour${count > 1 ? 's' : ''}`
}

export function GoalsView({
  onOpenCard,
  hasWallpaper,
}: {
  onOpenCard: (id: ID) => void
  hasWallpaper: boolean
}) {
  const store = useStore()
  const [editing, setEditing] = useState<ID | null>(null)
  /** Objectif tout juste créé, pas encore enregistré : annuler l'efface. */
  const [pendingGoal, setPendingGoal] = useState<ID | null>(null)
  const [showArchived, setShowArchived] = useState(false)
  /** Menu contextuel (clic droit sur une carte) : quel objectif, où. */
  const [menu, setMenu] = useState<{ goalId: ID; x: number; y: number } | null>(null)
  /** Objectif en cours de glissement (état : les cibles se re-rendent). */
  const [draggingId, setDraggingId] = useState<ID | null>(null)
  /** Domaine survolé pendant un glissement, pour l'accentuer. */
  const [hoverCat, setHoverCat] = useState<GoalCategory | null>(null)
  const [period, setPeriod] = useState<GoalPeriod>(() => {
    const saved = localStorage.getItem('perso-board:goals-period')
    return (GOAL_PERIODS as readonly string[]).includes(saved ?? '')
      ? (saved as GoalPeriod)
      : 'monthly'
  })

  useEffect(() => {
    localStorage.setItem('perso-board:goals-period', period)
  }, [period])

  /** Décalage de fenêtre : 0 = période en cours, négatif = historique. */
  const [offset, setOffset] = useState(0)
  useEffect(() => {
    setOffset(0)
  }, [period])

  /* Les flèches ← → du clavier feuillettent les périodes, comme les flèches
     du bas — jamais pendant une saisie ni quand la fiche est ouverte. */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      if (event.ctrlKey || event.metaKey || event.altKey) return
      if (editing) return
      const target = event.target as HTMLElement | null
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
      setOffset((current) => current + (event.key === 'ArrowRight' ? 1 : -1))
      event.preventDefault()
    }
    // `window` est masqué par la fenêtre de période locale : document convient.
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [editing])

  const window = periodWindowAt(period, offset)

  const cards = useMemo(() => store.cards.filter((card) => card.archivedAt === null), [store.cards])

  /**
   * Les objectifs de la fenêtre affichée, rangés par domaine. Un objectif
   * appartient à la période où tombe son échéance : c'est ce qui fait
   * l'archivage — la semaine finie, ses objectifs restent sur sa page.
   */
  const byCategory = useMemo(() => {
    const map = new Map<GoalCategory, Goal[]>()
    for (const category of GOAL_CATEGORIES) map.set(category, [])
    for (const goal of store.goals) {
      if (goal.period !== period) continue
      if (goal.dueOn < window.from || goal.dueOn > window.to) continue
      if (!showArchived && goal.status === 'archived') continue
      map.get(goal.category)?.push(goal)
    }
    // Atteint = rangé en bas. Un objectif fini n'a plus rien à réclamer : il
    // reste visible, mais cesse d'occuper le haut de la colonne. À rang égal,
    // l'ordre choisi à la main est conservé.
    const reached = (goal: Goal) => (goalProgress(goal, cards).ratio >= 1 ? 1 : 0)
    for (const list of map.values()) {
      list.sort((a, b) => reached(a) - reached(b) || a.position - b.position)
    }
    return map
  }, [store.goals, cards, period, window.from, window.to, showArchived])

  /** Domaine dont on vient de cliquer « + Objectif » : le choix de forme s'ouvre. */
  const [choosing, setChoosing] = useState<GoalCategory | null>(null)

  const create = async (category: GoalCategory, kind: GoalKind) => {
    setChoosing(null)
    const goal = await store.createGoal(category, period, window, kind)
    if (!goal) return
    setPendingGoal(goal.id)
    setEditing(goal.id)
  }

  /** Le domaine visé peut-il recevoir ? Oui s'il n'est pas plein — ou si
      l'objectif y est déjà (simple réordonnancement, le compte ne bouge pas). */
  const canReceive = (category: GoalCategory) => {
    const id = draggingId ?? draggingGoalId
    const dragged = id ? store.goals.find((goal) => goal.id === id) : null
    if (!dragged) return false
    if (dragged.category === category) return true
    const count = (byCategory.get(category) ?? []).filter(
      (goal) => goal.status !== 'archived',
    ).length
    return count < 3
  }

  /** Dépose l'objectif traîné dans `category`, avant `before` (ou en fin). */
  const dropGoal = (category: GoalCategory, before: Goal | null) => {
    const id = draggingId ?? draggingGoalId
    const allowed = id !== null && canReceive(category)
    draggingGoalId = null
    setDraggingId(null)
    setHoverCat(null)
    if (!id || !allowed) return
    const section = (byCategory.get(category) ?? []).filter((goal) => goal.id !== id)
    let position: number
    if (before) {
      const index = section.findIndex((goal) => goal.id === before.id)
      position = positionBetween(section[index - 1]?.position, before.position)
    } else {
      position = positionAtEnd(section.map((goal) => goal.position))
    }
    void store.updateGoal(id, { category, position })
  }

  return (
    <div className="flex min-h-0 flex-1">
      {/* La régularité a quitté le tableau pour cette page : une série de
          jours tenus EST un objectif, et le tableau doit rester le focus du
          jour ([[features/board/BoardView.tsx]]). */}
      <HabitsPanel />
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pt-3 pb-6">
        <div
          className={cx(
            'mx-auto flex w-full max-w-7xl flex-col gap-4',
            // Panneau en verre par-dessus la photo : la colonne reste centrée,
            // le fond d'écran demeure visible de chaque côté.
            // Panneau OPAQUE aux couleurs du thème — même rendu qu'en plein écran,
            // posé sur la photo. Le verre sombre a été essayé et refusé.
            hasWallpaper && 'rounded-2xl border border-line bg-bg p-4 shadow-lg',
          )}
        >
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="mr-auto text-lg font-semibold">Objectifs SMART</h2>
            {store.goals.some((goal) => goal.status === 'archived') ? (
              <Button
                size="sm"
                variant={showArchived ? 'primary' : 'ghost'}
                onClick={() => setShowArchived(!showArchived)}
              >
                Archivés
              </Button>
            ) : null}
            <div className="flex rounded-lg border border-line p-0.5">
              {GOAL_PERIODS.map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setPeriod(value)}
                  className={cx(
                    'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                    period === value ? 'bg-accent text-accent-ink' : 'text-muted hover:text-ink',
                  )}
                >
                  {GOAL_PERIOD_LABELS[value]}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="font-display text-base font-bold text-accent">
              {formatRange(window.from, window.to)}
            </span>
            {offset !== 0 ? (
              <>
                <Pill tone={offset < 0 ? 'muted' : 'accent'}>
                  {offset < 0 ? 'période passée' : 'à venir'}
                </Pill>
                <Button size="sm" variant="ghost" onClick={() => setOffset(0)}>
                  Revenir à aujourd'hui
                </Button>
              </>
            ) : null}
          </div>

          <div className="grid items-start gap-4 md:grid-cols-3">
            {GOAL_CATEGORIES.map((category) => {
            const sectionGoals = byCategory.get(category) ?? []
            const activeCount = sectionGoals.filter((goal) => goal.status !== 'archived').length
            return (
              <section
                key={category}
                className={cx(
                  'flex flex-col gap-2 rounded-xl outline-offset-4 transition-all',
                  // Pendant un glissement, chaque domaine annonce la couleur :
                  // pointillés accent = dépôt possible, estompé = complet.
                  draggingId && canReceive(category) && 'outline-2 outline-dashed outline-accent/50',
                  draggingId && !canReceive(category) && 'opacity-40',
                  draggingId && hoverCat === category && canReceive(category) && 'bg-accent/5',
                )}
                // Déposer sur la section (hors carte) = envoyer en fin de domaine.
                onDragOver={(event) => {
                  if (!(draggingId ?? draggingGoalId) || !canReceive(category)) return
                  event.preventDefault()
                  event.dataTransfer.dropEffect = 'move'
                  if (hoverCat !== category) setHoverCat(category)
                }}
                onDragLeave={(event) => {
                  if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
                  setHoverCat((current) => (current === category ? null : current))
                }}
                onDrop={(event) => {
                  event.preventDefault()
                  dropGoal(category, null)
                }}
              >
                <div className="flex items-center gap-2">
                  <span
                    aria-hidden
                    className="size-2.5 rounded-full"
                    style={{ backgroundColor: CATEGORY_COLORS[category] }}
                  />
                  <h3 className="font-display text-sm font-bold">
                    {GOAL_CATEGORY_LABELS[category]}
                  </h3>
                  <span className="text-xs text-muted tabular-nums">{activeCount}/3</span>
                  {activeCount < 3 ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="ml-auto"
                      onClick={() => setChoosing(category)}
                    >
                      + Objectif
                    </Button>
                  ) : null}
                </div>
                {sectionGoals.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-line p-4 text-center text-xs text-muted">
                    Aucun objectif {GOAL_PERIOD_LABELS[period].toLowerCase()} en{' '}
                    {GOAL_CATEGORY_LABELS[category]}.
                  </p>
                ) : (
                  sectionGoals.map((goal) => (
                    <GoalRow
                      key={goal.id}
                      goal={goal}
                      cards={cards}
                      onEdit={() => setEditing(goal.id)}
                      onMenu={(x, y) => setMenu({ goalId: goal.id, x, y })}
                      onDropBefore={() => dropGoal(category, goal)}
                      canDrop={() => canReceive(category)}
                      dragging={draggingId === goal.id}
                      onDragChange={(id) => {
                        draggingGoalId = id
                        setDraggingId(id)
                        if (id === null) setHoverCat(null)
                      }}
                      onOpenCard={onOpenCard}
                    />
                  ))
                )}
              </section>
            )
            })}
          </div>

          {/* Le feuilletage vit en bas, discret : ‹ position dans l'année ›. */}
          <div className="flex items-center justify-center gap-2 pt-1">
            <button
              type="button"
              aria-label="Période précédente"
              onClick={() => setOffset(offset - 1)}
              className="px-1 text-sm text-muted transition-colors hover:text-ink"
            >
              ‹
            </button>
            {periodPosition(period, window.from) ? (
              <button
                type="button"
                title="Revenir à la période en cours"
                onClick={() => setOffset(0)}
                className="text-xs text-muted tabular-nums transition-colors hover:text-ink"
              >
                {periodPosition(period, window.from)}
              </button>
            ) : null}
            <button
              type="button"
              aria-label="Période suivante"
              onClick={() => setOffset(offset + 1)}
              className="px-1 text-sm text-muted transition-colors hover:text-ink"
            >
              ›
            </button>
          </div>
        </div>

        {choosing ? (
          <KindChooser
            category={choosing}
            onClose={() => setChoosing(null)}
            onPick={(kind) => void create(choosing, kind)}
          />
        ) : null}
        {editing ? (
          <GoalEditor
            goalId={editing}
            creating={pendingGoal === editing}
            onClose={(saved) => {
              // Ajout en attente refermé sans enregistrer : on l'annule.
              if (!saved && pendingGoal === editing) void store.deleteGoal(editing)
              setPendingGoal(null)
              setEditing(null)
            }}
          />
        ) : null}
        {menu ? (
          <GoalContextMenu
            goalId={menu.goalId}
            x={menu.x}
            y={menu.y}
            cards={cards}
            onClose={() => setMenu(null)}
          />
        ) : null}
      </div>
    </div>
  )
}

function GoalRow({
  goal,
  cards,
  onEdit,
  onMenu,
  onDropBefore,
  canDrop,
  dragging,
  onDragChange,
  onOpenCard,
}: {
  goal: Goal
  cards: Card[]
  onEdit: () => void
  onMenu: (x: number, y: number) => void
  /** Dépôt d'un autre objectif sur cette carte : insertion juste avant elle. */
  onDropBefore: () => void
  canDrop: () => boolean
  /** Vrai pour la carte en cours de glissement : elle s'estompe sur place. */
  dragging: boolean
  onDragChange: (id: ID | null) => void
  onOpenCard: (id: ID) => void
}) {
  /** Un autre objectif plane au-dessus : il s'insérerait juste avant. */
  const [insertBefore, setInsertBefore] = useState(false)
  /** Étapes repliées par défaut : toutes les cartes ont la même hauteur. */
  const [stepsOpen, setStepsOpen] = useState(false)
  const progress = goalProgress(goal, cards)
  const criteria = smartCriteria(goal)
  const missing = criteria.filter((criterion) => !criterion.filled)
  const linked = cards.filter((card) => card.goalId === goal.id)
  const tone = PACE_TONES[progress.pace]

  /**
   * Retard : l'échéance de l'objectif est passée, OU une étape datée traîne
   * derrière. Les deux comptent — un objectif qui tient encore son échéance
   * peut très bien avoir une étape d'il y a une semaine, et c'est le seul
   * endroit où le voir puisque les étapes sont repliées.
   */
  const lateSteps = goal.steps.filter(
    (step) => !step.done && step.dueOn !== null && step.dueOn < today(),
  )
  const late = progress.ratio < 1 && (progress.daysLeft < 0 || lateSteps.length > 0)
  const lateReason =
    progress.daysLeft < 0
      ? `Échéance dépassée depuis ${days(-progress.daysLeft)}`
      : `${lateSteps.length} étape${lateSteps.length > 1 ? 's' : ''} dépassée${lateSteps.length > 1 ? 's' : ''}`
  // La barre n'a pas de nuance « muted » : un objectif pas encore commencé
  // s'affiche dans la couleur d'accent, la pastille dira le reste.
  const barTone = tone === 'muted' ? 'accent' : tone

  return (
    // Toute la carte ouvre la fiche — les zones interactives intérieures
    // (tâches rattachées) coupent la propagation.
    <article
      draggable
      onDragStart={(event) => {
        onDragChange(goal.id)
        event.dataTransfer.effectAllowed = 'move'
      }}
      onDragEnd={() => onDragChange(null)}
      onDragOver={(event) => {
        if (!draggingGoalId || draggingGoalId === goal.id || !canDrop()) return
        event.preventDefault()
        // Sans quoi la section parente traiterait aussi le dépôt.
        event.stopPropagation()
        event.dataTransfer.dropEffect = 'move'
        if (!insertBefore) setInsertBefore(true)
      }}
      onDragLeave={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
        setInsertBefore(false)
      }}
      onDrop={(event) => {
        event.preventDefault()
        event.stopPropagation()
        setInsertBefore(false)
        onDropBefore()
      }}
      onClick={onEdit}
      onContextMenu={(event) => {
        event.preventDefault()
        onMenu(event.clientX, event.clientY)
      }}
      className={cx(
        'cursor-pointer rounded-xl border border-line bg-surface p-4 shadow-sm transition-all hover:border-accent/50',
        goal.status === 'archived' && 'opacity-60',
        // Atteint : estompé et relégué en bas de colonne — c'est fait, on
        // passe à autre chose. Le survol le rend à nouveau lisible.
        progress.ratio >= 1 && 'opacity-50 hover:opacity-100',
        // Aperçu transparent : la source reste visible mais s'efface.
        dragging && 'opacity-40',
        insertBefore && 'border-t-2 border-t-accent',
      )}
    >
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="mb-1 flex flex-wrap items-center gap-1.5">
            <Pill
              tone="plain"
              style={{
                borderColor: `color-mix(in oklab, ${CATEGORY_COLORS[goal.category]} 45%, transparent)`,
                backgroundColor: `color-mix(in oklab, ${CATEGORY_COLORS[goal.category]} 18%, transparent)`,
              }}
            >
              {GOAL_CATEGORY_LABELS[goal.category]}
            </Pill>
            {/* L'alerte passe avant tout le reste — et suit exactement la
                règle de l'onglet : sans cela, l'en-tête criait au retard sans
                qu'aucune carte ne dise laquelle. */}
            {late ? (
              <OverdueBadge title={lateReason} className="size-4.5 text-[11px]" />
            ) : null}
            {goal.status === 'paused' ? <Pill tone="muted">en pause</Pill> : null}
            {goal.sourceGoalId ? <Pill tone="accent">↗ issu d'une étape</Pill> : null}
            {goal.kind !== 'smart' ? (
              <Pill tone="muted">{GOAL_KIND_LABELS[goal.kind]}</Pill>
            ) : missing.length === 0 ? (
              <Pill tone="ok">SMART complet</Pill>
            ) : (
              <Pill tone="warn">{criteria.length - missing.length}/5 critères</Pill>
            )}
          </div>
          <h3 className="text-base font-semibold">
            {goal.title || <span className="text-muted">Objectif sans titre</span>}
          </h3>
          {goal.specific ? <p className="mt-0.5 text-sm text-muted">{goal.specific}</p> : null}
        </div>
      </div>

      <div className="mt-3">
        <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-sm">
          <span>
            <strong className="text-base">{formatAmount(progress.current)}</strong>
            <span className="text-muted">
              {' / '}
              {formatWithUnit(progress.target, goal.unit)}
            </span>
            {goal.metric ? <span className="text-muted"> · {goal.metric}</span> : null}
          </span>
          {/* « reste 2 semaines » plutôt que « 2 semaines restantes » : évite
              d'accorder un adjectif avec un nom qui change (jour, semaine, mois). */}
          <span className="text-xs text-muted">
            {progress.daysLeft >= 0
              ? `reste ${days(progress.daysLeft)} · échéance ${formatFullDay(goal.dueOn)}`
              : `échéance dépassée depuis ${days(-progress.daysLeft)} (${formatFullDay(goal.dueOn)})`}
          </span>
        </div>
        <ProgressBar ratio={progress.ratio} tone={barTone} marker={progress.timeRatio} />
        {/* Une seule ligne : le % fait à gauche, le compte d'étapes à droite.
            Rien ne s'ajoute SOUS la carte tant qu'on ne déplie pas — toutes
            les cartes, avec ou sans étapes, gardent la même hauteur. */}
        <div className="mt-1.5 flex items-center justify-between gap-2 text-xs text-muted">
          <span>{Math.round(progress.ratio * 100)} % fait</span>
          {goal.kind === 'steps' && goal.steps.length > 0 ? (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation()
                setStepsOpen(!stepsOpen)
              }}
              className="flex items-center gap-1 transition-colors hover:text-ink"
            >
              {stepsOpen ? '▾' : '▸'} {goal.steps.length} étape
              {goal.steps.length > 1 ? 's' : ''}
            </button>
          ) : null}
        </div>
      </div>

      {goal.kind === 'steps' && goal.steps.length > 0 && stepsOpen ? (
        <ol className="mt-2 flex flex-col gap-1">
          {goal.steps.map((step) => (
            <li key={step.id} className="flex items-center gap-2 text-sm">
              <span
                aria-hidden
                className={cx(
                  'grid size-4 shrink-0 place-items-center rounded-full border text-[9px] leading-none',
                  step.done ? 'border-ok bg-ok text-white' : 'border-line text-transparent',
                )}
              >
                ✓
              </span>
              <span className={cx('min-w-0 flex-1 truncate', step.done && 'text-muted line-through')}>
                {step.text}
              </span>
              {step.dueOn && !step.done && dueTone(step.dueOn) === 'overdue' ? (
                <OverdueBadge title={`Étape dépassée — ${formatFullDay(step.dueOn)}`} />
              ) : null}
              {step.dueOn ? (
                <span
                  className={cx(
                    'shrink-0 text-xs tabular-nums',
                    step.done
                      ? 'text-muted'
                      : dueTone(step.dueOn) === 'overdue'
                        ? 'text-danger'
                        : dueTone(step.dueOn) === 'today'
                          ? 'text-warn'
                          : 'text-muted',
                  )}
                >
                  {formatDay(step.dueOn)}
                </span>
              ) : null}
            </li>
          ))}
        </ol>
      ) : null}

      {progress.milestones.length > 0 ? (
        <div className="mt-3">
          <div className="mb-1.5 flex flex-wrap items-baseline gap-2">
            <span className="text-xs font-semibold tracking-wide text-muted uppercase">
              Paliers
            </span>
            {progress.nextMilestone ? (
              <span className="text-xs text-muted">
                prochain :{' '}
                <strong className="text-ink">
                  {formatWithUnit(progress.nextMilestone.milestone.target, goal.unit)}
                </strong>{' '}
                le {formatFullDay(progress.nextMilestone.milestone.dueOn)} (dans{' '}
                {days(progress.nextMilestone.daysLeft)})
              </span>
            ) : null}
          </div>
          <ol className="flex flex-col gap-1">
            {progress.milestones.map((view) => (
              <li key={view.milestone.id} className="flex items-center gap-2 text-sm">
                <span
                  aria-hidden
                  className={cx(
                    'grid size-4 shrink-0 place-items-center rounded-full border text-[9px] leading-none',
                    view.status === 'reached' && 'border-ok bg-ok text-white',
                    view.status === 'missed' && 'border-danger text-danger',
                    view.status === 'upcoming' && 'border-line text-transparent',
                  )}
                >
                  {view.status === 'missed' ? '!' : '✓'}
                </span>
                <span className="w-20 shrink-0 text-xs text-muted tabular-nums">
                  {formatDay(view.milestone.dueOn)}
                </span>
                <span
                  className={cx(
                    'font-medium tabular-nums',
                    view.status === 'reached' && 'text-muted',
                  )}
                >
                  {formatWithUnit(view.milestone.target, goal.unit)}
                </span>
                {view.milestone.label ? (
                  <span className="min-w-0 truncate text-xs text-muted">
                    {view.milestone.label}
                  </span>
                ) : null}
                <Pill tone={MILESTONE_TONES[view.status]} className="ml-auto">
                  {MILESTONE_LABELS[view.status]}
                  {view.status === 'upcoming'
                    ? ` · manque ${formatAmount(view.remaining)}`
                    : view.status === 'missed'
                      ? ` · manque ${formatAmount(view.remaining)}`
                      : ''}
                </Pill>
              </li>
            ))}
          </ol>
        </div>
      ) : null}

      {linked.length > 0 ? (
        <details className="mt-3" onClick={(event) => event.stopPropagation()}>
          <summary className="cursor-pointer text-xs font-medium text-muted hover:text-ink">
            {linked.length} tâche(s) rattachée(s)
          </summary>
          <ul className="mt-1.5 flex flex-col gap-1">
            {linked.map((card) => (
              <li key={card.id}>
                <button
                  type="button"
                  onClick={() => onOpenCard(card.id)}
                  className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-sm hover:bg-surface-2"
                >
                  <span className={cx('shrink-0', card.doneAt ? 'text-ok' : 'text-muted')}>
                    {card.doneAt ? '✓' : '○'}
                  </span>
                  <span className={cx('flex-1 truncate', card.doneAt && 'text-muted line-through')}>
                    {card.title}
                  </span>
                  {card.contribution > 0 ? (
                    <span className="shrink-0 text-xs text-muted">
                      +{formatAmount(card.contribution)}
                    </span>
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </article>
  )
}

/**
 * Les listes où une tâche peut naître : toutes celles du tableau, sections de
 * la barre du bas comprises — « convertir en carte » vise souvent BACKLOG. Les
 * listes de modèles sont exclues : une tâche à faire n'y a rien à faire.
 */
function useTargetLists() {
  const store = useStore()
  return useMemo(
    () =>
      store.lists
        .filter((list) => list.archivedAt === null && !list.isTemplate)
        .sort(byPosition),
    [store.lists],
  )
}

/** Choix de la liste d'accueil, rendu dans un menu déjà ouvert. */
/**
 * Choisir LA fenêtre : quelle semaine, quel mois, quel trimestre.
 *
 * La liste part TOUJOURS de la fenêtre en cours, jamais de celle de l'objectif.
 * C'est ce qui permet de le ramener en arrière — un objectif posé en novembre
 * peut revenir en octobre tant qu'octobre n'est pas fini — sans jamais proposer
 * une fenêtre déjà close, où il ne servirait plus à rien (demande user).
 */
function WindowChoice({
  period,
  current,
  onPick,
}: {
  period: GoalPeriod
  /** Fenêtre actuelle de l'objectif, signalée dans la liste. */
  current: string
  onPick: (window: { from: string; to: string }) => void
}) {
  const windows = Array.from({ length: 8 }, (_, index) => periodWindowAt(period, index, today()))
  return (
    <>
      <span className="px-1 pb-1 text-[11px] text-muted">Quelle {PERIOD_NOUNS[period]} ?</span>
      {windows.map((window) => (
        <Button
          key={window.from}
          size="sm"
          variant="ghost"
          className="justify-start"
          title={formatRange(window.from, window.to)}
          onClick={() => onPick(window)}
        >
          <span className="truncate">{windowLabel(period, window)}</span>
          {window.from === current ? (
            <span className="ml-auto shrink-0 text-[10px] text-muted">ici</span>
          ) : null}
        </Button>
      ))}
    </>
  )
}

/**
 * Ce qu'on lit dans la liste. Une semaine se désigne par ses DATES — « S41 »
 * seul ne dit rien à personne (demande user) ; les autres périodes se nomment
 * d'elles-mêmes.
 */
function windowLabel(period: GoalPeriod, window: { from: string; to: string }): string {
  if (period === 'weekly') {
    return `S${weekNumber(window.from)} · ${formatRangeShort(window.from, window.to)}`
  }
  return periodShort(period, window.from)
}

/** « Quelle semaine ? », « Quel mois ? »… */
const PERIOD_NOUNS: Record<GoalPeriod, string> = {
  weekly: 'semaine',
  monthly: 'mois',
  quarter: 'trimestre',
  yearly: 'année',
}

function ListChoice({ onPick }: { onPick: (listId: ID) => void }) {
  const lists = useTargetLists()
  if (lists.length === 0) {
    return <span className="px-1 py-2 text-[11px] text-muted">Aucune liste sur le tableau.</span>
  }
  return (
    <>
      <span className="px-1 pb-1 text-[11px] text-muted">Créer la tâche dans…</span>
      {/* Pas de défilement ici : c'est le menu qui l'assure, sinon deux zones
          scrollables s'imbriqueraient. */}
      <div className="flex flex-col gap-1">
        {lists.map((list) => (
          <Button
            key={list.id}
            size="sm"
            variant="ghost"
            className="justify-start"
            onClick={() => onPick(list.id)}
          >
            {list.name}
          </Button>
        ))}
      </div>
    </>
  )
}

/** Choix de la forme, avant d'ouvrir la fiche : simple, étapes ou SMART. */
function KindChooser({
  category,
  onClose,
  onPick,
}: {
  category: GoalCategory
  onClose: () => void
  onPick: (kind: GoalKind) => void
}) {
  return (
    <Modal open onClose={onClose} title={`Nouvel objectif — ${GOAL_CATEGORY_LABELS[category]}`}>
      <div className="flex flex-col gap-2">
        {GOAL_KINDS.map((kind) => (
          <button
            key={kind}
            type="button"
            onClick={() => onPick(kind)}
            className="rounded-xl border border-line p-3 text-left transition-colors hover:border-accent hover:bg-accent/5"
          >
            <span className="block text-sm font-semibold">{GOAL_KIND_LABELS[kind]}</span>
            <span className="mt-0.5 block text-xs text-muted">{GOAL_KIND_HINTS[kind]}</span>
          </button>
        ))}
      </div>
    </Modal>
  )
}

/**
 * Clic droit sur une carte d'objectif : les trois gestes de la revue de
 * période — valider, reporter, supprimer — sans ouvrir la fiche.
 */
function GoalContextMenu({
  goalId,
  x,
  y,
  cards,
  onClose,
}: {
  goalId: ID
  x: number
  y: number
  cards: Card[]
  onClose: () => void
}) {
  const store = useStore()
  const [confirmDelete, setConfirmDelete] = useState(false)
  /** Le menu bascule sur le choix de la liste, plutôt que d'ouvrir un sous-menu. */
  const [choosing, setChoosing] = useState(false)
  /** « Déplacer » ouvert : reste à désigner la fenêtre d'arrivée. */
  const [moving, setMoving] = useState(false)
  const goal = store.goals.find((item) => item.id === goalId)

  /**
   * Position mesurée après rendu, et non devinée : le menu change de taille
   * selon ce qu'il affiche (trois actions, ou toutes les listes du tableau).
   * Une hauteur supposée le faisait déborder sous l'écran, hors d'atteinte.
   */
  const menuRef = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<CSSProperties>({ left: x, top: y, visibility: 'hidden' })
  useLayoutEffect(() => {
    const box = menuRef.current?.getBoundingClientRect()
    if (!box) return
    setPlace({
      left: Math.max(8, Math.min(x, globalThis.innerWidth - box.width - 8)),
      top: Math.max(8, Math.min(y, globalThis.innerHeight - box.height - 8)),
    })
  }, [x, y, choosing])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  if (!goal) return null
  const progress = goalProgress(goal, cards)
  const reached = progress.ratio >= 1

  /** Valider = déclarer la cible atteinte : la part manuelle comble l'écart. */
  const validate = async () => {
    onClose()
    if (goal.target > 0) {
      await store.updateGoal(goal.id, {
        manualProgress: Math.max(0, goal.target - progress.fromCards),
      })
    } else {
      // Objectif sans mesure chiffrée : on le rend binaire, 1 sur 1.
      await store.updateGoal(goal.id, { target: 1, manualProgress: 1 })
    }
  }

  /** Déplacer : l'objectif se pose sur la fenêtre désignée, sans changer de période. */
  const move = async (window: { from: string; to: string }) => {
    onClose()
    await store.updateGoal(goal.id, { startsOn: window.from, dueOn: window.to })
  }

  const remove = async () => {
    onClose()
    await store.deleteGoal(goal.id)
  }

  return (
    <>
      {/* Voile transparent : un clic hors du menu le referme. */}
      <div
        className="fixed inset-0 z-40"
        onMouseDown={onClose}
        onContextMenu={(event) => {
          event.preventDefault()
          onClose()
        }}
      />
      <div
        ref={menuRef}
        className="fixed z-50 flex max-h-[70vh] w-60 flex-col gap-1 overflow-y-auto rounded-xl border border-line bg-surface p-2 shadow-xl"
        style={place}
      >
        {moving ? (
          <WindowChoice
            period={goal.period}
            current={goal.startsOn}
            onPick={(window) => void move(window)}
          />
        ) : choosing ? (
          <ListChoice
            onPick={(listId) => {
              onClose()
              void store.createCardForGoal(goal.id, listId)
            }}
          />
        ) : (
          <>
            <Button
              size="sm"
              variant="ghost"
              className="justify-start"
              disabled={reached}
              onClick={() => void validate()}
            >
              ✓ {reached ? 'Déjà atteint' : 'Valider'}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="justify-start"
              title="Créer la tâche qui porte cet objectif : la cocher l'achèvera"
              onClick={() => setChoosing(true)}
            >
              🗂 Convertir en carte
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="justify-start"
              onClick={() => setMoving(true)}
            >
              ⇄ Déplacer…
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className={cx('justify-start', confirmDelete ? 'text-danger' : '')}
              onClick={() => {
                if (confirmDelete) void remove()
                else setConfirmDelete(true)
              }}
            >
              🗑 {confirmDelete ? 'Supprimer pour de bon ?' : 'Supprimer'}
            </Button>
          </>
        )}
      </div>
    </>
  )
}

function GoalEditor({
  goalId,
  creating,
  onClose,
}: {
  goalId: ID
  /** Ajout en attente : un clic hors fiche ne doit pas emporter la saisie. */
  creating: boolean
  /** `saved` vrai quand la fiche se ferme APRÈS une écriture. */
  onClose: (saved?: boolean) => void
}) {
  const store = useStore()
  const goal = store.goals.find((item) => item.id === goalId)
  const [draft, setDraft] = useState<Goal | undefined>(goal)
  /** Version étroite de `setDraft`, pour les enfants qui ont un brouillon sûr. */
  const setGoalDraft = (next: Goal | ((current: Goal) => Goal)) =>
    setDraft((current) => (current ? (typeof next === 'function' ? next(current) : next) : current))
  /**
   * Échéance par défaut = la fin de la fenêtre de période ; la case à cocher
   * révèle un vrai choix de date. État local et non dérivé : cocher la case
   * sans encore changer la date ne doit pas la re-décocher.
   */
  const [precise, setPrecise] = useState(() =>
    goal ? goal.dueOn !== periodWindowAt(goal.period, 0, goal.dueOn).to : false,
  )
  /** Menu « Assigner à… » ouvert (objectif simple uniquement). */
  const [assigning, setAssigning] = useState(false)
  /** Période retenue dans ce menu : reste à désigner la fenêtre. */
  const [assignPeriod, setAssignPeriod] = useState<GoalPeriod | null>(null)
  /** Menu « Déplacer… » ouvert : la fenêtre d'arrivée reste à désigner. */
  const [moving, setMoving] = useState(false)
  /** Menu « Convertir en carte » ouvert : reste à choisir la liste d'accueil. */
  const [converting, setConverting] = useState(false)

  if (!goal || !draft) return null

  const set = <K extends keyof Goal>(key: K, value: Goal[K]) =>
    setDraft({ ...draft, [key]: value })

  const criteria = smartCriteria(draft)
  const isSmart = draft.kind === 'smart'
  const isSteps = draft.kind === 'steps'

  // Les formes simple et multi-étapes n'ont pas de mesure saisie : la cible
  // et l'acquis se déduisent des étapes (ou du tout-ou-rien).
  const persist = async (patch: Partial<Goal> = {}) => {
    await write(patch)
    onClose(true)
  }

  /** Enregistre le brouillon SANS fermer — la promotion en a besoin. */
  const write = async (patch: Partial<Goal> = {}) => {
    const derived: Partial<Goal> = isSmart
      ? {}
      : isSteps
        ? {
            target: draft.steps.length,
            manualProgress: draft.steps.filter((step) => step.done).length,
          }
        : { target: 1, manualProgress: draft.manualProgress > 0 ? 1 : 0 }
    await store.updateGoal(goalId, {
      title: draft.title,
      target: draft.target,
      manualProgress: draft.manualProgress,
      achievable: draft.achievable,
      relevant: draft.relevant,
      startsOn: draft.startsOn,
      dueOn: draft.dueOn,
      steps: draft.steps,
      // Triés à l'enregistrement : l'affichage n'a plus à s'en soucier.
      milestones: [...draft.milestones].sort((a, b) => a.dueOn.localeCompare(b.dueOn)),
      ...derived,
      ...patch,
    })
  }

  const save = () => persist()

  /**
   * Assigner à une autre période : l'objectif change de famille et se pose
   * sur la fenêtre de cette période qui contient son échéance — une date
   * précise est gardée si elle y tombe, sinon la fin de fenêtre prend le
   * relais. Enregistré aussitôt : la fiche se ferme, l'objectif est sur
   * sa nouvelle page.
   */
  const assign = (period: GoalPeriod, window: { from: string; to: string }) =>
    persist({ period, startsOn: window.from, dueOn: window.to })

  /**
   * Convertir en carte : la saisie en cours est d'abord enregistrée — la carte
   * reprend le titre, le « pourquoi » et l'échéance, il ne faut pas qu'elle
   * naisse d'une version périmée. La fiche se ferme ensuite : la tâche
   * apparaît sous l'objectif, dans « tâche(s) rattachée(s) ».
   */
  const convert = async (listId: ID) => {
    await write()
    await store.createCardForGoal(goalId, listId)
    onClose(true)
  }



  return (
    <Modal
      open
      wide
      dismissible={!creating}
      onClose={onClose}
      title="Objectif"
      corner={
        <Pill
          tone="plain"
          style={{
            borderColor: `color-mix(in oklab, ${CATEGORY_COLORS[draft.category]} 45%, transparent)`,
            backgroundColor: `color-mix(in oklab, ${CATEGORY_COLORS[draft.category]} 18%, transparent)`,
          }}
        >
          {GOAL_CATEGORY_LABELS[draft.category]}
        </Pill>
      }
      footer={
        <>
          <div className="mr-auto flex items-center gap-2">
            <div className="relative">
              <Button
                title="Poser cet objectif sur une autre semaine, un autre mois…"
                onClick={() => setMoving(!moving)}
              >
                ⇄ Déplacer…
              </Button>
              {moving ? (
                <>
                  <div className="fixed inset-0 z-10" onMouseDown={() => setMoving(false)} />
                  {/* Vers le HAUT : le bouton est au bord bas de la fiche. */}
                  <div className="absolute bottom-full left-0 z-20 mb-2 flex max-h-[60vh] w-60 flex-col gap-1 overflow-y-auto rounded-xl border border-line bg-surface p-2 shadow-xl">
                    <WindowChoice
                      period={draft.period}
                      current={draft.startsOn}
                      onPick={(window) => {
                        setMoving(false)
                        void persist({ startsOn: window.from, dueOn: window.to })
                      }}
                    />
                  </div>
                </>
              ) : null}
            </div>
            <div className="relative">
              <Button
                title="Créer la tâche qui porte cet objectif : une fois la carte cochée, l'objectif est atteint"
                onClick={() => setConverting(!converting)}
              >
                🗂 Convertir en carte
              </Button>
              {converting ? (
                <>
                  <div className="fixed inset-0 z-10" onMouseDown={() => setConverting(false)} />
                  {/* Vers le HAUT : le bouton est au bord bas de la fiche.
                      Plafonné et défilant : un tableau à dix listes déborderait
                      sinon par le haut de l'écran. */}
                  <div className="absolute bottom-full left-0 z-20 mb-2 flex max-h-[60vh] w-56 flex-col gap-1 overflow-y-auto rounded-xl border border-line bg-surface p-2 shadow-xl">
                    <ListChoice
                      onPick={(listId) => {
                        setConverting(false)
                        void convert(listId)
                      }}
                    />
                  </div>
                </>
              ) : null}
            </div>
            {draft.kind === 'simple' ? (
              <div className="relative">
                <Button
                  title="Placer cet objectif sur une autre période — ex. du mois vers une semaine"
                  onClick={() => {
                    setAssignPeriod(null)
                    setAssigning(!assigning)
                  }}
                >
                  📆 Assigner à…
                </Button>
                {assigning ? (
                  <>
                    <div className="fixed inset-0 z-10" onMouseDown={() => setAssigning(false)} />
                    {/* Ouvert vers le HAUT : le bouton est au bord bas de la fiche. */}
                    <div className="absolute bottom-full left-0 z-20 mb-2 flex max-h-[60vh] w-60 flex-col gap-1 overflow-y-auto rounded-xl border border-line bg-surface p-2 shadow-xl">
                      {assignPeriod ? (
                        <WindowChoice
                          period={assignPeriod}
                          current={draft.startsOn}
                          onPick={(window) => {
                            setAssigning(false)
                            setAssignPeriod(null)
                            void assign(assignPeriod, window)
                          }}
                        />
                      ) : (
                        <>
                          <span className="px-1 pb-1 text-[11px] text-muted">
                            Placer cet objectif sur…
                          </span>
                          {/* La période actuelle reste proposée : changer de
                              semaine sans changer de famille est le cas le plus
                              courant. */}
                          {GOAL_PERIODS.map((period) => (
                            <Button
                              key={period}
                              size="sm"
                              variant="ghost"
                              className="justify-start"
                              onClick={() => setAssignPeriod(period)}
                            >
                              {GOAL_PERIOD_LABELS[period]}
                              {period === draft.period ? (
                                <span className="ml-auto text-[10px] text-muted">actuelle</span>
                              ) : null}
                            </Button>
                          ))}
                        </>
                      )}
                    </div>
                  </>
                ) : null}
              </div>
            ) : null}
          </div>
          {draft.status !== 'archived' ? (
            <Button variant="ghost" onClick={() => void persist({ status: 'archived' })}>
              Archiver
            </Button>
          ) : (
            <Button variant="ghost" onClick={() => void persist({ status: 'active' })}>
              Désarchiver
            </Button>
          )}
          <ConfirmButton
            size="md"
            onConfirm={() => {
              // Supprimé explicitement : la vue n'a plus rien à annuler.
              onClose(true)
              void store.deleteGoal(goalId)
            }}
            confirmLabel="Supprimer pour de bon"
          >
            Supprimer
          </ConfirmButton>
          <Button variant="ghost" onClick={() => onClose()}>
            Annuler
          </Button>
          <Button variant="primary" onClick={() => void save()}>
            Enregistrer
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <Criterion letter="S" name="Spécifique" done={criteria[0].filled}>
          <Field label="Intitulé">
            <TextInput
              autoFocus
              value={draft.title}
              placeholder="Ex. Signer 3 nouveaux restaurants"
              onChange={(event) => set('title', event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || !isSteps) return
                // Focus SYNCHRONE, par le DOM : attendre un rendu React
                // ferait perdre la frappe suivante.
                event.preventDefault()
                document.querySelector<HTMLInputElement>('[data-step-input]')?.focus()
              }}
            />
          </Field>
          {draft.kind === 'simple' ? (
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                className="size-4 accent-[var(--accent)]"
                checked={draft.manualProgress > 0}
                onChange={(event) => set('manualProgress', event.target.checked ? 1 : 0)}
              />
              <span className="text-xs text-muted">Objectif atteint</span>
            </label>
          ) : null}
        </Criterion>

        {isSmart ? (
          <Criterion letter="M" name="Mesurable" done={criteria[1].filled}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Cible">
              <TextInput
                type="number"
                step="any"
                min={0}
                value={draft.target}
                onChange={(event) => set('target', Number(event.target.value) || 0)}
              />
            </Field>
            <Field
              label="Déjà acquis"
              hint="Le reste avance tout seul avec les tâches terminées."
            >
              <TextInput
                type="number"
                step="any"
                min={0}
                value={draft.manualProgress}
                onChange={(event) => set('manualProgress', Number(event.target.value) || 0)}
              />
            </Field>
          </div>
          </Criterion>
        ) : null}

        {isSteps ? (
          <StepsEditor
            draft={draft}
            setDraft={setGoalDraft}
            onPromote={(stepId, period) => {
              void (async () => {
                // Le brouillon doit être en base avant la promotion, qui lit
                // l'étape depuis le store ; puis on reporte l'identifiant
                // rendu dans le brouillon, sinon la sauvegarde l'écraserait.
                await write()
                const created = await store.promoteStep(goalId, stepId, period)
                if (!created) return
                setGoalDraft((current) => ({
                  ...current,
                  steps: current.steps.map((step) =>
                    step.id === stepId ? { ...step, goalId: created.id } : step,
                  ),
                }))
              })()
            }}
            onUnpromote={(stepId) => {
              void (async () => {
                // On délie d'abord — et on l'écrit — puis on supprime l'objectif
                // dérivé : dans cet ordre, aucune synchronisation ne peut
                // retomber sur un lien mort.
                const linked = draft.steps.find((step) => step.id === stepId)?.goalId ?? null
                const steps = draft.steps.map((step) =>
                  step.id === stepId ? { ...step, goalId: null } : step,
                )
                setGoalDraft((current) => ({ ...current, steps }))
                await store.updateGoal(goalId, { steps })
                if (linked) await store.deleteGoal(linked)
              })()
            }}
          />
        ) : null}

        {isSmart ? (
          <Criterion letter="A" name="Atteignable" done={criteria[2].filled}>
          <Field label="Les moyens concrets" hint="Ce qui rend cet objectif réaliste, pas juste souhaitable.">
            <TextArea
              rows={2}
              value={draft.achievable}
              placeholder="Ex. 15 prospects identifiés, 5 rendez-vous déjà pris."
              onChange={(event) => set('achievable', event.target.value)}
            />
          </Field>
          </Criterion>
        ) : null}

        {isSmart ? (
          <Criterion letter="R" name="Pertinent" done={criteria[3].filled}>
          <Field label="Pourquoi cet objectif compte">
            <TextArea
              rows={2}
              value={draft.relevant}
              placeholder="Ex. Seuil à partir duquel le revenu récurrent couvre les charges fixes."
              onChange={(event) => set('relevant', event.target.value)}
            />
          </Field>
          </Criterion>
        ) : null}

        <Criterion letter="T" name="Temporel" done>
          <p className="text-sm">
            Échéance : <strong>{formatFullDay(draft.dueOn)}</strong>
            {precise ? '' : <span className="text-muted"> — fin de la période, par défaut.</span>}
          </p>
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              className="size-4 accent-[var(--accent)]"
              checked={precise}
              onChange={(event) => {
                if (event.target.checked) {
                  setPrecise(true)
                  return
                }
                setPrecise(false)
                // Retour au défaut : la fin de la fenêtre contenant l'échéance.
                set('dueOn', periodWindowAt(draft.period, 0, draft.dueOn).to)
              }}
            />
            <span className="text-xs text-muted">Définir une date précise</span>
          </label>
          {precise ? (
            <DatePicker
              day={draft.dueOn}
              onSelect={(day) => set('dueOn', day)}
              trigger={(toggle) => (
                <Button size="sm" className="self-start" onClick={toggle}>
                  📅 {formatFullDay(draft.dueOn)}
                </Button>
              )}
            />
          ) : null}
        </Criterion>

        {isSmart ? (
          <MilestonesEditor
            goal={draft}
            onChange={(milestones) => setDraft({ ...draft, milestones })}
          />
        ) : null}
      </div>
    </Modal>
  )
}

/** Étapes d'un objectif multi-étapes : l'avancement en découle directement. */
function StepsEditor({
  draft,
  setDraft,
  onPromote,
  onUnpromote,
}: {
  draft: Goal
  setDraft: (goal: Goal) => void
  /** Promeut l'étape en objectif d'une période plus courte. */
  onPromote: (stepId: ID, period: GoalPeriod) => void
  /** Annule le report : délie l'étape et supprime l'objectif dérivé. */
  onUnpromote: (stepId: ID) => void
}) {
  const store = useStore()
  const [text, setText] = useState('')
  /** Étape dont le menu « promouvoir » est ouvert. */
  const [promoting, setPromoting] = useState<ID | null>(null)
  const shorter = SHORTER_PERIODS[draft.period]
  /** Étape en cours de glissement — le brouillon fait office d'aperçu. */
  const [dragId, setDragId] = useState<ID | null>(null)
  const done = draft.steps.filter((step) => step.done).length

  /**
   * Survol pendant un glissement : l'étape se replace dans l'ordre affiché.
   * Mêmes règles que les checklists de carte — on travaille sur l'ordre
   * courant, et l'insertion bascule au MILIEU de la ligne survolée, si bien
   * qu'un survol stable ne produit aucun rendu.
   */
  const hoverStep = (overId: ID, after: boolean) => {
    if (!dragId || dragId === overId) return
    const items = [...draft.steps]
    const from = items.findIndex((step) => step.id === dragId)
    if (from === -1) return
    const [moved] = items.splice(from, 1)
    const over = items.findIndex((step) => step.id === overId)
    if (over === -1) return
    items.splice(over + (after ? 1 : 0), 0, moved)
    const key = (list: typeof items) => list.map((step) => step.id).join(',')
    if (key(items) !== key(draft.steps)) setDraft({ ...draft, steps: items })
  }

  const add = () => {
    const value = text.trim()
    if (!value) return
    setDraft({
      ...draft,
      steps: [...draft.steps, { id: newId(), text: value, done: false, dueOn: null, goalId: null }],
    })
    setText('')
  }

  const patchStep = (id: ID, patch: Partial<Goal['steps'][number]>) =>
    setDraft({
      ...draft,
      steps: draft.steps.map((step) => (step.id === id ? { ...step, ...patch } : step)),
    })

  return (
    <section className="rounded-lg border border-line p-3">
      <div className="mb-2.5 flex items-center gap-2">
        <span className="grid size-6 shrink-0 place-items-center rounded-md bg-surface-2 text-xs">
          ☑
        </span>
        <span className="text-sm font-semibold">Étapes</span>
        <span className="text-xs text-muted tabular-nums">
          {done}/{draft.steps.length}
        </span>
      </div>

      <ul
        className="mb-2 flex flex-col gap-1"
        // Autorise le dépôt dans les interstices ; le replacement est déjà
        // fait par les lignes elles-mêmes.
        onDragOver={(event) => {
          if (!dragId) return
          event.preventDefault()
          event.dataTransfer.dropEffect = 'move'
        }}
        onDrop={(event) => {
          event.preventDefault()
          setDragId(null)
        }}
      >
        {draft.steps.map((step) => (
          <li
            key={step.id}
            draggable
            onDragStart={(event) => {
              // Depuis la case, le texte éditable ou un bouton : pas de
              // glissement, l'élément garde son rôle.
              const origin = event.target as HTMLElement | null
              if (origin?.closest('input, button, textarea, .cursor-text')) {
                event.preventDefault()
                return
              }
              setDragId(step.id)
              event.dataTransfer.effectAllowed = 'move'
            }}
            onDragEnd={() => setDragId(null)}
            onDragOver={(event) => {
              if (!dragId || dragId === step.id) return
              event.preventDefault()
              event.dataTransfer.dropEffect = 'move'
              const box = event.currentTarget.getBoundingClientRect()
              hoverStep(step.id, event.clientY > box.top + box.height / 2)
            }}
            onDrop={(event) => {
              event.preventDefault()
              setDragId(null)
            }}
            className={cx(
              '-mx-1.5 flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-0.5 transition-colors hover:bg-surface-2 active:cursor-grabbing',
              // L'étape traînée est déjà à sa place d'arrivée : elle s'estompe
              // pour rester repérable, aucun liseré n'est nécessaire.
              dragId === step.id && 'bg-accent/10 opacity-60 ring-1 ring-accent/40',
            )}
          >
            {step.goalId ? (
              // Étape reportée : c'est l'objectif dérivé qui la fait avancer.
              // La case n'a plus de sens ici — un témoin, en lecture seule.
              <span
                title="Pilotée par l'objectif issu de cette étape"
                className={cx(
                  'grid size-4 shrink-0 place-items-center rounded-full border text-[9px] leading-none',
                  step.done ? 'border-ok bg-ok text-white' : 'border-accent/60 text-transparent',
                )}
              >
                ✓
              </span>
            ) : (
              <input
                type="checkbox"
                className="size-4 shrink-0 accent-[var(--accent)]"
                checked={step.done}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    steps: draft.steps.map((item) =>
                      item.id === step.id ? { ...item, done: event.target.checked } : item,
                    ),
                  })
                }
              />
            )}
            <InlineEdit
              value={step.text}
              className={cx('min-w-0 flex-1 text-sm', step.done && 'text-muted line-through')}
              onSubmit={(next) => patchStep(step.id, { text: next })}
            />
            {step.dueOn && !step.done && dueTone(step.dueOn) === 'overdue' ? (
              <OverdueBadge title={`Étape dépassée — ${formatFullDay(step.dueOn)}`} />
            ) : null}
            {/* Échéance propre à l'étape : plus c'est daté, plus c'est tenable. */}
            <DatePicker
              day={step.dueOn}
              onSelect={(day) => patchStep(step.id, { dueOn: day })}
              onClear={() => patchStep(step.id, { dueOn: null })}
              trigger={(toggle) => (
                <Button
                  size="sm"
                  title={step.dueOn ? formatFullDay(step.dueOn) : 'Dater cette étape'}
                  className={cx(
                    'shrink-0',
                    // Une étape faite ne crie plus au retard.
                    step.dueOn && !step.done && dueTone(step.dueOn) === 'overdue' && 'text-danger',
                    step.dueOn && !step.done && dueTone(step.dueOn) === 'today' && 'text-warn',
                  )}
                  onClick={toggle}
                >
                  📅{step.dueOn ? ` ${formatDay(step.dueOn)}` : ''}
                </Button>
              )}
            />
            {/* Promotion : l'étape devient un objectif d'une période plus
                courte, et le lien reste vivant dans les deux sens. */}
            {step.goalId ? (
              <div className="relative shrink-0">
                <button
                  type="button"
                  title="Reportée en objectif — cliquer pour annuler le report"
                  onClick={() => setPromoting(promoting === step.id ? null : step.id)}
                  className="rounded-full border border-accent/40 bg-accent/10 px-2 py-0.5 text-[11px] font-medium text-accent transition-colors hover:bg-accent/20"
                >
                  ↗ {GOAL_PERIOD_LABELS[store.goals.find((g) => g.id === step.goalId)?.period ?? 'weekly']}
                </button>
                {promoting === step.id ? (
                  <>
                    <div className="fixed inset-0 z-10" onMouseDown={() => setPromoting(null)} />
                    <div className="absolute top-8 right-0 z-20 flex w-60 flex-col gap-1 rounded-xl border border-line bg-surface p-2 shadow-xl">
                      <span className="px-1 pb-1 text-[11px] text-muted">
                        Cette étape est suivie par un objectif à part. L’annuler supprime cet
                        objectif et rend la case à l’étape.
                      </span>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="justify-start text-danger"
                        onClick={() => {
                          setPromoting(null)
                          onUnpromote(step.id)
                        }}
                      >
                        ✕ Annuler le report
                      </Button>
                    </div>
                  </>
                ) : null}
              </div>
            ) : shorter.length > 0 ? (
              <div className="relative shrink-0">
                <IconButton
                  label="Transformer en objectif plus court"
                  onClick={() => setPromoting(promoting === step.id ? null : step.id)}
                >
                  ↗
                </IconButton>
                {promoting === step.id ? (
                  <>
                    <div className="fixed inset-0 z-10" onMouseDown={() => setPromoting(null)} />
                    <div className="absolute top-8 right-0 z-20 flex w-44 flex-col gap-1 rounded-xl border border-line bg-surface p-2 shadow-xl">
                      <span className="px-1 pb-1 text-[11px] text-muted">
                        En faire un objectif…
                      </span>
                      {shorter.map((period) => (
                        <Button
                          key={period}
                          size="sm"
                          variant="ghost"
                          className="justify-start"
                          onClick={() => {
                            setPromoting(null)
                            onPromote(step.id, period)
                          }}
                        >
                          {GOAL_PERIOD_LABELS[period]}
                        </Button>
                      ))}
                    </div>
                  </>
                ) : null}
              </div>
            ) : null}
            <IconButton
              label="Retirer cette étape"
              onClick={() =>
                setDraft({ ...draft, steps: draft.steps.filter((item) => item.id !== step.id) })
              }
            >
              ✕
            </IconButton>
          </li>
        ))}
      </ul>

      <form
        className="flex gap-1.5"
        onSubmit={(event) => {
          event.preventDefault()
          add()
        }}
      >
        <TextInput
          value={text}
          data-step-input
          placeholder="Ajouter une étape…"
          className="flex-1"
          onChange={(event) => setText(event.target.value)}
        />
        <Button type="submit" size="sm" disabled={!text.trim()}>
          Ajouter
        </Button>
      </form>
    </section>
  )
}

/**
 * Édition des paliers : « au 1er octobre, être à 900 ». Ils décrivent la
 * trajectoire attendue et servent ensuite à juger l'avance ou le retard.
 */
function MilestonesEditor({
  goal,
  onChange,
}: {
  goal: Goal
  onChange: (milestones: Goal['milestones']) => void
}) {
  const sorted = [...goal.milestones].sort((a, b) => a.dueOn.localeCompare(b.dueOn))

  const patch = (id: ID, next: Partial<Goal['milestones'][number]>) =>
    onChange(goal.milestones.map((item) => (item.id === id ? { ...item, ...next } : item)))

  const add = () => {
    // Le nouveau palier se pose à mi-chemin de ce qu'il reste — en date comme
    // en valeur — pour rester DANS la fenêtre de l'objectif. Sans ce calcul,
    // un pas fixe de 30 jours déborde l'échéance dès le deuxième palier.
    const last = sorted[sorted.length - 1]
    const from = last?.dueOn ?? goal.startsOn
    const span = daysBetween(from, goal.dueOn)
    const dueOn = span > 1 ? addDays(from, Math.max(1, Math.round(span / 2))) : addDays(from, 30)
    const previousTarget = last?.target ?? goal.manualProgress
    const suggested = Math.round((previousTarget + goal.target) / 2)
    onChange([...goal.milestones, makeMilestone(suggested, dueOn)])
  }

  return (
    <section className="rounded-lg border border-line p-3">
      <div className="mb-2.5 flex items-center gap-2">
        <span className="grid size-6 shrink-0 place-items-center rounded-md bg-surface-2 text-xs">
          📍
        </span>
        <span className="text-sm font-semibold">Paliers</span>
        <span className="text-xs text-muted">facultatif</span>
      </div>

      <p className="mb-2.5 text-xs text-muted">
        Des jalons datés sur la route de l'objectif — ex. viser 850 au 1<sup>er</sup> septembre,
        900 au 1<sup>er</sup> octobre. Dès qu'un palier existe, c'est lui qui dit si tu es en
        avance ou en retard, à la place du simple temps écoulé.
      </p>

      {sorted.length > 0 ? (
        <ul className="mb-2 flex flex-col gap-1.5">
          {sorted.map((milestone) => {
            const afterDeadline = milestone.dueOn > goal.dueOn
            return (
            <li key={milestone.id} className="flex flex-wrap items-center gap-1.5">
              <DatePicker
                day={milestone.dueOn}
                onSelect={(day) => patch(milestone.id, { dueOn: day })}
                trigger={(toggle) => (
                  <Button
                    size="sm"
                    className={cx(
                      'w-32 justify-start',
                      afterDeadline && 'border-danger text-danger',
                    )}
                    title={afterDeadline ? "Ce palier tombe après l'échéance de l'objectif" : undefined}
                    onClick={toggle}
                  >
                    📅 {formatFullDay(milestone.dueOn)}
                  </Button>
                )}
              />
              <TextInput
                type="number"
                step="any"
                value={milestone.target}
                className="w-24"
                aria-label="Valeur du palier"
                onChange={(event) =>
                  patch(milestone.id, { target: Number(event.target.value) || 0 })
                }
              />
              <span className="text-xs text-muted">{goal.unit}</span>
              <TextInput
                value={milestone.label}
                placeholder="Note (facultatif)"
                className="min-w-32 flex-1"
                onChange={(event) => patch(milestone.id, { label: event.target.value })}
              />
              <IconButton
                label="Retirer ce palier"
                onClick={() =>
                  onChange(goal.milestones.filter((item) => item.id !== milestone.id))
                }
              >
                ✕
              </IconButton>
              {afterDeadline ? (
                <p className="w-full text-xs text-danger">
                  Ce palier tombe après l'échéance de l'objectif ({formatFullDay(goal.dueOn)}).
                </p>
              ) : null}
            </li>
            )
          })}
        </ul>
      ) : null}

      <Button size="sm" onClick={add}>
        + Ajouter un palier
      </Button>
    </section>
  )
}

function Criterion({
  letter,
  name,
  done,
  children,
}: {
  letter: string
  name: string
  done: boolean
  children: ReactNode
}) {
  return (
    <section className="rounded-lg border border-line p-3">
      <div className="mb-2.5 flex items-center gap-2">
        <span
          className={cx(
            'grid size-6 shrink-0 place-items-center rounded-md text-xs font-bold',
            done ? 'bg-ok/20 text-ok' : 'bg-surface-2 text-muted',
          )}
        >
          {letter}
        </span>
        <span className="text-sm font-semibold">{name}</span>
        {done ? <span className="text-xs text-ok">✓ renseigné</span> : null}
      </div>
      <div className="flex flex-col gap-3">{children}</div>
    </section>
  )
}
