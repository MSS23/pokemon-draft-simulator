import { useEffect } from 'react'

/**
 * While it is the viewer's pick the tab title says so: steady while the tab has
 * focus, alternating with the page title while it does not. The page title comes
 * back when the pick is made, the turn passes or the page closes.
 */
export function useTurnTitleFlash(active: boolean, label = 'Your pick') {
  useEffect(() => {
    if (!active) return
    const original = document.title
    const flash = `(!) ${label} – DraftPokemon`
    document.title = flash
    const id = setInterval(() => {
      document.title = document.hasFocus() || document.title !== flash ? flash : original
    }, 1000)
    return () => {
      clearInterval(id)
      document.title = original
    }
  }, [active, label])
}
