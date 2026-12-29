'use client'

import { Toaster } from 'sonner'
import { useTheme } from '@/components/providers/ThemeProvider'

/** Bottom right, above whatever bar is on the page (`--toast-bottom` in globals.css), in the app's own card colours. */
export function AppToaster() {
  const { theme } = useTheme()
  return (
    <Toaster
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
