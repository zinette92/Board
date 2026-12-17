import { useEffect, useRef } from 'react'

import { IconButton } from '../../components/ui'
import { CardDetail } from '../board/CardDetail'
import { useStore } from '../../lib/state'
import type { ID } from '../../lib/types'

/**
 * La fiche d'une carte, ouverte **à droite** plutôt qu'en fenêtre.
 *
 * C'est la même fiche que partout ailleurs ([[features/board/CardDetail.tsx]],
 * mode `inline`) : rien n'y est amputé, ni checklists, ni plan de travail, ni
 * pièces jointes. Seul le cadre change — pas de voile noir, pas de fenêtre au
 * milieu : la journée reste lisible à côté, et la fiche prend la place des
 * listes, qui se rouvrent dès qu'on la referme.
 */
export function CardDrawer({ cardId, onClose }: { cardId: ID; onClose: () => void }) {
  const store = useStore()
  const card = store.cards.find((item) => item.id === cardId)
  const frame = useRef<HTMLElement>(null)

  /**
   * Un clic à côté referme — le geste qu'on fait sans y penser, et que la
   * fenêtre offrait déjà par son voile.
   *
   * Seuls les clics dans le cadre de l'interface comptent : les menus et
   * l'aperçu des pièces jointes se posent dans le `body`, hors du cadre,
   * et refermeraient la fiche sous eux. Cliquer une autre tâche ne ferme
   * pas pour autant : le tiroir se contente de changer de carte.
   */
  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null
      if (!target || frame.current?.contains(target)) return
      if (!target.closest('[data-next-shell]')) return
      onClose()
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [onClose])

  // Échap referme : la fenêtre le faisait, le tiroir doit le faire aussi.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      const target = event.target as HTMLElement | null
      // Jamais pendant une saisie : Échap y sert d'abord à annuler le champ.
      if (target?.closest('input, textarea, [contenteditable="true"]')) return
      onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  if (!card) return null

  return (
    <aside
      ref={frame}
      aria-label={`Fiche — ${card.title}`}
      className="relative z-50 flex min-h-0 w-[480px] shrink-0 flex-col border-l border-line bg-surface shadow-xl"
    >
      <div className="flex justify-end px-3 pt-3">
        <IconButton label="Fermer la fiche" onClick={onClose}>
          ✕
        </IconButton>
      </div>
      {/* Hauteur bornée : sans ce cadre, la fiche pousse au lieu de défiler. */}
      <div className="flex min-h-0 flex-1 flex-col">
        <CardDetail cardId={cardId} onClose={onClose} inline narrow />
      </div>
    </aside>
  )
}
