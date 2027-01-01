import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { toast } from 'sonner'
import { dark } from '@clerk/themes'
import { AppToaster } from '@/components/ui/app-toaster'

vi.mock('@/components/providers/ThemeProvider', () => ({ useTheme: () => ({ theme: 'dark' }) }))
const clerk = vi.hoisted(() => ({ props: {} as { appearance?: { baseTheme?: unknown } } }))
vi.mock('@clerk/nextjs', () => ({ ClerkProvider: (props: object) => { clerk.props = props; return null } }))
afterEach(cleanup)

it('shows a toast from before the toaster had loaded, once and as it was sent', async () => {
  render(<AppToaster />)
  toast.error('Pick failed', { description: 'Try again' })
  toast.dismiss(toast('Closed early'))
  const early = await screen.findByText('Pick failed')
  expect(early.closest('[data-sonner-toast]')).toHaveAttribute('data-type', 'error')
  expect(screen.getByText('Try again')).toBeInTheDocument()

  act(() => { toast.success('Saved') })
  expect(await screen.findByText('Saved')).toBeInTheDocument()
  expect(screen.getAllByText('Pick failed')).toHaveLength(1)
  expect(screen.queryByText('Closed early')).toBeNull()
})

it("gives Clerk its own dark theme, unchanged", async () => {
  const { ClerkAppearanceProvider } = await import('@/components/providers/ClerkAppearanceProvider')
  document.documentElement.classList.add('dark')
  render(<ClerkAppearanceProvider>{null}</ClerkAppearanceProvider>)
  document.documentElement.classList.remove('dark')
  expect(clerk.props.appearance?.baseTheme).toEqual(dark)
})
