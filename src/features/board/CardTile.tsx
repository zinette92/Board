import { useState } from 'react'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'

import { ConfirmButton, Pill, cx } from '../../components/ui'
import { dueTone, formatDue, today } from '../../lib/dates'
import { formatAmount } from '../../lib/goals'
import { withoutMother } from '../../lib/nesting'
import type { Nesting } from '../../lib/nesting'
import { chipStyle } from '../../lib/palette'
import { setPlanPayload } from '../calendar/DayRail'
import { useStore } from '../../lib/state'
import type { Card, Goal, Label } from '../../lib/types'

/**
 * Le trait de séparation : une carte au titre « --- ». Il se déplace comme une
 * carte, ne s'ouvre pas — il n'y a rien dedans — et se retire au clic droit,
 * en deux temps pour qu'un clic malheureux ne l'emporte pas.
 */
export function SeparatorTile({ card }: { card: Card }) {
  const store = useStore()
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: card.id,
    data: { type: 'card', listId: card.listId },
  })

  return (
    <div
      ref={setNodeRef}
      data-card-id={card.id}
      title="Séparateur — clic droit pour le retirer"
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cx('group cursor-grab py-2 active:cursor-grabbing', isDragging && 'opacity-50')}
      onContextMenu={(event) => {
        event.preventDefault()
        setMenu({ x: event.clientX, y: event.clientY })
      }}
      {...attributes}
      {...listeners}
    >
      <div className="h-0.5 rounded-full bg-line transition-colors group-hover:bg-accent/60" />
      {menu ? (
        <>
          {/* Voile transparent : un clic ailleurs referme, comme partout. */}
          <div
            className="fixed inset-0 z-40"
            onMouseDown={() => setMenu(null)}
            onContextMenu={(event) => {
              event.preventDefault()
              setMenu(null)
            }}
          />
          <div
            className="fixed z-50 rounded-xl border border-line bg-surface p-2 shadow-xl"
            style={{ left: menu.x, top: menu.y }}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <ConfirmButton
              size="sm"
              confirmLabel="Supprimer ?"
              onConfirm={() => {
                setMenu(null)
                void store.deleteCard(card.id)
              }}
            >
              🗑 Supprimer
            </ConfirmButton>
          </div>
        </>
      ) : null}
    </div>
  )
}

/** Un glisser natif de fichier(s) OS, distinct du drag-and-drop pointeur de dnd-kit. */
function isFileDrag(event: { dataTransfer: DataTransfer | null }): boolean {
  return event.dataTransfer?.types.includes('Files') ?? false
}

const DUE_TONES = {
  overdue: 'danger',
  today: 'warn',
  soon: 'plain',
  later: 'muted',
} as const

