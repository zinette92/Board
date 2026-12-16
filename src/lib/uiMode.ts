/**
 * Quelle interface l'application sert : l'historique ou la nouvelle.
 *
 * La refonte se construit **à côté** de l'interface actuelle, pas à sa place :
 * les deux lisent les mêmes données, et un interrupteur dans les Réglages fait
 * passer de l'une à l'autre. Rien n'est perdu tant que la nouvelle n'a pas
 * fait ses preuves ; le jour où elle les a faites, on retire l'ancienne.
 */

import { useCallback, useEffect, useState } from 'react'

export type UiMode = 'classic' | 'next'

const KEY = 'perso-board:ui'

function read(): UiMode {
  try {
    return localStorage.getItem(KEY) === 'next' ? 'next' : 'classic'
  } catch {
    // Mode privé, stockage refusé : l'interface historique, qui ne surprend personne.
    return 'classic'
  }
}

export function useUiMode() {
  const [mode, setModeState] = useState<UiMode>(read)

  useEffect(() => {
    try {
      localStorage.setItem(KEY, mode)
    } catch {
      /* Sans importance : le choix ne survivra pas au rechargement, c'est tout. */
    }
  }, [mode])

  const setMode = useCallback((next: UiMode) => setModeState(next), [])
  return { mode, setMode }
}
