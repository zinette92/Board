import { useCallback, useMemo, useState } from 'react'
import type { ReactNode } from 'react'

import { cx } from '../../components/ui'
import { AutomationsView } from '../automations/AutomationsView'
import { DoneArchive } from '../board/DoneArchive'
import { GoalsView } from '../goals/GoalsView'
import { NotesView } from '../notes/NotesView'
import { RemindersView, useReminderNotifications } from '../reminders/RemindersView'
import { RoutinesView } from '../routines/RoutinesView'
import { ErrorBanner, SettingsView } from '../settings/SettingsView'
import { byPosition } from '../../lib/ordering'
import { useStore } from '../../lib/state'
import { useTheme } from '../../lib/theme'
import type { UiMode } from '../../lib/uiMode'
import { useToday } from '../../lib/useToday'
import type { ID } from '../../lib/types'

import { CardDrawer } from './CardDrawer'
import { DayView } from './DayView'

type View = 'board' | 'goals' | 'reminders' | 'notes' | 'routines' | 'automations' | 'settings'

const MENU: Array<{ key: View; label: string; icon: ReactNode }> = [
  { key: 'board', label: 'Board', icon: <IconBoard /> },
  { key: 'goals', label: 'Objectifs', icon: <IconTarget /> },
  { key: 'reminders', label: 'Rappels', icon: <IconBell /> },
  { key: 'notes', label: 'Notes', icon: <IconNote /> },
  { key: 'routines', label: 'Routines', icon: <IconLoop /> },
]

/**
 * La nouvelle interface : une barre de menus fixe à gauche, et une seule chose
 * au centre.
 *
 * Elle vit **à côté** de l'interface historique ([[App.tsx]]), sur les mêmes
 * données, et l'interrupteur des Réglages passe de l'une à l'autre. Seule la
 * vue du jour est refaite pour l'instant ; les autres écrans sont ceux qu'on
 * connaît, posés dans le nouveau cadre.
 */
export function NextShell({
  uiMode,
  setUiMode,
}: {
  uiMode: UiMode
  setUiMode: (mode: UiMode) => void
}) {
  const store = useStore()
  const { theme, setTheme } = useTheme()
  const [view, setView] = useState<View>('board')
  const [openCardId, setOpenCardId] = useState<ID | null>(null)
  const [doneOpen, setDoneOpen] = useState(false)

  const day = useToday()
  useReminderNotifications(day)

  const closeCard = useCallback(() => setOpenCardId(null), [])

  const boards = useMemo(
    () => store.boards.filter((board) => board.archivedAt === null).sort(byPosition),
    [store.boards],
  )
  const board = boards[0]

  if (!store.ready) {
    return <div className="grid h-full place-items-center text-sm text-muted">Chargement…</div>
  }

  return (
    <div data-next-shell className="flex h-full">
      <aside className="flex w-60 shrink-0 flex-col border-r border-line bg-surface px-4 py-5">
        <div className="flex items-center gap-2.5 px-1 pb-6">
          <span
            aria-hidden
            className="grid size-7 place-items-center rounded-[0.6rem] bg-accent text-sm font-bold text-accent-ink"
          >
            b
          </span>
          <span className="text-[15px] font-semibold">{board?.name ?? 'Board'}</span>
        </div>

        <nav className="flex flex-col gap-0.5">
          {MENU.map((item) => (
            <MenuButton
              key={item.key}
              active={view === item.key}
              icon={item.icon}
              onClick={() => setView(item.key)}
            >
              {item.label}
            </MenuButton>
          ))}
        </nav>

        <div className="mt-auto flex flex-col gap-0.5">
          <MenuButton
            active={view === 'automations'}
            icon={<IconBolt />}
            onClick={() => setView('automations')}
          >
            Automatisations
          </MenuButton>
          <MenuButton
            active={view === 'settings'}
            icon={<IconSliders />}
            onClick={() => setView('settings')}
          >
            Paramètres
          </MenuButton>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <ErrorBanner />

        {view === 'board' ? (
          board ? (
            <DayView
              board={board}
              day={day}
              openCardId={openCardId}
              railHidden={openCardId !== null}
              onOpenCard={setOpenCardId}
              onOpenDone={() => setDoneOpen(true)}
            />
          ) : (
            <div className="grid flex-1 place-items-center">
              <p className="text-sm text-muted">Aucun tableau.</p>
            </div>
          )
        ) : null}

        {view === 'goals' ? <GoalsView onOpenCard={setOpenCardId} hasWallpaper={false} /> : null}
        {view === 'reminders' ? (
          <RemindersView
            hasWallpaper={false}
            boardId={board?.id ?? null}
            onOpenCard={setOpenCardId}
          />
        ) : null}
        {view === 'notes' ? <NotesView hasWallpaper={false} /> : null}
        {view === 'routines' ? <RoutinesView hasWallpaper={false} /> : null}
        {view === 'automations' ? (
          <AutomationsView
            boardId={board?.id ?? null}
            hasWallpaper={false}
            onOpenCard={setOpenCardId}
          />
        ) : null}
        {view === 'settings' ? (
          <SettingsView theme={theme} setTheme={setTheme} uiMode={uiMode} setUiMode={setUiMode} />
        ) : null}
      </div>

      {/* Le voile : tout s'éteint sauf la tâche ouverte et sa fiche. Il mange
          aussi les clics, et un clic sur lui referme — comme la fenêtre. */}
      {openCardId ? <div aria-hidden className="fixed inset-0 z-40 bg-black/45" /> : null}
      {openCardId ? <CardDrawer cardId={openCardId} onClose={closeCard} /> : null}
      {doneOpen ? (
        <DoneArchive onClose={() => setDoneOpen(false)} onOpenCard={setOpenCardId} />
      ) : null}
    </div>
  )
}