export function CardFace({
  card,
  labels,
  goal,
  dragging,
  onToggleDone,
  onToggleWaiting,
  onSendOngoing,
  planTitle,
  onHide,
  family,
}: {
  card: Card
  labels: Label[]
  goal: Goal | undefined
  dragging?: boolean
  /** Absent (aperçu de drag) : le rond est décoratif. */
  onToggleDone?: () => void
  /** Absent (aperçu de drag) : le sablier est décoratif. */
  onToggleWaiting?: () => void
  /**
   * Présent : une flèche en haut à droite envoie la carte dans ONGOING, sans
   * la faire glisser jusqu'au milieu de l'écran (demande user). Seule la
   * réserve la passe : c'est d'elle qu'on puise le travail en cours.
   */
  onSendOngoing?: () => void
  /**
   * Présent : une poignée apparaît au survol, pour glisser la carte dans le
   * rail d'agenda. Absente de l'aperçu de glissement, qui n'est qu'une image.
   */
  planTitle?: string
  /**
   * Présent : un œil apparaît au survol et met la carte de côté — elle
   * disparaît de la colonne sans rien changer d'autre (demande user). Réservé
   * au panneau d'attente, qui sait les faire revenir.
   */
  onHide?: () => void
  /**
   * La place de la carte dans sa famille, quand la colonne en tient compte
   * ([[lib/nesting.ts]]). Absente de l'aperçu de glissement.
   */
  family?: {
    /** Rangée sous sa mère, juste au-dessus : son titre perd le rappel d'elle. */
    nested: boolean
    /** La mère, quand elle est ailleurs sur le tableau : la vignette la rappelle. */
    mother: Card | undefined
    daughters: number
    folded: boolean
    onToggleFold: () => void
    onOpenMother: () => void
  }
}) {
  const items = card.checklists.flatMap((checklist) => checklist.items)
  const checked = items.filter((item) => item.done).length
  const done = card.doneAt !== null
  const hasDescription = card.description.trim().length > 0
  const motherAway = family?.nested ? undefined : family?.mother
  const title = family?.nested ? withoutMother(card.title, family.mother) : card.title

  return (
    <article
      className={cx(
        'group relative rounded-lg border border-line bg-surface px-2.5 py-2 text-left shadow-sm transition-colors',
        // Réserve la place des boutons du coin, pour que les étiquettes et le
        // titre ne passent pas dessous.
        [null, 'pr-7', 'pr-11', 'pr-16'][
          (card.waiting ? 1 : 0) + (onSendOngoing ? 1 : 0) + (onHide ? 1 : 0)
        ],
        dragging ? 'rotate-1 shadow-lg' : 'hover:border-accent/50',
      )}
    >
      <div className="absolute top-1.5 right-1.5 flex items-center gap-1">
        {/*
         * Poignée de planification. Elle coupe la propagation de `mousedown` :
         * c'est ce qui empêche dnd-kit d'amorcer un déplacement de carte sur le
         * tableau, et laisse le glisser-déposer natif — le seul que le rail
         * comprenne — se mettre en route.
         */}
        {planTitle !== undefined ? (
          <span
            draggable
            title="Glisser vers l'agenda du jour pour donner une heure à cette carte"
            aria-label="Planifier cette carte"
            onMouseDown={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
            onDragStart={(event) => {
              event.stopPropagation()
              setPlanPayload(event.dataTransfer, {
                title: planTitle,
                labels: labels.map((label) => label.name),
              })
            }}
            className="cursor-grab text-[11px] leading-none text-muted opacity-0 transition-opacity group-hover:opacity-100 hover:text-accent active:cursor-grabbing"
          >
            ⢿
          </span>
        ) : null}

        {/* Attente posée à la main par le user — un clic la retire. */}
        {card.waiting ? (
          <button
            type="button"
            disabled={!onToggleWaiting}
            title={onToggleWaiting ? 'En attente — cliquer pour retirer' : 'En attente'}
            aria-label="Retirer de l'attente"
            className="rounded text-xs leading-none transition-opacity hover:opacity-50 disabled:hover:opacity-100"
            onClick={(event) => {
              event.stopPropagation()
              onToggleWaiting?.()
            }}
          >
            ⏳
          </button>
        ) : null}

        {/* Mettre la carte de côté : elle quitte la colonne, rien d'autre ne
            bouge. Au survol seulement — c'est un geste de rangement, pas une
            action de tous les jours. */}
        {onHide ? (
          <button
            type="button"
            title="Masquer cette carte de la colonne"
            aria-label="Masquer cette carte"
            onPointerDown={(event) => event.stopPropagation()}
            onMouseDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation()
              onHide()
            }}
            className="grid size-5 place-items-center rounded text-[11px] leading-none text-muted opacity-0 transition-opacity group-hover:opacity-100 hover:text-accent focus-visible:opacity-100"
          >
            👁
          </button>
        ) : null}

        {onSendOngoing ? (
          <button
            type="button"
            title="Envoyer dans ONGOING"
            aria-label="Envoyer dans ONGOING"
            // Ni ouverture de la fiche, ni début de glissement : la flèche
            // n'est qu'un bouton.
            onPointerDown={(event) => event.stopPropagation()}
            onMouseDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation()
              onSendOngoing()
            }}
            className="grid size-5 place-items-center rounded text-sm leading-none text-muted transition-colors hover:bg-accent/10 hover:text-accent"
          >
            →
          </button>
        ) : null}
      </div>
      {/* Née d'une étape d'une autre carte, qui est ailleurs sur le tableau :
          la vignette dit d'où elle vient, et y mène. Rangée sous sa mère, la
          ligne ne sert plus à rien — le décalage le dit déjà. */}
      {motherAway ? (
        <button
          type="button"
          title={`Née d'une étape de « ${motherAway.title} » — cliquer pour ouvrir cette carte`}
          onPointerDown={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation()
            family?.onOpenMother()
          }}
          className="mb-1 flex w-full items-center gap-1 text-[11px] leading-tight text-muted transition-colors hover:text-accent"
        >
          <span aria-hidden>↳</span>
          <span className="min-w-0 truncate">{motherAway.title}</span>
        </button>
      ) : null}
      {labels.length > 0 ? (
        <div className="mb-1.5 flex flex-wrap gap-1">
          {labels.map((label) => (
            <span
              key={label.id}
              className="rounded border px-1.5 py-px text-[10px] leading-tight font-medium"
              style={chipStyle(label.color)}
            >
              {label.name}
            </span>
          ))}
        </div>
      ) : null}

      <div className="flex items-start gap-1.5">
        {/* Le rond « terminée », comme sur Trello : c'est lui qui fait avancer
            l'objectif rattaché — les listes n'y sont pour rien. */}
        <button
          type="button"
          aria-label={done ? 'Remettre à faire' : 'Marquer terminée'}
          title={done ? 'Remettre à faire' : 'Marquer terminée'}
          disabled={!onToggleDone}
          onClick={(event) => {
            event.stopPropagation()
            onToggleDone?.()
          }}
          className={cx(
            'mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border text-[9px] leading-none transition-colors',
            done
              ? 'border-ok bg-ok text-white'
              : 'border-line text-transparent hover:border-ok hover:text-ok',
          )}
        >
          ✓
        </button>
        <p className={cx('min-w-0 flex-1 text-sm leading-snug', done && 'text-muted line-through')}>
          {title}
        </p>
      </div>

      {goal ||
      (card.waiting && (card.waitingReason.trim() || card.waitingUntil)) ||
      card.dueOn ||
      hasDescription ||
      items.length > 0 ||
      card.attachmentCount > 0 ||
      card.schedule ? (
        <div className="mt-2 flex flex-wrap items-center gap-1">
          {/* Pourquoi la carte attend : l'info manque justement là où on la
              cherche, sur le tableau, sans ouvrir la fiche. */}
          {card.waiting && card.waitingReason.trim() ? (
            <Pill tone="warn" className="max-w-full">
              <span className="truncate">⏳ {card.waitingReason}</span>
            </Pill>
          ) : null}
          {/* La relance : discrète tant qu'elle est loin, alarmante le jour venu. */}
          {card.waiting && card.waitingUntil ? (
            <Pill
              tone={card.waitingUntil <= today() ? 'danger' : 'muted'}
              title={
                card.waitingUntil <= today()
                  ? 'Relance à faire'
                  : `Relance prévue le ${formatDue(card.waitingUntil)}`
              }
            >
              📣 {formatDue(card.waitingUntil)}
              {card.waitingTime ? ` · ${card.waitingTime}` : ''}
            </Pill>
          ) : null}
          {goal ? (
            <Pill tone="accent" className="max-w-full">
              <span className="truncate">🎯 {goal.title || 'Objectif sans titre'}</span>
              {card.contribution > 0 ? (
                <span className="opacity-80">+{formatAmount(card.contribution)}</span>
              ) : null}
            </Pill>
          ) : null}
          {card.dueOn ? (
            <Pill tone={done ? 'muted' : DUE_TONES[dueTone(card.dueOn)]}>
              📅 {formatDue(card.dueOn)}
              {card.dueTime ? ` · ${card.dueTime}` : ''}
            </Pill>
          ) : null}
          {/* Trois traits à la Trello : la carte porte une description. */}
          {hasDescription ? (
            <Pill title="Cette carte a une description" className="px-1.5 tracking-tight">
              ≡
            </Pill>
          ) : null}
          {items.length > 0 ? (
            <Pill tone={checked === items.length ? 'ok' : 'muted'}>
              ☑ {checked}/{items.length}
            </Pill>
          ) : null}
          {card.attachmentCount > 0 ? <Pill>📎 {card.attachmentCount}</Pill> : null}
          {/* Modèle programmé : on voit d'un coup d'œil qu'il partira tout seul. */}
          {card.schedule ? (
            <Pill tone={card.schedule.active ? 'accent' : 'muted'}>
              🗓 {card.schedule.active ? formatDue(card.schedule.nextOn) : 'suspendu'}
            </Pill>
          ) : null}
        </div>
      ) : null}

      {/* Les cartes nées de ses étapes, rangées juste dessous : un clic les
          replie (demande user). Rien ne s'affiche à celle qui n'en a pas. */}
      {family && family.daughters > 0 ? (
        <button
          type="button"
          aria-expanded={!family.folded}
          title={family.folded ? 'Afficher les sous-cartes' : 'Masquer les sous-cartes'}
          onPointerDown={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation()
            family.onToggleFold()
          }}
          className="mt-1.5 flex items-center gap-1 rounded text-[11px] font-medium text-muted transition-colors hover:text-accent"
        >
          <span aria-hidden>{family.folded ? '▸' : '▾'}</span>
          {family.daughters} sous-carte{family.daughters > 1 ? 's' : ''}
        </button>
      ) : null}
    </article>
  )
}

