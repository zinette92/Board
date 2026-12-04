import { useEffect, useMemo, useRef } from 'react'

import { Button } from '../../components/ui'
import { chipStyle } from '../../lib/palette'
import { useStore } from '../../lib/state'
import type { ID, Label } from '../../lib/types'

/**
 * Les familles d'étiquettes, dans l'ordre d'affichage du choix.
 *
 * Désignées par NOM et non par identifiant : une étiquette se renomme
 * rarement, là où une liste d'UUID dans le code serait illisible le jour où il
 * faudra la relire. La comparaison ignore la casse et les espaces de bord.
 *
 * Ce qui n'est dans aucune famille tombe dans « Perso » : rien ne disparaît du
 * choix parce qu'une étiquette vient de naître.
 */
const FAMILIES: { title: string; names: string[] }[] = [
  { title: 'Pro', names: ['Digital Food', 'VCN', 'Brain Rise', 'TOEIC Boost', 'Work'] },
  { title: 'Gestion', names: ['Organization', 'Review'] },
]

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/**
 * Le choix de l'étiquette, en grille.
 *
 * Règle du tableau : une carte en porte une, et une seule. On la choisit donc
 * à la création — avant même que la carte existe — plutôt que d'espérer qu'on
 * y repense après coup. C'est aussi ce qui fait qu'un dépôt dans l'agenda du
 * jour trouve toujours le bon calendrier Google ([[features/calendar/DayRail]]).
 */
export function LabelGrid({
  hint,
  onPick,
  onCancel,
}: {
  hint: string
  onPick: (labelId: ID) => void
  onCancel: () => void
}) {
  const store = useStore()
  const cancelRef = useRef(onCancel)
  cancelRef.current = onCancel

  /** Les étiquettes rangées par famille ; une famille vide ne s'affiche pas. */
  const groups = useMemo(() => {
    const named = FAMILIES.map((family) => ({
      title: family.title,
      labels: family.names
        .map((name) => store.labels.find((label) => sameName(label.name, name)))
        .filter((label): label is Label => label !== undefined),
    }))
    const taken = new Set(named.flatMap((group) => group.labels.map((label) => label.id)))
    const rest = store.labels.filter((label) => !taken.has(label.id))
    return [...named, { title: 'Perso', labels: rest }].filter(
      (group) => group.labels.length > 0,
    )
  }, [store.labels])

  useEffect(() => {
    // En capture : l'Échap revient au titre, il ne referme pas la fiche ou la
    // barre qui nous contient.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      cancelRef.current()
    }
    document.addEventListener('keydown', onKey, { capture: true })
    return () => document.removeEventListener('keydown', onKey, { capture: true })
  }, [])

  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-[11px] text-muted">{hint}</p>
      {groups.map((group) => (
        <div key={group.title} className="flex flex-col gap-1">
          <span className="text-[10px] font-semibold tracking-wide text-muted uppercase">
            {group.title}
          </span>
          <div className="grid grid-cols-2 gap-1.5">
            {group.labels.map((label) => (
              <button
                key={label.id}
                type="button"
                onClick={() => onPick(label.id)}
                className="truncate rounded-md border px-2 py-1.5 text-xs font-semibold transition-opacity hover:opacity-80"
                style={chipStyle(label.color)}
              >
                {label.name}
              </button>
            ))}
          </div>
        </div>
      ))}
      <Button variant="ghost" size="sm" className="self-start" onClick={onCancel}>
        ← Revenir au titre
      </Button>
    </div>
  )
}