function MenuButton({
  active,
  icon,
  onClick,
  children,
}: {
  active: boolean
  icon: ReactNode
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        'flex items-center gap-3 rounded-[0.625rem] px-3 py-2.5 text-left text-sm transition-colors',
        active
          ? 'bg-accent/10 font-semibold text-accent'
          : 'text-muted hover:bg-surface-2 hover:text-ink',
      )}
    >
      <span className="shrink-0">{icon}</span>
      {children}
    </button>
  )
}

/* Les pictogrammes : du trait, à la même graisse, dessinés ici pour ne rien
   ajouter aux dépendances. */

function Stroke({ children }: { children: ReactNode }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {children}
    </svg>
  )
}

function IconBoard() {
  return (
    <Stroke>
      <rect x="3" y="4" width="7" height="16" rx="2" />
      <rect x="14" y="4" width="7" height="10" rx="2" />
    </Stroke>
  )
}

function IconTarget() {
  return (
    <Stroke>
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="3" />
    </Stroke>
  )
}

function IconBell() {
  return (
    <Stroke>
      <path d="M6 9a6 6 0 1 1 12 0c0 5 2 6 2 6H4s2-1 2-6z" />
      <path d="M10 19a2 2 0 0 0 4 0" />
    </Stroke>
  )
}

function IconNote() {
  return (
    <Stroke>
      <path d="M6 3h8l4 4v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" />
      <path d="M14 3v5h5" />
    </Stroke>
  )
}

function IconLoop() {
  return (
    <Stroke>
      <path d="M4 11a8 8 0 0 1 13-5.3L20 8" />
      <path d="M20 13a8 8 0 0 1-13 5.3L4 16" />
      <path d="M20 4v4h-4" />
      <path d="M4 20v-4h4" />
    </Stroke>
  )
}

function IconBolt() {
  return (
    <Stroke>
      <path d="M13 3 5 14h6l-1 7 8-11h-6l1-7z" />
    </Stroke>
  )
}

function IconSliders() {
  return (
    <Stroke>
      <path d="M4 7h9" />
      <path d="M19 7h1" />
      <circle cx="16" cy="7" r="2.2" />
      <path d="M4 17h4" />
      <path d="M14 17h6" />
      <circle cx="11" cy="17" r="2.2" />
    </Stroke>
  )
}