export function CardTile({
  card,
  labels,
  goal,
  onOpen,
  onToggleDone,
  onSendOngoing,
  onHide,
  nesting,
}: {
  card: Card
  labels: Label[]
  goal: Goal | undefined
  onOpen: () => void
  onToggleDone: () => void
  /** Voir [[CardFace]] : la flèche vers ONGOING, réservée à la réserve. */
  onSendOngoing?: () => void
  /** Voir [[CardFace]] : l'œil qui met de côté, réservé au panneau d'attente. */
  onHide?: () => void
  /** Les familles de la colonne, quand elle en affiche ([[lib/nesting.ts]]). */
  nesting?: Nesting
}) {
  const store = useStore()
  const depth = nesting?.depthOf.get(card.id) ?? 0
  const mother = nesting?.motherOf.get(card.id)
  const family = nesting
    ? {
        nested: depth > 0,
        mother,
        daughters: nesting.daughtersOf.get(card.id) ?? 0,
        folded: nesting.folded.has(card.id),
        onToggleFold: () => nesting.toggleFold(card.id),
        onOpenMother: () => mother && nesting.openCard(mother.id),
      }
    : undefined
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: card.id,
    data: { type: 'card', listId: card.listId },
  })
  // Survol par un fichier du système : distinct du drag dnd-kit (pointeur), qui
  // ne déclenche jamais ces événements natifs de glisser-déposer.
  const [fileOver, setFileOver] = useState(false)

  return (
    <div
      ref={setNodeRef}
      // Cible des raccourcis de survol (C archive, D envoie dans « Done »).
      data-card-id={card.id}
      style={{
        transform: CSS.Translate.toString(transform),
        transition,
        // Une fille se décale sous sa mère. En style et non en classe : le
        // décalage se calcule, Tailwind ne compile que des classes écrites.
        marginLeft: depth > 0 ? depth * 14 : undefined,
      }}
      // La carte en cours de déplacement reste en place mais s'effface : c'est
      // l'aperçu du DragOverlay qui suit le pointeur.
      className={cx(
        'touch-manipulation rounded-lg',
        // Le trait qui relie la fille à sa mère, à gauche.
        depth > 0 && 'border-l-2 border-line pl-2',
        isDragging && 'opacity-40',
        fileOver && 'ring-2 ring-accent ring-offset-1 ring-offset-surface',
      )}
      {...attributes}
      {...listeners}
      onClick={onOpen}
      // Les `listeners` de dnd-kit contiennent déjà un `onKeyDown` (Espace pour
      // saisir la carte, flèches pour la déplacer). Déclarer le nôtre après
      // l'étalement l'écraserait : on le chaîne au lieu de le remplacer.
      onKeyDown={(event) => {
        listeners?.onKeyDown?.(event)
        if (event.key === 'Enter') {
          event.preventDefault()
          onOpen()
        }
      }}
      tabIndex={0}
      onDragOver={(event) => {
        if (!isFileDrag(event)) return
        // Sans ce preventDefault, le navigateur refuse le dépôt (curseur « interdit »).
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
        if (!fileOver) setFileOver(true)
      }}
      onDragLeave={(event) => {
        // Un enfant survolé déclenche aussi dragleave : ne retirer le halo que
        // lorsqu'on quitte vraiment la carte, pas entre deux de ses enfants.
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
        setFileOver(false)
      }}
      onDrop={(event) => {
        if (!isFileDrag(event)) return
        event.preventDefault()
        // Empêche la colonne/le tableau de traiter le même dépôt une seconde fois.
        event.stopPropagation()
        setFileOver(false)
        for (const file of Array.from(event.dataTransfer.files)) {
          void store.addAttachment(card.id, file)
        }
      }}
    >
      <CardFace
        card={card}
        labels={labels}
        goal={goal}
        onToggleDone={onToggleDone}
        onToggleWaiting={() => void store.setCardWaiting(card.id, false)}
        onSendOngoing={onSendOngoing}
        onHide={onHide}
        family={family}
      />
    </div>
  )
}
