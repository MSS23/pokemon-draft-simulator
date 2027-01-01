'use client'

import { useEffect, useRef, type ReactNode } from 'react'

/**
 * A form that opens away from the button that opened it: it scrolls into view and takes the focus, and gives the
 * focus back when it closes. Give it a `key` per item, so opening another item reveals it again.
 */
export function Reveal({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    ref.current?.scrollIntoView?.({ block: 'start' })
    ref.current?.focus({ preventScroll: true })
    return () => {
      // The browser moves the focus to the body when the focused form goes away.
      if (document.activeElement === document.body) opener?.focus?.()
    }
  }, [])

  return (
    <div ref={ref} role="group" aria-label={label} tabIndex={-1} className="scroll-mt-32 rounded-xl">
      {children}
    </div>
  )
}
