import { App } from './App'
import { NextShell } from './features/next/NextShell'
import { useUiMode } from './lib/uiMode'

/**
 * Le point d'entrée : il choisit laquelle des deux interfaces s'affiche.
 *
 * Les deux lisent le même store et la même base. Le choix se fait dans les
 * Réglages, d'un côté comme de l'autre — on peut donc revenir en arrière même
 * depuis la nouvelle.
 */
export function Root() {
  const { mode, setMode } = useUiMode()
  return mode === 'next' ? (
    <NextShell uiMode={mode} setUiMode={setMode} />
  ) : (
    <App uiMode={mode} setUiMode={setMode} />
  )
}
