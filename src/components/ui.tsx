/** Primitives d'interface. Aucune logique métier ici. */

import { useEffect, useRef, useState } from 'react'
import type {
  ButtonHTMLAttributes,
  CSSProperties,
  ComponentProps,
  ReactNode,
  SelectHTMLAttributes,
} from 'react'

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ')
}

/* -------------------------------------------------------------------- Boutons */

type ButtonVariant = 'primary' | 'subtle' | 'ghost' | 'danger'
type ButtonSize = 'sm' | 'md'

const BUTTON_BASE =
  'inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-colors disabled:opacity-45 disabled:cursor-not-allowed select-none'

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-accent-ink hover:opacity-90',
  subtle: 'bg-surface-2 text-ink border border-line hover:border-accent/60',
  ghost: 'text-muted hover:text-ink hover:bg-surface-2',
  danger: 'bg-danger text-white hover:opacity-90',
}

const BUTTON_SIZES: Record<ButtonSize, string> = {
  sm: 'h-7 px-2 text-xs',
  md: 'h-9 px-3 text-sm',
}

export function Button({
  variant = 'subtle',
  size = 'md',
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: ButtonSize }) {
  return (
    <button
      type="button"
      className={cx(BUTTON_BASE, BUTTON_VARIANTS[variant], BUTTON_SIZES[size], className)}
      {...rest}
    />
  )
}

export function IconButton({
  label,
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cx(
        'inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface-2 hover:text-ink',
        className,
      )}
      {...rest}
    />
  )
}

/**
 * Suppression en deux temps : le second clic confirme. Évite une modale de
 * confirmation pour chaque geste destructeur, tout en empêchant l'accident.
 */
export function ConfirmButton({
  onConfirm,
  children,
  confirmLabel = 'Confirmer ?',
  size = 'sm',
  className,
}: {
  onConfirm: () => void
  children: ReactNode
  confirmLabel?: string
  size?: ButtonSize
  className?: string
}) {
  const [armed, setArmed] = useState(false)

  useEffect(() => {
    if (!armed) return
    const timer = window.setTimeout(() => setArmed(false), 4000)
    return () => window.clearTimeout(timer)
  }, [armed])

  return (
    <Button
      variant={armed ? 'danger' : 'ghost'}
      size={size}
      className={className}
      onClick={() => {
        if (armed) {
          onConfirm()
          setArmed(false)
        } else {
          setArmed(true)
        }
      }}
    >
      {armed ? confirmLabel : children}
    </Button>
  )
}

/* --------------------------------------------------------------------- Champs */

/**
 * Le socle commun des saisies. Coins francs, anneau d'accent au focus plutôt
 * qu'un simple trait, et de l'air autour du texte : c'est ce qui sépare un
 * champ d'aujourd'hui d'un champ de 2010.
 */
const CONTROL =
  'w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm text-ink shadow-sm placeholder:text-muted/60 transition-colors focus:border-accent focus:ring-2 focus:ring-accent/25 focus:outline-none'

/* `ComponentProps` plutôt que `InputHTMLAttributes` : inclut `ref`, que React 19
   transmet comme une prop ordinaire aux composants fonction. */
export function TextInput({ className, ...rest }: ComponentProps<'input'>) {
  return <input className={cx(CONTROL, className)} {...rest} />
}

export function TextArea({ className, ...rest }: ComponentProps<'textarea'>) {
  return <textarea className={cx(CONTROL, 'resize-y leading-relaxed', className)} {...rest} />
}

