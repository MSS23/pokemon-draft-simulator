'use client'

import { useEffect, useState } from 'react'
import { useTheme } from '@/components/providers/ThemeProvider'

type Sonner = typeof import('sonner')

/**
 * Bottom right, above whatever bar is on the page (`--toast-bottom` in globals.css), in the app's own card colours.
 * Sonner (9 KB and a style sheet) comes after the page has started.
 */
export function AppToaster() {
  const { theme } = useTheme()
  const [sonner, setSonner] = useState<Sonner | null>(null)

  useEffect(() => {
    let retry: ReturnType<typeof setTimeout>
    const load = () => { import('sonner').then(setSonner, () => { retry = setTimeout(load, 5000) }) }
    load()
    return () => clearTimeout(retry)
  }, [])

  // A toast from before the Toaster listened is only in sonner's own list: send it again under the same id.
  useEffect(() => {
    sonner?.toast.getToasts().forEach((early) => { if ('title' in early) sonner.toast.message(early.title, early) })
  }, [sonner])

  if (!sonner) return null
  return (
    <sonner.Toaster
      theme={theme}
      position="bottom-right"
      visibleToasts={2}
      closeButton
      offset={{ bottom: 'var(--toast-bottom)', right: '1rem' }}
      mobileOffset={{ bottom: 'var(--toast-bottom)', left: '0.75rem', right: '0.75rem' }}
      style={{
        '--normal-bg': 'hsl(var(--card))',
        '--normal-border': 'hsl(var(--border))',
        '--normal-text': 'hsl(var(--card-foreground))',
      } as React.CSSProperties}
    />
  )
}
