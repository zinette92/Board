import { useEffect, useMemo, useRef, useState } from 'react'

import { DatePicker } from '../../components/DatePicker'
import {
  Button,
  ConfirmButton,
  Field,
  Modal,
  Pill,
  Select,
  TextArea,
  TextInput,
  cx,
} from '../../components/ui'
import { makeReminder } from '../../lib/create'
import { addDays, addMonths, daysBetween, formatDay, formatFullDay, today } from '../../lib/dates'
import { notify, permissionState, requestPermission } from '../../lib/notify'
import type { NotifyPermission } from '../../lib/notify'
import { CATEGORY_COLORS, chipStyle, resolveLabelColor } from '../../lib/palette'
import { formatRange, periodPosition, periodWindowAt } from '../../lib/periods'
import {
  WEEKDAYS,
  describeRepeat,
  formatWhen,
  isArchived,
  isValidated,
  leadNoticesOn,
  nextOccurrence,
  occurrencesBetween,
  pendingOccurrences,
  postponePatch,
} from '../../lib/reminders'
import { useStore } from '../../lib/state'
import { GOAL_CATEGORIES, GOAL_CATEGORY_LABELS, RECURRENCE_UNITS } from '../../lib/types'
import type { LeadNotice, Pending } from '../../lib/reminders'
import type { ID, RecurrenceUnit, Reminder, Repeat } from '../../lib/types'

const UNIT_LABELS: Record<RecurrenceUnit, string> = {
  day: 'jour(s)',
  week: 'semaine(s)',
  month: 'mois',
  year: 'an(s)',
}

/** Les cinq formes proposées, dans l'ordre du plus simple au plus précis. */
type RepeatMode = 'once' | 'daily' | 'weekly' | 'weekdays' | 'interval'

const MODE_LABELS: Record<RepeatMode, string> = {
  once: 'Une seule fois',
  daily: 'Tous les jours',
  weekly: 'Toutes les semaines',
  weekdays: 'Certains jours de la semaine',
  interval: 'Tous les X…',
}

function modeOf(repeat: Repeat | null): RepeatMode {
  if (repeat === null) return 'once'
  if (repeat.kind === 'weekdays') return 'weekdays'
  if (repeat.interval === 1 && repeat.unit === 'day') return 'daily'
  if (repeat.interval === 1 && repeat.unit === 'week') return 'weekly'
  return 'interval'
}

function repeatFor(mode: RepeatMode, previous: Repeat | null): Repeat | null {
  switch (mode) {
    case 'once':
      return null
    case 'daily':
      return { kind: 'interval', interval: 1, unit: 'day' }
    case 'weekly':
      return { kind: 'interval', interval: 1, unit: 'week' }
    case 'weekdays':
      return { kind: 'weekdays', days: previous?.kind === 'weekdays' ? previous.days : [1] }
    case 'interval':
      return {
        kind: 'interval',
        interval: previous?.kind === 'interval' ? Math.max(2, previous.interval) : 2,
        unit: previous?.kind === 'interval' ? previous.unit : 'month',
      }
  }
}

/**
 * Rappels : des échéances qui ne vivent que dans le calendrier. Chaque rappel
 * s'édite dans sa propre carte dépliable — titre, note, rythme, jour et heure,
 * étiquette, pré-avis.
 */
type ReminderScope = 'weekly' | 'monthly' | 'all'

/**
 * Rappel en cours de glissement. Hors React : `dataTransfer.getData` est
 * indisponible pendant le survol (dragover), seul le drop y a droit — il faut
 * donc un canal parallèle pour savoir quoi accepter.
 */
let draggingReminderId: ID | null = null

