import { useCallback, useRef } from 'react'

/**
 * Ref for a sticky or fixed bar: publishes its rendered height as a CSS variable on <html>, so
 * offsets, scroll padding and toasts clear it. Unmounting restores the default from globals.css.
 */
export function useMeasuredHeight(cssVar: `--${string}`): (el: HTMLElement | null) => void {
  const observer = useRef<ResizeObserver | null>(null)
  return useCallback((el: HTMLElement | null) => {
    const root = document.documentElement
    observer.current?.disconnect()
    observer.current = null
    if (!el) {
      root.style.removeProperty(cssVar)
      return
    }
    const measure = () => root.style.setProperty(cssVar, `${el.offsetHeight}px`)
    // The observer reports the first size after layout and before paint; reading it here would force a layout (400 ms on a slow phone).
    if (typeof ResizeObserver === 'undefined') return measure()
    observer.current = new ResizeObserver(measure)
    observer.current.observe(el)
  }, [cssVar])
}
