import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderToString } from 'react-dom/server'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

// The server render: Clerk has not loaded and no browser storage is read.
const auth = vi.hoisted(() => ({ user: null as null | { id: string; user_metadata: object }, loading: true }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('@/components/layout/SidebarLayout', () => ({ SidebarLayout: ({ children }: { children: ReactNode }) => <>{children}</> }))
vi.mock('@/lib/pokemon-api', async (original) => ({ ...await original<typeof import('@/lib/pokemon-api')>(), fetchPokemonForFormat: async () => [] }))

import { MockDraft } from '@/components/mock-draft/MockDraft'
import { LeagueWizard } from '@/components/start-league/LeagueWizard'
import { MOCK_STORAGE_KEY } from '@/lib/mock-draft/slot'
import { restoringScript } from '@/lib/restoring'
import { WIZARD_KEY } from '@/lib/wizard-storage'

const mock = (ui: ReactNode) => <QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>
const root = document.documentElement
afterEach(() => { sessionStorage.clear(); localStorage.clear(); root.removeAttribute('data-restoring'); auth.user = null; auth.loading = true })

describe('first paint without JavaScript', () => {
  it('the server sends the mock draft setup, and only a loading line for an instant start', () => {
    expect(renderToString(mock(<MockDraft slot="3" />))).toContain('Start mock draft')
    const instant = renderToString(mock(<MockDraft instant />))
    expect(instant).toContain('Preparing your draft')
    expect(instant).not.toContain('Start mock draft')
  })

  it('the server sends step 1 of the wizard, with the sign-in notice only for a visitor', () => {
    const visitor = renderToString(<LeagueWizard signedIn={false} />)
    expect(visitor).toContain('Next: Draft')
    expect(visitor).toContain('sign in at the end')
    expect(renderToString(<LeagueWizard signedIn />)).not.toContain('sign in at the end')
  })

  it('the inline script marks the page only when there is a save', () => {
    const run = () => new Function(restoringScript('localStorage', MOCK_STORAGE_KEY))()
    run()
    expect(root).not.toHaveAttribute('data-restoring')
    localStorage.setItem(MOCK_STORAGE_KEY, '{}')
    run()
    expect(root).toHaveAttribute('data-restoring')
    render(mock(<MockDraft />))
    expect(root).not.toHaveAttribute('data-restoring')
  })

  it('an account\'s saved setup stays hidden and untouched until Clerk says who is here', async () => {
    const saved = JSON.stringify({ step: 2, teams: 6, owner: 'ash' })
    sessionStorage.setItem(WIZARD_KEY, saved)
    const view = render(<LeagueWizard signedIn />)
    expect(root).toHaveAttribute('data-restoring')
    expect(sessionStorage.getItem(WIZARD_KEY)).toBe(saved)
    Object.assign(auth, { user: { id: 'ash', user_metadata: {} }, loading: false })
    view.rerender(<LeagueWizard signedIn />)
    expect(await screen.findByLabelText('Teams')).toHaveValue('6')
    expect(root).not.toHaveAttribute('data-restoring')
  })

  it('a page whose JavaScript never starts shows the form in the end and keeps the save', () => {
    vi.useFakeTimers()
    try {
      sessionStorage.setItem(WIZARD_KEY, '{corrupt')
      new Function(restoringScript('sessionStorage', WIZARD_KEY))()
      vi.advanceTimersByTime(10_000)
      expect(root).toHaveAttribute('data-restoring')
      vi.advanceTimersByTime(10_000)
      expect(root).not.toHaveAttribute('data-restoring')
      expect(sessionStorage.getItem(WIZARD_KEY)).toBe('{corrupt')
    } finally { vi.useRealTimers() }
  })

  it('a start after that limit still restores the save, and React waiting for Clerk is not cut short', () => {
    vi.useFakeTimers()
    try {
      const saved = JSON.stringify({ step: 2, teams: 6, owner: 'ash' })
      sessionStorage.setItem(WIZARD_KEY, saved)
      const script = () => new Function(restoringScript('sessionStorage', WIZARD_KEY))()
      script()
      vi.advanceTimersByTime(20_000)
      const view = render(<LeagueWizard signedIn />)
      expect(root).toHaveAttribute('data-restoring')
      expect(sessionStorage.getItem(WIZARD_KEY)).toBe(saved)
      view.unmount()

      script()
      const second = render(<LeagueWizard signedIn />)
      act(() => { vi.advanceTimersByTime(9_000) })
      expect(root).toHaveAttribute('data-restoring')
      // No answer after 10 s: an empty form that works, and the save stays where it is, unseen.
      act(() => { vi.advanceTimersByTime(11_000) })
      expect(root).not.toHaveAttribute('data-restoring')
      expect(screen.getByRole('button', { name: 'Next: Draft' })).toBeEnabled()
      expect(sessionStorage.getItem(WIZARD_KEY)).toBe(saved)
      Object.assign(auth, { user: { id: 'ash', user_metadata: {} }, loading: false })
      second.rerender(<LeagueWizard signedIn />)
      expect(screen.getByLabelText('Teams')).toHaveValue('6')
      expect(root).not.toHaveAttribute('data-restoring')
    } finally { vi.useRealTimers() }
  })

  it('without an answer from Clerk the wizard can be filled in to the last step, which offers a reload', () => {
    vi.useFakeTimers()
    try {
      sessionStorage.setItem(WIZARD_KEY, JSON.stringify({ step: 2, teams: 6, owner: 'ash' }))
      const view = render(<LeagueWizard signedIn />)
      act(() => { vi.advanceTimersByTime(11_000) })
      fireEvent.click(screen.getByRole('button', { name: 'Next: Draft' }))
      fireEvent.change(screen.getByLabelText('Teams'), { target: { value: '12' } })
      fireEvent.click(screen.getByRole('button', { name: 'Next: Invite' }))
      expect(screen.getByRole('alert')).toHaveTextContent('Your choices are kept')
      expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled()
      view.unmount()
      // The reload: what was typed is there at once, and goes to the account that signs in.
      render(<LeagueWizard signedIn />)
      expect(screen.getByText(/12 teams/)).toBeInTheDocument()
      expect(JSON.parse(sessionStorage.getItem(WIZARD_KEY)!)).toMatchObject({ owner: null, teams: 12 })
    } finally { vi.useRealTimers() }
  })

  it('a corrupt save opens the empty form', () => {
    sessionStorage.setItem(WIZARD_KEY, '{corrupt')
    new Function(restoringScript('sessionStorage', WIZARD_KEY))()
    render(<LeagueWizard signedIn />)
    expect(root).not.toHaveAttribute('data-restoring')
    expect(screen.getByRole('button', { name: 'Next: Draft' })).toBeEnabled()
  })

  it('step 3 offers no sign-in link until Clerk has answered', () => {
    sessionStorage.setItem(WIZARD_KEY, JSON.stringify({ step: 3 })) // made signed out, so it has no owner yet
    const view = render(<LeagueWizard signedIn />)
    expect(screen.queryByRole('link', { name: 'Sign in to get the link' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Checking your account…' })).toBeDisabled()
    expect(screen.queryByText(/A free account owns the room/)).toBeNull()
    auth.loading = false
    view.rerender(<LeagueWizard signedIn />)
    expect(screen.getByRole('link', { name: 'Sign in to get the link' })).toBeInTheDocument()
  })
})