export function RemindersView({
  hasWallpaper,
  boardId,
  onOpenCard,
}: {
  hasWallpaper: boolean
  /** Le tableau où atterrissent les cartes nées d'une échéance. */
  boardId: ID | null
  onOpenCard: (id: ID) => void
}) {
  const store = useStore()
  const [openId, setOpenId] = useState<ID | null>(null)
  /**
   * Rappel en cours de création : un BROUILLON local, absent du store et de la
   * base tant que « Enregistrer » n'a pas été cliqué. Tant qu'il n'est pas
   * créé, il n'existe pas — ni notification, ni pastille, ni « À valider ».
   */
  const [draft, setDraft] = useState<Reminder | null>(null)
  const creating = draft !== null
  /** Section « Archives » dépliée, tout en bas. */
  const [archivesOpen, setArchivesOpen] = useState(false)
  const archivesRef = useRef<HTMLDivElement>(null)
  // Dépliée, la section vient se placer sous les yeux : elle est en bas de page.
  useEffect(() => {
    if (archivesOpen) archivesRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }, [archivesOpen])
  /** Menu contextuel (clic droit sur une ligne) : quel rappel, où. */
  const [menu, setMenu] = useState<{ reminderId: ID; x: number; y: number } | null>(null)
  /** Rappel en cours de glissement (état : les cibles se re-rendent). */
  const [draggingId, setDraggingId] = useState<ID | null>(null)
  /** Domaine survolé pendant un glissement, pour l'accentuer. */
  const [hoverCat, setHoverCat] = useState<Reminder['domain'] | null>(null)
  const [scope, setScope] = useState<ReminderScope>(() => {
    const saved = localStorage.getItem('perso-board:reminders-scope')
    return saved === 'weekly' || saved === 'monthly' || saved === 'all'
      ? saved
      : 'monthly'
  })

  useEffect(() => {
    localStorage.setItem('perso-board:reminders-scope', scope)
  }, [scope])

  /** Décalage de fenêtre : 0 = période en cours, négatif = historique. */
  const [offset, setOffset] = useState(0)
  useEffect(() => {
    setOffset(0)
  }, [scope])

  /** null en mode « Tous » : la liste n'est alors pas fenêtrée. */
  const window = scope === 'all' ? null : periodWindowAt(scope, offset)

  /* Les flèches ← → feuillettent, comme aux Objectifs — jamais pendant une
     saisie ni quand une fiche est ouverte. */
  useEffect(() => {
    if (scope === 'all') return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      if (event.ctrlKey || event.metaKey || event.altKey) return
      if (openId || creating) return
      const target = event.target as HTMLElement | null
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
      setOffset((current) => current + (event.key === 'ArrowRight' ? 1 : -1))
      event.preventDefault()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [scope, openId, creating])

  const day = today()
  const pending = useMemo(() => pendingOccurrences(store.reminders, day), [store.reminders, day])
  const notices = useMemo(() => leadNoticesOn(store.reminders, day), [store.reminders, day])

  /**
   * Archivés : jamais mêlés aux listes, quelle que soit la vue — on les
   * consulte depuis la section du bas, du plus récent au plus ancien.
   */
  const archived = useMemo(
    () =>
      store.reminders
        .filter((reminder) => isArchived(reminder, day))
        .sort((a, b) => b.startsOn.localeCompare(a.startsOn)),
    [store.reminders, day],
  )

  const sorted = useMemo(() => {
    // Un rappel unique échu mais pas encore validé se range à sa date
    // d'origine : il remonte en tête au lieu de tomber en fin de liste.
    const rank = (reminder: Reminder) =>
      nextOccurrence(reminder, day) ??
      (reminder.repeat === null && reminder.active ? reminder.startsOn : '9999-12-31')
    const live = store.reminders.filter((reminder) => !isArchived(reminder, day))
    return live.sort((a, b) => {
      if (a.active !== b.active) return a.active ? -1 : 1
      return rank(a).localeCompare(rank(b))
    })
  }, [store.reminders, day])

  /**
   * Fenêtré : les rappels ayant au moins une occurrence dans la fenêtre,
   * triés par leur première occurrence dedans. « Tous » : tout.
   */
  const filtered = useMemo(() => {
    if (window) {
      return sorted
        .map((reminder) => ({
          reminder,
          on: occurrencesBetween(reminder, window.from, window.to)[0] ?? null,
        }))
        .filter((entry): entry is { reminder: Reminder; on: string } => entry.on !== null)
        .sort((a, b) => a.on.localeCompare(b.on))
    }
    return sorted.map((reminder) => ({ reminder, on: null as string | null }))
  }, [window, sorted])

  /** Rangés par domaine — les trois mêmes sections que les Objectifs. */
  const byDomain = useMemo(() => {
    const map = new Map<Reminder['domain'], typeof filtered>()
    for (const category of GOAL_CATEGORIES) map.set(category, [])
    for (const entry of filtered) map.get(entry.reminder.domain)?.push(entry)
    return map
  }, [filtered])

  /** « + » d'un domaine : la fiche s'ouvre sur un brouillon — rien n'est écrit. */
  const create = (category: Reminder['domain']) =>
    setDraft({ ...makeReminder(), domain: category })

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-3 pt-3 pb-6">
      <div
        className={cx(
          'mx-auto flex max-w-3xl flex-col gap-3',
          // Panneau OPAQUE aux couleurs du thème — même rendu qu'en plein écran,
          // posé sur la photo. Le verre sombre a été essayé et refusé.
          hasWallpaper && 'rounded-2xl border border-line bg-bg p-4 shadow-lg',
        )}
      >
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="mr-auto text-lg font-semibold">Rappels</h2>

          <div className="flex rounded-lg border border-line p-0.5">
            {(
              [
                ['weekly', 'Semaine'],
                ['monthly', 'Mois'],
                ['all', 'Tous'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setScope(value)}
                className={cx(
                  'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                  scope === value ? 'bg-accent text-accent-ink' : 'text-muted hover:text-ink',
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {window ? (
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
        ) : null}

        <PendingPanel
          pending={pending}
          notices={notices}
          boardId={boardId}
          onOpenCard={onOpenCard}
        />

        {GOAL_CATEGORIES.map((category) => {
          const entries = byDomain.get(category) ?? []
          return (
            <section
              key={category}
              className={cx(
                'flex flex-col gap-2 rounded-xl outline-offset-4 transition-all',
                // Pendant un glissement, chaque domaine annonce qu'il accepte.
                draggingId && 'outline-2 outline-dashed outline-accent/50',
                draggingId && hoverCat === category && 'bg-accent/5',
              )}
              // Déposer une ligne sur la section la reclasse dans ce domaine.
              onDragOver={(event) => {
                if (!draggingReminderId) return
                event.preventDefault()
                event.dataTransfer.dropEffect = 'move'
                if (hoverCat !== category) setHoverCat(category)
              }}
              onDragLeave={(event) => {
                if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
                setHoverCat((current) => (current === category ? null : current))
              }}
              onDrop={(event) => {
                if (!draggingReminderId) return
                event.preventDefault()
                void store.updateReminder(draggingReminderId, { domain: category })
                draggingReminderId = null
                setDraggingId(null)
                setHoverCat(null)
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
                <span className="text-xs text-muted tabular-nums">{entries.length}</span>
                <Button
                  size="sm"
                  variant="ghost"
                  className="ml-auto"
                  onClick={() => create(category)}
                >
                  + Rappel
                </Button>
              </div>
              {entries.length === 0 ? (
                <p className="rounded-xl border border-dashed border-line p-4 text-center text-xs text-muted">
                  Aucun rappel{window ? ' sur cette période' : ''} en{' '}
                  {GOAL_CATEGORY_LABELS[category]}.
                </p>
              ) : (
                <ul className="flex flex-col gap-1.5">
                  {entries.map(({ reminder, on }) => (
                    <ReminderCard
                      key={reminder.id}
                      reminder={reminder}
                      showOn={on}
                      open={openId === reminder.id}
                      onToggle={() => setOpenId(openId === reminder.id ? null : reminder.id)}
                      onDone={() => setOpenId(null)}
                      onMenu={(x, y) => setMenu({ reminderId: reminder.id, x, y })}
                      dragging={draggingId === reminder.id}
                      onDragChange={(id) => {
                        draggingReminderId = id
                        setDraggingId(id)
                        if (id === null) setHoverCat(null)
                      }}
                    />
                  ))}
                </ul>
              )}
            </section>
          )
        })}

        {window ? (
          <div className="flex items-center justify-center gap-2 pt-1">
            <button
              type="button"
              aria-label="Période précédente"
              onClick={() => setOffset(offset - 1)}
              className="px-1 text-sm text-muted transition-colors hover:text-ink"
            >
              ‹
            </button>
            <button
              type="button"
              title="Revenir à la période en cours"
              onClick={() => setOffset(0)}
              className="text-xs text-muted tabular-nums transition-colors hover:text-ink"
            >
              {periodPosition(scope === 'weekly' ? 'weekly' : 'monthly', window.from)}
            </button>
            <button
              type="button"
              aria-label="Période suivante"
              onClick={() => setOffset(offset + 1)}
              className="px-1 text-sm text-muted transition-colors hover:text-ink"
            >
              ›
            </button>
          </div>
        ) : null}

        {menu ? (
          <ReminderContextMenu
            reminderId={menu.reminderId}
            x={menu.x}
            y={menu.y}
            onClose={() => setMenu(null)}
          />
        ) : null}

        {/* Archives : les rappels uniques dont l'affaire est close. Jamais
            mêlés aux listes du dessus — on y accède d'ici, à la demande. */}
        <div ref={archivesRef} className="flex flex-col gap-2">
          <button
            type="button"
            aria-expanded={archivesOpen}
            onClick={() => setArchivesOpen(!archivesOpen)}
            className="flex items-center gap-1.5 self-start rounded-md py-0.5 text-xs font-medium text-muted transition-colors hover:text-ink"
          >
            <span aria-hidden>🗄</span>
            Archives
            <span className="tabular-nums">{archived.length}</span>
            <span aria-hidden>{archivesOpen ? '▾' : '▸'}</span>
          </button>
          {archivesOpen ? (
            archived.length === 0 ? (
              <p className="rounded-xl border border-dashed border-line p-4 text-center text-xs text-muted">
                Aucun rappel archivé — un rappel unique s'archive dès qu'il est validé.
              </p>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {archived.map((reminder) => (
                  <ReminderCard
                    key={reminder.id}
                    reminder={reminder}
                    showOn={null}
                    archived
                    open={openId === reminder.id}
                    onToggle={() => setOpenId(openId === reminder.id ? null : reminder.id)}
                    onDone={() => setOpenId(null)}
                    onMenu={(x, y) => setMenu({ reminderId: reminder.id, x, y })}
                    dragging={false}
                    onDragChange={() => {}}
                  />
                ))}
              </ul>
            )
          ) : null}
        </div>

        {draft ? (
          <ReminderEditor
            reminder={draft}
            creating
            set={(patch) => setDraft((current) => (current ? { ...current, ...patch } : current))}
            onClose={() => setDraft(null)}
            onDone={async () => {
              // La fiche ne se ferme que si l'écriture a réussi : sinon la
              // saisie disparaîtrait derrière le bandeau d'erreur.
              if (await store.createReminder(draft)) setDraft(null)
            }}
          />
        ) : null}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------- À valider */

/**
 * Clic droit sur une ligne de rappel : valider l'échéance en attente (ou la
 * prochaine), mettre en pause, supprimer — sans ouvrir la fiche.
 */
function ReminderContextMenu({
  reminderId,
  x,
  y,
  onClose,
}: {
  reminderId: ID
  x: number
  y: number
  onClose: () => void
}) {
  const store = useStore()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const reminder = store.reminders.find((item) => item.id === reminderId)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  if (!reminder) return null
  // L'échéance à valider : d'abord celle qui attend, sinon la prochaine.
  const pending = pendingOccurrences([reminder], today())[0]?.on ?? null
  const target = pending ?? nextOccurrence(reminder, today())
  const archived = isArchived(reminder)
  // Rétablir = retirer la validation. Sans effet sur un rappel archivé par
  // l'âge : celui-là ne revient qu'en recevant une nouvelle date, dans sa fiche.
  const restorable =
    archived &&
    !isArchived({ ...reminder, doneOn: reminder.doneOn.filter((on) => on !== reminder.startsOn) })

  return (
    <>
      <div
        className="fixed inset-0 z-40"
        onMouseDown={onClose}
        onContextMenu={(event) => {
          event.preventDefault()
          onClose()
        }}
      />
      <div
        className="fixed z-50 flex w-52 flex-col gap-1 rounded-xl border border-line bg-surface p-2 shadow-xl"
        style={{
          left: Math.min(x, globalThis.innerWidth - 220),
          top: Math.min(y, globalThis.innerHeight - 150),
        }}
      >
        {archived ? (
          <Button
            size="sm"
            variant="ghost"
            className="justify-start"
            disabled={!restorable}
            title={
              restorable
                ? 'Retirer la validation : le rappel quitte les archives'
                : 'Trop ancien pour être rétabli tel quel : ouvre-le et donne-lui une nouvelle date'
            }
            onClick={() => {
              onClose()
              void store.setReminderDone(reminder.id, reminder.startsOn, false)
            }}
          >
            ↺ Rétablir
          </Button>
        ) : (
          <>
            <Button
              size="sm"
              variant="ghost"
              className="justify-start"
              disabled={target === null}
              title={target ? `Valider l'échéance du ${formatFullDay(target)}` : 'Aucune échéance'}
              onClick={() => {
                onClose()
                if (target) void store.setReminderDone(reminder.id, target, true)
              }}
            >
              ✓ Valider{target ? ` (${formatDay(target)})` : ''}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="justify-start"
              onClick={() => {
                onClose()
                void store.updateReminder(reminder.id, { active: !reminder.active })
              }}
            >
              {reminder.active ? '⏸ Mettre en pause' : '▶ Réactiver'}
            </Button>
          </>
        )}
        <Button
          size="sm"
          variant="ghost"
          className={cx('justify-start', confirmDelete && 'text-danger')}
          onClick={() => {
            if (confirmDelete) {
              onClose()
              void store.deleteReminder(reminder.id)
            } else setConfirmDelete(true)
          }}
        >
          🗑 {confirmDelete ? 'Supprimer pour de bon ?' : 'Supprimer'}
        </Button>
      </div>
    </>
  )
}

/**
 * Chaque échéance arrivée à terme attend sa propre validation. Une occurrence
 * oubliée reste dans la liste pendant que les suivantes s'y ajoutent — d'où
 * une ligne par occurrence, et non une ligne par rappel.
 */
function PendingPanel({
  pending,
  notices,
  boardId,
  onOpenCard,
}: {
  pending: Pending[]
  notices: LeadNotice[]
  boardId: ID | null
  onOpenCard: (id: ID) => void
}) {
  const store = useStore()
  const day = today()
  if (pending.length === 0 && notices.length === 0) return null


  return (
    <div className="flex flex-col gap-3">
      {pending.length > 0 ? (
        <div className="rounded-xl border border-warn/40 bg-warn/10 p-3">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold tracking-wide text-muted uppercase">
              À valider
            </span>
            <Pill tone="warn">{pending.length}</Pill>
            {pending.length > 3 ? (
              <ConfirmButton
                className="ml-auto"
                confirmLabel={`Valider les ${pending.length} ?`}
                onConfirm={() => {
                  for (const item of pending) {
                    void store.setReminderDone(item.reminder.id, item.on, true)
                  }
                }}
              >
                Tout valider
              </ConfirmButton>
            ) : null}
          </div>
          <ul className="flex flex-col gap-1.5">
            {pending.map((item) => {
              const late = item.on < day
              // La carte déjà née de cette échéance, s'il y en a une.
              const born = store.cards.find(
                (card) =>
                  card.reminderId === item.reminder.id &&
                  card.reminderOn === item.on &&
                  card.archivedAt === null,
              )
              const labels = store.labels.filter((label) =>
                item.reminder.labelIds.includes(label.id),
              )
              return (
                <li
                  key={`${item.reminder.id}-${item.on}`}
                  className="flex flex-wrap items-center gap-2"
                >
                  {/* Un rappel dit « c'est aujourd'hui », pas « voilà le
                      travail » : le « + » en fait une carte en tête de TODAY.
                      Une fois faite, le bouton ouvre la carte au lieu d'en
                      créer une seconde. */}
                  {born ? (
                    <button
                      type="button"
                      onClick={() => onOpenCard(born.id)}
                      title={`Déjà une carte dans TODAY — ouvrir « ${born.title} »`}
                      aria-label="Ouvrir la carte"
                      className="grid size-5 shrink-0 place-items-center rounded-md border border-accent/50 bg-accent/10 text-[11px] leading-none text-accent transition-colors hover:bg-accent/20"
                    >
                      ↗
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={!boardId}
                      onClick={() => {
                        if (boardId) {
                          void store.createCardFromReminder(boardId, item.reminder.id, item.on)
                        }
                      }}
                      title="En faire une carte, en tête de TODAY"
                      aria-label="Transformer en carte"
                      className="grid size-5 shrink-0 place-items-center rounded-md border border-line bg-surface text-xs leading-none text-muted transition-colors hover:border-accent hover:text-accent disabled:opacity-40"
                    >
                      +
                    </button>
                  )}
                  {/* L'étiquette — Digital Food, VCN… — et non le domaine : la
                      sous-section dit de quelle affaire il s'agit, « Business »
                      est trop large pour renseigner. */}
                  {labels.map((label) => (
                    <span
                      key={label.id}
                      className="shrink-0 rounded border px-1.5 py-px text-[11px] leading-tight font-medium"
                      style={chipStyle(label.color)}
                    >
                      {label.name}
                    </span>
                  ))}
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">
                    {item.reminder.title}
                  </span>
                  {item.reminder.note ? (
                    <span className="hidden max-w-48 truncate text-xs text-muted sm:block">
                      {item.reminder.note}
                    </span>
                  ) : null}
                  <span className={cx('shrink-0 text-xs', late ? 'font-medium text-danger' : 'text-muted')}>
                    {formatWhen(item.on, item.reminder.at)}
                  </span>
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => store.setReminderDone(item.reminder.id, item.on, true)}
                  >
                    ✓ Valider
                  </Button>
                  <PostponeButton reminder={item.reminder} on={item.on} />
                </li>
              )
            })}
          </ul>
        </div>
      ) : null}

      {notices.length > 0 ? (
        <div className="rounded-xl border border-accent/40 bg-accent/10 p-3">
          <span className="mb-2 block text-xs font-semibold tracking-wide text-muted uppercase">
            Notifications
          </span>
          <ul className="flex flex-col gap-1.5">
            {notices.map((notice) => (
              <li
                key={`${notice.reminder.id}-${notice.on}`}
                className="flex flex-wrap items-center gap-2"
              >
                <Pill tone="accent">dans {notice.reminder.leadDays} j</Pill>
                <span className="min-w-0 flex-1 truncate text-sm font-medium">
                  {notice.reminder.title}
                </span>
                <span className="text-xs text-muted">
                  échéance {formatWhen(notice.on, notice.reminder.at)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}

/* ------------------------------------------------------------ Notifications */

export function NotificationSwitch() {
  const [state, setState] = useState<NotifyPermission>(permissionState)

  if (state === 'unsupported') return null
  if (state === 'granted') {
    return (
      <Pill tone="ok" title="Uniquement lorsque l'application est ouverte">
        🔔 notifications actives
      </Pill>
    )
  }
  if (state === 'denied') {
    return (
      <Pill tone="muted" title="À réautoriser dans les réglages du navigateur">
        🔕 notifications bloquées
      </Pill>
    )
  }
  return (
    <Button
      size="sm"
      onClick={async () => setState(await requestPermission())}
      title="Les notifications système n'apparaissent que si l'application est ouverte"
    >
      🔔 Activer les notifications
    </Button>
  )
}

/**
 * Émet les notifications système du jour, une seule fois par rappel et par
 * jour. Branché sur l'application entière pour être actif quel que soit
 * l'onglet affiché. `day` vient de `useToday` : au passage de minuit, l'effet
 * rejoue et annonce les échéances du nouveau jour sans attendre un rechargement.
 */
export function useReminderNotifications(day: string) {
  const store = useStore()
  const { reminders, ready, updateReminder } = store

  useEffect(() => {
    if (!ready || permissionState() !== 'granted') return
    const seen = new Set<string>()
    // Une seule bulle par rappel et par jour, échéance du jour d'abord.
    for (const item of pendingOccurrences(reminders, day)) {
      if (item.reminder.notifiedOn === day || seen.has(item.reminder.id)) continue
      const note = item.reminder.note ? ` — ${item.reminder.note}` : ''
      const body = `${formatWhen(item.on, item.reminder.at)} — à valider${note}`
      if (notify(item.reminder.title, body, `${item.reminder.id}-${day}`)) {
        seen.add(item.reminder.id)
        void updateReminder(item.reminder.id, { notifiedOn: day })
      }
    }
    for (const notice of leadNoticesOn(reminders, day)) {
      if (notice.reminder.notifiedOn === day || seen.has(notice.reminder.id)) continue
      const body = `Dans ${notice.reminder.leadDays} jour(s) — ${formatWhen(notice.on, notice.reminder.at)}`
      if (notify(notice.reminder.title, body, `${notice.reminder.id}-${day}-lead`)) {
        seen.add(notice.reminder.id)
        void updateReminder(notice.reminder.id, { notifiedOn: day })
      }
    }
  }, [ready, reminders, updateReminder, day])
}

/* ----------------------------------------------------------- Carte de rappel */

/**
 * La date d'un rappel, dans un cadre qui se colore à l'approche :
 * jaune à 30 jours, orange à 7, rouge à 2 — et rouge aussi une fois passée,
 * tant qu'elle n'a pas été validée. Au-delà de 30 jours, neutre. `done` :
 * l'échéance est validée, il n'y a plus rien à signaler — neutre et estompé,
 * quelle que soit la date.
 */
function DueChip({ on, at, done = false }: { on: string; at: string; done?: boolean }) {
  const left = daysBetween(today(), on)
  const color = done
    ? null
    : left <= 2
      ? 'var(--danger)'
      : left <= 7
        ? 'var(--warn)'
        : left <= 30
          ? '#eab308'
          : null
  return (
    <span
      title={
        done
          ? 'Validée'
          : left < 0
            ? `Dépassée depuis ${-left} j`
            : left === 0
              ? 'Aujourd’hui'
              : `Dans ${left} j`
      }
      className={cx(
        'rounded border px-1.5 py-px text-[11px] font-medium tabular-nums',
        done ? 'text-muted' : left <= 2 ? 'text-danger' : left <= 7 ? 'text-warn' : 'text-ink',
      )}
      style={
        color
          ? {
              backgroundColor: `color-mix(in oklab, ${color} 18%, transparent)`,
              borderColor: `color-mix(in oklab, ${color} 55%, transparent)`,
            }
          : { backgroundColor: 'var(--surface-2)', borderColor: 'var(--border)' }
      }
    >
      {formatWhen(on, at)}
    </span>
  )
}

function ReminderCard({
  reminder,
  showOn,
  archived = false,
  open,
  onToggle,
  onDone,
  onMenu,
  dragging,
  onDragChange,
}: {
  reminder: Reminder
  /** Occurrence à afficher (vue fenêtrée) ; null = la prochaine en absolu. */
  showOn: string | null
  /** Ligne de la section « Archives » : date neutre, domaine rappelé, pas de glisser. */
  archived?: boolean
  open: boolean
  /** Ouvre la fiche, ou la referme. */
  onToggle: () => void
  /** « Terminé » : la fiche se ferme. */
  onDone: () => void
  onMenu: (x: number, y: number) => void
  /** Vraie pour la ligne en cours de glissement : elle s'estompe sur place. */
  dragging: boolean
  onDragChange: (id: ID | null) => void
}) {
  const store = useStore()
  const [noteOpen, setNoteOpen] = useState(false)
  const next = nextOccurrence(reminder, today())
  const waiting = pendingOccurrences([reminder], today()).length
  const labels = store.labels.filter((label) => reminder.labelIds.includes(label.id))
  // Date affichée : l'occurrence de la fenêtre, sinon la prochaine — et pour un
  // rappel unique échu (archivé, ou encore à valider), sa date d'origine.
  const on = showOn ?? next ?? (reminder.repeat === null ? reminder.startsOn : null)

  const hasNote = reminder.note.trim().length > 0

  return (
    <li
      draggable={!archived}
      onDragStart={(event) => {
        onDragChange(reminder.id)
        event.dataTransfer.effectAllowed = 'move'
      }}
      onDragEnd={() => onDragChange(null)}
      onContextMenu={(event) => {
        event.preventDefault()
        onMenu(event.clientX, event.clientY)
      }}
      className={cx(
        'rounded-xl border bg-surface shadow-sm transition-all',
        open ? 'border-accent' : 'border-line',
        !reminder.active && 'opacity-60',
        // Aperçu transparent : la source reste visible mais s'efface.
        dragging && 'opacity-40',
      )}
    >
      <div
        className="flex cursor-pointer flex-wrap items-center gap-2 px-3 py-2 transition-colors hover:bg-surface-2/40"
        onClick={onToggle}
      >
        {/* Puce à la couleur de l'étiquette — creuse quand il n'y en a pas.
            Le survol en donne le nom ; la zone sensible est plus large que la
            puce elle-même, sinon 8 px sont trop durs à viser. */}
        <span
          title={labels[0] ? labels[0].name : 'Sans étiquette'}
          aria-label={labels[0] ? `Étiquette : ${labels[0].name}` : 'Sans étiquette'}
          className="grid size-4 shrink-0 cursor-help place-items-center"
        >
          <span
            aria-hidden
            className={cx('size-2 rounded-full', !labels[0] && 'border border-line')}
            style={labels[0] ? { backgroundColor: resolveLabelColor(labels[0].color) } : undefined}
          />
        </span>
        <span className="min-w-0 flex-1 truncate text-left text-sm font-medium">
          {reminder.title || <span className="text-muted">Sans titre</span>}
        </span>

        {waiting > 0 ? (
          <Pill tone="warn">
            {waiting} à valider
          </Pill>
        ) : null}

        {!reminder.active && !archived ? (
          <Pill tone="muted">en pause</Pill>
        ) : on ? (
          <DueChip on={on} at={reminder.at} done={archived || isValidated(reminder, on)} />
        ) : (
          <Pill tone="muted">aucune date</Pill>
        )}

        {/* Périodicité tout à droite, demande explicite du user. Aux archives
            tout est « une seule fois » : on y rappelle plutôt le domaine, que
            la liste à plat ne montre plus. */}
        <span className="shrink-0 text-xs text-muted">
          {archived ? GOAL_CATEGORY_LABELS[reminder.domain] : describeRepeat(reminder.repeat)}
        </span>

        {/* Une note existe : le chevron, à droite, la déplie sous la ligne. */}
        {hasNote ? (
          <button
            type="button"
            aria-label={noteOpen ? 'Replier la note' : 'Déplier la note'}
            title={noteOpen ? 'Replier la note' : 'Déplier la note'}
            onClick={(event) => {
              event.stopPropagation()
              setNoteOpen(!noteOpen)
            }}
            className="shrink-0 text-xs text-muted transition-colors hover:text-accent"
          >
            {noteOpen ? '▾' : '▸'}
          </button>
        ) : null}
      </div>

      {hasNote && noteOpen ? (
        <p className="border-t border-line px-3 py-2 text-sm whitespace-pre-wrap text-muted">
          {reminder.note}
        </p>
      ) : null}

      {open ? (
        <ReminderEditor
          reminder={reminder}
          creating={false}
          set={(patch) => store.updateReminder(reminder.id, patch)}
          onClose={onToggle}
          onDone={onDone}
          onDelete={() => {
            // Fermer AVANT de supprimer : la fiche perdrait sa source.
            onDone()
            void store.deleteReminder(reminder.id)
          }}
        />
      ) : null}
    </li>
  )
}

/* ---------------------------------------------------------- Fiche de rappel */

/**
 * La fiche d'un rappel. Deux emplois, un seul formulaire :
 *  - rappel EXISTANT : chaque champ s'enregistre aussitôt (`set` écrit en
 *    base), « Terminé » ne fait que fermer ;
 *  - CRÉATION : `reminder` est un brouillon local et `set` ne touche que lui.
 *    Seul « Enregistrer » le fait exister ; fermer autrement l'abandonne, sans
 *    qu'il ait jamais rien déclenché.
 */
function ReminderEditor({
  reminder,
  set,
  creating,
  onClose,
  onDone,
  onDelete,
}: {
  reminder: Reminder
  set: (patch: Partial<Reminder>) => void
  creating: boolean
  /** Fermer sans valider : la croix, Échap — et le clic hors fiche, hors création. */
  onClose: () => void
  /** « Terminé » (rappel existant) ou « Enregistrer » (création). */
  onDone: () => void
  /** Absent en création : il n'y a encore rien à supprimer. */
  onDelete?: () => void
}) {
  const store = useStore()
  const next = nextOccurrence(reminder, today())
  const mode = modeOf(reminder.repeat)
  // Étiquette supprimée depuis : la référence reste sur le rappel (décision
  // volontaire, voir hasOrphanLabel) mais ne résout plus vers rien — elle
  // s'affiche donc comme « Autre » plutôt que de disparaître silencieusement.
  const orphanIds = reminder.labelIds.filter((id) => !store.labels.some((label) => label.id === id))
  const titled = reminder.title.trim().length > 0

  return (
    <Modal
      open
      onClose={onClose}
      // En création, un clic hors fiche ne doit pas emporter la saisie.
      dismissible={!creating}
      wide
      title={reminder.title.trim() || (creating ? 'Nouveau rappel' : 'Rappel sans titre')}
      footer={
        <>
          <span className="mr-auto text-xs text-muted">
            {next
              ? `Prochaine échéance : ${formatWhen(next, reminder.at)}`
              : 'Aucune échéance à venir.'}
            {reminder.leadDays > 0 && next
              ? ` · notification le ${formatFullDay(addDays(next, -reminder.leadDays))}`
              : ''}
          </span>
          {creating ? (
            <>
              <Button variant="ghost" onClick={onClose}>
                Annuler
              </Button>
              <Button
                variant="primary"
                disabled={!titled}
                title={titled ? undefined : 'Donne d’abord un titre au rappel'}
                onClick={onDone}
              >
                Enregistrer
              </Button>
            </>
          ) : (
            <>
              {onDelete ? (
                <ConfirmButton confirmLabel="Supprimer pour de bon" onConfirm={onDelete}>
                  Supprimer
                </ConfirmButton>
              ) : null}
              <Button variant="primary" onClick={onDone}>
                Terminé
              </Button>
            </>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {/* --------------------------------------------------- Étiquettes */}
        <div>
          <span className="mb-1 block text-xs font-semibold tracking-wide text-muted uppercase">
            Étiquette
          </span>
          {store.labels.length === 0 && orphanIds.length === 0 ? (
            <p className="text-xs text-muted">Crée des étiquettes dans les réglages ⚙.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {store.labels.map((label) => {
                const on = reminder.labelIds.includes(label.id)
                return (
                  <button
                    key={label.id}
                    type="button"
                    // Une seule étiquette par rappel : choisir remplace,
                    // re-cliquer retire.
                    onClick={() => set({ labelIds: on ? [] : [label.id] })}
                    className={cx(
                      'rounded border px-2 py-0.5 text-xs font-medium transition-opacity',
                      on ? 'ring-1 ring-accent' : 'opacity-60 hover:opacity-100',
                    )}
                    style={chipStyle(label.color)}
                  >
                    {on ? '✓ ' : ''}
                    {label.name}
                  </button>
                )
              })}
              {/* Étiquette(s) supprimée(s) des réglages depuis : la référence
                  reste sur ce rappel jusqu'à détachement explicite — voir
                  hasOrphanLabel plus haut. */}
              {orphanIds.length > 0 ? (
                <button
                  type="button"
                  title="Cette étiquette a été supprimée des réglages : détacher la référence"
                  onClick={() =>
                    set({
                      labelIds: reminder.labelIds.filter((id) => !orphanIds.includes(id)),
                    })
                  }
                  className="rounded border border-dashed px-2 py-0.5 text-xs font-medium text-muted hover:text-ink"
                >
                  ✕ Autre (détacher)
                </button>
              ) : null}
            </div>
          )}
        </div>

        <Field label="Titre">
          <TextInput
            value={reminder.title}
            placeholder="Ex. Déclaration d'impôts"
            onChange={(event) => set({ title: event.target.value })}
          />
        </Field>

        <Field label="Note" hint="Précision, lien, numéro de dossier…">
          <TextArea
            rows={2}
            value={reminder.note}
            onChange={(event) => set({ note: event.target.value })}
          />
        </Field>

        <Field label="Domaine">
          <Select
            value={reminder.domain}
            onChange={(event) => set({ domain: event.target.value as Reminder['domain'] })}
          >
            {GOAL_CATEGORIES.map((category) => (
              <option key={category} value={category}>
                {GOAL_CATEGORY_LABELS[category]}
              </option>
            ))}
          </Select>
        </Field>

        {/* ------------------------------------------------------ Rythme */}
        <div className="rounded-lg border border-line p-3">
          <span className="mb-2 block text-xs font-semibold tracking-wide text-muted uppercase">
            Rythme
          </span>
          <Select
            value={mode}
            aria-label="Type de rappel"
            onChange={(event) =>
              set({ repeat: repeatFor(event.target.value as RepeatMode, reminder.repeat) })
            }
          >
            {(Object.keys(MODE_LABELS) as RepeatMode[]).map((key) => (
              <option key={key} value={key}>
                {MODE_LABELS[key]}
              </option>
            ))}
          </Select>

          {mode === 'weekdays' && reminder.repeat?.kind === 'weekdays' ? (
            <div className="mt-2 flex flex-wrap gap-1">
              {WEEKDAYS.map((weekday) => {
                const on = reminder.repeat?.kind === 'weekdays' && reminder.repeat.days.includes(weekday.value)
                return (
                  <button
                    key={weekday.value}
                    type="button"
                    title={weekday.label}
                    onClick={() => {
                      if (reminder.repeat?.kind !== 'weekdays') return
                      const days = on
                        ? reminder.repeat.days.filter((value) => value !== weekday.value)
                        : [...reminder.repeat.days, weekday.value]
                      set({ repeat: { kind: 'weekdays', days } })
                    }}
                    className={cx(
                      'size-8 rounded-lg border text-xs font-semibold transition-colors',
                      on
                        ? 'border-accent bg-accent text-accent-ink'
                        : 'border-line text-muted hover:border-accent',
                    )}
                  >
                    {weekday.short}
                  </button>
                )
              })}
            </div>
          ) : null}

          {mode === 'interval' && reminder.repeat?.kind === 'interval' ? (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="text-sm text-muted">Tous les</span>
              <TextInput
                type="number"
                min={1}
                value={reminder.repeat.interval}
                className="w-20"
                aria-label="Intervalle"
                onChange={(event) => {
                  if (reminder.repeat?.kind !== 'interval') return
                  set({
                    repeat: {
                      ...reminder.repeat,
                      interval: Math.max(1, Number(event.target.value) || 1),
                    },
                  })
                }}
              />
              <Select
                value={reminder.repeat.unit}
                className="w-32"
                aria-label="Unité"
                onChange={(event) => {
                  if (reminder.repeat?.kind !== 'interval') return
                  set({
                    repeat: { ...reminder.repeat, unit: event.target.value as RecurrenceUnit },
                  })
                }}
              >
                {RECURRENCE_UNITS.map((unit) => (
                  <option key={unit} value={unit}>
                    {UNIT_LABELS[unit]}
                  </option>
                ))}
              </Select>
            </div>
          ) : null}

          <p className="mt-2 text-xs text-muted">{describeRepeat(reminder.repeat)}</p>
        </div>

        {/* -------------------------------------------------- Jour et heure */}
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <span className="mb-1 block text-xs font-semibold tracking-wide text-muted uppercase">
              {reminder.repeat === null ? 'Jour' : 'À partir du'}
            </span>
            <DatePicker
              day={reminder.startsOn}
              time={reminder.at}
              withTime
              onSelect={(day, at) => set({ startsOn: day, at: at ?? reminder.at })}
              trigger={(toggle) => (
                <Button size="sm" onClick={toggle}>
                  📅 {formatFullDay(reminder.startsOn)} à {reminder.at}
                </Button>
              )}
            />
          </div>

          <div>
            <span className="mb-1 block text-xs font-semibold tracking-wide text-muted uppercase">
              Notification
            </span>
            <div className="flex items-center gap-2">
              <TextInput
                type="number"
                min={0}
                max={365}
                value={reminder.leadDays}
                className="w-20"
                onChange={(event) =>
                  set({ leadDays: Math.max(0, Math.min(365, Number(event.target.value) || 0)) })
                }
              />
              <span className="text-xs text-muted">jours avant</span>
            </div>
          </div>
        </div>
      </div>
    </Modal>
  )
}

/**
 * « Reporter » : l'échéance n'était pas la bonne, on la repousse.
 *
 * Valider un rappel qu'on n'a pas fait est un mensonge qui se paie plus tard
 * — « acheter de la crème solaire » validé en novembre ne reviendra jamais.
 * Reporter déplace la date, et le rappel revient le jour venu.
 *
 * Un rappel unique déménage. Un rappel qui se répète garde son rythme : cette
 * échéance-là sort de la série, et une échéance ponctuelle s'ajoute à la date
 * choisie — « Buy sunscreen » tous les ans, mais pas en décembre.
 */
function PostponeButton({ reminder, on }: { reminder: Reminder; on: string }) {
  const store = useStore()
  const [open, setOpen] = useState(false)
  const from = today()
  const choices: { label: string; day: string }[] = [
    { label: 'Demain', day: addDays(from, 1) },
    { label: 'Dans 3 jours', day: addDays(from, 3) },
    { label: 'La semaine prochaine', day: addDays(from, 7) },
    { label: 'Le mois prochain', day: addMonths(from, 1) },
  ]

  const postpone = (day: string) => {
    setOpen(false)
    // `notifiedOn` est remis à zéro dans le correctif : sans cela, la
    // notification du jour déjà émise empêcherait celle de la nouvelle date.
    void store.updateReminder(reminder.id, postponePatch(reminder, on, day))
  }

  return (
    <div className="relative">
      <Button size="sm" title="Repousser ce rappel" onClick={() => setOpen((value) => !value)}>
        ⏳ Reporter
      </Button>
      {open ? (
        <>
          <div className="fixed inset-0 z-40" onMouseDown={() => setOpen(false)} />
          <div className="absolute top-8 right-0 z-50 w-56 rounded-xl border border-line bg-surface p-1.5 shadow-xl">
            {choices.map((choice) => (
              <button
                key={choice.label}
                type="button"
                onClick={() => postpone(choice.day)}
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-surface-2"
              >
                <span className="min-w-0 flex-1 truncate">{choice.label}</span>
                <span className="shrink-0 text-xs text-muted">{formatDay(choice.day)}</span>
              </button>
            ))}
            <label className="mt-1 flex flex-col gap-1 border-t border-line px-2 pt-2 pb-1">
              <span className="text-xs font-semibold tracking-wide text-muted uppercase">
                Une autre date
              </span>
              <input
                type="date"
                min={addDays(from, 1)}
                className="w-full rounded-lg border border-line bg-surface px-2 py-1 text-sm text-ink focus:border-accent focus:outline-none"
                onChange={(event) => {
                  if (event.target.value) postpone(event.target.value)
                }}
              />
            </label>
          </div>
        </>
      ) : null}
    </div>
  )
}