export function Select({ className, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={cx(CONTROL, 'cursor-pointer', className)} {...rest} />
}

export function Field({
  label,
  hint,
  children,
  className,
}: {
  label: string
  hint?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <label className={cx('block', className)}>
      <span className="mb-1 block text-xs font-semibold tracking-wide text-muted uppercase">
        {label}
      </span>
      {children}
      {hint ? <span className="mt-1 block text-xs text-muted">{hint}</span> : null}
    </label>
  )
}

/* -------------------------------------------------------------------- Nombres */

const STEPPER =
  'grid w-9 shrink-0 place-items-center text-base leading-none text-muted transition-colors select-none hover:bg-surface-2 hover:text-ink active:bg-accent/15 active:text-accent disabled:pointer-events-none disabled:opacity-30'

/**
 * Un nombre se règle plutôt qu'il ne se tape : − et + encadrent la valeur, la
 * frappe reste possible au milieu, et l'unité s'affiche dans le champ.
 *
 * Volontairement `type="text"` avec un clavier numérique : les flèches natives
 * de `type="number"` — minuscules, grises, visibles au survol seulement —
 * sont ce qui donnait au formulaire son air de vieux site. La virgule est
 * acceptée, les traînes de flottants (0.1 + 0.2) coupées.
 */
export function NumberField({
  value,
  onChange,
  min,
  max,
  step = 1,
  unit,
  className,
  ...rest
}: {
  value: number
  onChange: (next: number) => void
  min?: number
  max?: number
  /** Le pas des boutons ; la frappe, elle, accepte les décimales. */
  step?: number
  unit?: string
  className?: string
} & Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'min' | 'max' | 'step' | 'className'>) {
  /** Ce qui est en train d'être tapé ; null = on affiche la valeur posée. */
  const [draft, setDraft] = useState<string | null>(null)

  const clamp = (n: number) =>
    Math.min(max ?? Number.MAX_SAFE_INTEGER, Math.max(min ?? Number.MIN_SAFE_INTEGER, n))
  const tidy = (n: number) => Number(n.toFixed(4))
  const bump = (delta: number) => {
    setDraft(null)
    onChange(clamp(tidy(value + delta)))
  }
  const commit = () => {
    if (draft === null) return
    const parsed = Number(draft.replace(',', '.').trim())
    setDraft(null)
    // Saisie incomprise : on revient à la valeur d'avant plutôt que d'inventer.
    if (draft.trim() !== '' && Number.isFinite(parsed)) onChange(clamp(tidy(parsed)))
  }

  return (
    <div
      className={cx(
        'inline-flex h-9.5 items-stretch overflow-hidden rounded-xl border border-line bg-surface shadow-sm transition-colors focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/25',
        className,
      )}
    >
      <button
        type="button"
        aria-label="Diminuer"
        tabIndex={-1}
        disabled={min !== undefined && value <= min}
        onClick={() => bump(-step)}
        className={STEPPER}
      >
        −
      </button>
      <input
        inputMode="decimal"
        value={draft ?? String(value)}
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
          if (event.key === 'ArrowUp') {
            event.preventDefault()
            bump(step)
          }
          if (event.key === 'ArrowDown') {
            event.preventDefault()
            bump(-step)
          }
        }}
        className={cx(
          'w-16 min-w-0 flex-1 bg-transparent text-center text-base font-semibold text-ink tabular-nums outline-none',
          unit && 'pl-1.5',
        )}
        {...rest}
      />
      {unit ? (
        <span className="self-center pr-1.5 pl-0.5 text-xs text-muted">{unit}</span>
      ) : null}
      <button
        type="button"
        aria-label="Augmenter"
        tabIndex={-1}
        disabled={max !== undefined && value >= max}
        onClick={() => bump(step)}
        className={STEPPER}
      >
        +
      </button>
    </div>
  )
}

/* ---------------------------------------------------------------- Indicateurs */

export function ProgressBar({
  ratio,
  tone = 'accent',
  /** Repère du temps écoulé : dit d'un coup d'œil si l'on est en avance ou en retard. */
  marker,
  className,
}: {
  ratio: number
  tone?: 'accent' | 'ok' | 'warn' | 'danger'
  marker?: number
  className?: string
}) {
  const width = Math.max(0, Math.min(1, ratio)) * 100
  const tones: Record<string, string> = {
    accent: 'var(--accent)',
    ok: 'var(--ok)',
    warn: 'var(--warn)',
    danger: 'var(--danger)',
  }
  return (
    <div
      className={cx('relative h-2 w-full overflow-hidden rounded-full bg-surface-2', className)}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(width)}
    >
      <div
        className="h-full rounded-full transition-[width] duration-300"
        style={{ width: `${width}%`, backgroundColor: tones[tone] }}
      />
      {marker !== undefined && marker > 0 && marker < 1 ? (
        <span
          aria-hidden
          className="absolute top-0 h-full w-px bg-ink/45"
          style={{ left: `${marker * 100}%` }}
          title="Temps écoulé"
        />
      ) : null}
    </div>
  )
}

export function Pill({
  children,
  tone = 'muted',
  style,
  className,
  title,
}: {
  children: ReactNode
  tone?: 'muted' | 'ok' | 'warn' | 'danger' | 'accent' | 'plain'
  style?: CSSProperties
  className?: string
  title?: string
}) {
  const tones: Record<string, string> = {
    muted: 'text-muted bg-surface-2 border-line',
    plain: 'text-ink bg-surface-2 border-line',
    ok: 'text-ok border-ok/40 bg-ok/10',
    warn: 'text-warn border-warn/40 bg-warn/10',
    danger: 'text-danger border-danger/40 bg-danger/10',
    accent: 'text-accent border-accent/40 bg-accent/10',
  }
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] leading-none font-medium whitespace-nowrap',
        tones[tone],
        className,
      )}
      style={style}
      title={title}
    >
      {children}
    </span>
  )
}

