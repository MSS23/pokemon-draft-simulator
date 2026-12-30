import { useEffect } from 'react'

/**
 * Publishes `--vv-top`: how far the visible part of the page starts below the layout viewport,
 * and `--vv-bottom`: how much of the layout viewport is hidden below it (the keyboard).
 * Phones pan the page like this when the keyboard opens, which would carry a fixed bar off screen.
 */
export function useVisualViewportTop() {
  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    const root = document.documentElement
    // Zoomed in by hand is not a keyboard: leave the bar at the top of the page.
    const publish = () => {
      const px = (value: number) => `${viewport.scale > 1.01 ? 0 : Math.max(0, Math.round(value))}px`
      root.style.setProperty('--vv-top', px(viewport.offsetTop))
      root.style.setProperty('--vv-bottom', px(root.clientHeight - viewport.offsetTop - viewport.height))
    }
    publish()
    viewport.addEventListener('resize', publish)
    viewport.addEventListener('scroll', publish)
    return () => {
      viewport.removeEventListener('resize', publish)
      viewport.removeEventListener('scroll', publish)
      root.style.removeProperty('--vv-top')
      root.style.removeProperty('--vv-bottom')
    }
  }, [])
}
