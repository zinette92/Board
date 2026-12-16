import { useEffect } from 'react'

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
      aria-label={`Fiche — ${card.title}`}
      className="flex min-h-0 w-[480px] shrink-0 flex-col border-l border-line bg-surface shadow-xl"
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