/**
 * Point d'exclamation blanc sur pastille rouge : une échéance est passée et
 * rien n'a été fait. Volontairement sans chiffre — c'est une alerte, pas une
 * statistique ; le survol donne le détail.
 */
export function OverdueBadge({ title, className }: { title: string; className?: string }) {
  return (
    <span
      title={title}
      aria-label={title}
      className={cx(
        'grid size-4 shrink-0 place-items-center rounded-full bg-danger text-[10px] leading-none font-bold text-white',
        className,
      )}
    >
      !
    </span>
  )
}

/* --------------------------------------------------------------------- Modale */

export function Modal({
  open,
  onClose,
  title,
  children,
  footer,
  wide,
  corner,
  dismissible = true,
}: {
  open: boolean
  onClose: () => void
  title: ReactNode
  children: ReactNode
  footer?: ReactNode
  wide?: boolean
  /** Remplace la croix de fermeture — Échap et le clic hors fiche restent. */
  corner?: ReactNode
  /**
   * `false` : un clic hors de la fiche ne la ferme plus. Pour une création en
   * cours, où fermer = perdre la saisie ; la croix et Échap, gestes voulus,
   * ferment toujours.
   */
  dismissible?: boolean
}) {
  const panel = useRef<HTMLDivElement>(null)

  /**
   * `onClose` est presque toujours une flèche inline chez l'appelant : son
   * identité change à CHAQUE re-rendu du parent. La lire par ref est ce qui
   * permet à l'effet ci-dessous de ne dépendre que de `open` — sinon il
   * rejouait à chaque mutation du store et `panel.focus()` volait le focus du
   * champ en cours de saisie (checklist, titre…).
   */
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeRef.current()
    }
    document.addEventListener('keydown', onKey)
    // Sans ce verrou, la page défile derrière la modale sur mobile.
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    panel.current?.focus()
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = previous
    }
  }, [open])

  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/45 p-3 sm:p-6"
      // Le rail de droite pose `--rail-space` : la fiche se decale pour rester
      // entierement visible, et le rail reste atteignable pour y deposer.
      style={{ paddingRight: 'var(--rail-space, 0px)' }}
      onMouseDown={(event) => {
        if (dismissible && event.target === event.currentTarget) onClose()
      }}
    >
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        className={cx(
          'my-auto w-full rounded-xl border border-line bg-surface shadow-xl outline-none',
          wide ? 'max-w-3xl' : 'max-w-lg',
        )}
      >
        <header className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0 flex-1 text-base font-semibold">{title}</div>
          {corner ?? (
            <IconButton label="Fermer" onClick={onClose}>
              ✕
            </IconButton>
          )}
        </header>
        <div className="px-4 py-4">{children}</div>
        {footer ? (
          <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-4 py-3">
            {footer}
          </footer>
        ) : null}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------- Saisie inline */

/**
 * Champ qui s'ouvre au clic, valide sur Entrée, annule sur Échap. Sert partout
 * où Trello laisse renommer sur place — titres de liste, de tableau, de carte.
 */
export function InlineEdit({
  value,
  onSubmit,
  className,
  inputClassName,
  as = 'span',
  placeholder,
}: {
  value: string
  onSubmit: (next: string) => void
  className?: string
  inputClassName?: string
  as?: 'span' | 'h2'
  placeholder?: string
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(value)

  useEffect(() => {
    if (!editing) setDraft(value)
  }, [value, editing])

  const commit = () => {
    const next = draft.trim()
    setEditing(false)
    if (next && next !== value) onSubmit(next)
    else setDraft(value)
  }

  if (editing) {
    return (
      <TextInput
        autoFocus
        value={draft}
        placeholder={placeholder}
        className={cx('h-7 py-0', inputClassName)}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit()
          if (event.key === 'Escape') {
            setDraft(value)
            setEditing(false)
          }
        }}
      />
    )
  }

  const Tag = as
  // Pas d'attribut `title` ici : sur un élément sans nom natif, il *remplace*
  // le contenu textuel dans l'arbre d'accessibilité — le nom de la liste
  // deviendrait invisible aux lecteurs d'écran. Le survol suffit comme indice.
  return (
    <Tag
      className={cx('cursor-text rounded px-1 hover:bg-surface-2', className)}
      onClick={() => setEditing(true)}
    >
      {value || <span className="text-muted">{placeholder}</span>}
    </Tag>
  )
}
