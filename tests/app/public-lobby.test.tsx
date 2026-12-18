import type { ReactNode } from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import LobbyPage from '@/app/lobby/page'

const mocks = vi.hoisted(() => ({ drafts: vi.fn(), leagues: vi.fn() }))
vi.mock('@/lib/draft-history-service', () => ({ getPublicDrafts: mocks.drafts }))
vi.mock('@/lib/league-service', () => ({ LeagueService: { getLobbyLeagues: mocks.leagues } }))
vi.mock('@/components/layout/SidebarLayout', () => ({ SidebarLayout: ({ children }: { children: ReactNode }) => <>{children}</> }))

function showLobby() {
  const client = new QueryClient({ defaultOptions: { queries: { retryDelay: 0, gcTime: 0 } } })
  return render(<QueryClientProvider client={client}><LobbyPage /></QueryClientProvider>)
}

describe('finding a public draft', () => {
  beforeEach(() => {
    const draft = { status: 'setup', currentTeams: 3, maxTeams: 4, format: 'snake', updatedAt: new Date().toISOString() }
    mocks.drafts.mockReset().mockResolvedValue([
      { ...draft, roomCode: 'FULL01', currentTeams: 4, name: 'At capacity' },
      { ...draft, roomCode: 'OLD001', name: 'Last season', status: 'active', updatedAt: '2001-01-01' },
      { ...draft, roomCode: 'LIVE01', name: 'Summer', status: 'active' },
      { ...draft, roomCode: 'OPEN01', name: 'Autumn', hasPassword: true, formatId: 'vgc-reg-h' },
    ])
    mocks.leagues.mockReset().mockResolvedValue([])
  })

  it('counts joinable and live rooms separately, sorts open rooms first and links full rooms to spectate', async () => {
    showLobby()
    expect(await screen.findByText('1 open to join · 1 live now')).toBeVisible()
    expect(screen.getAllByRole('link', { name: /teams/ })[0]).toHaveAttribute('href', '/join-draft?code=OPEN01')
    expect(screen.getByText('1 seat left')).toBeVisible()
    expect(screen.getByText('Password required')).toBeVisible()
    expect(screen.getByRole('link', { name: /At capacity.*Full.*Watch/ })).toHaveAttribute('href', '/spectate/FULL01')
    fireEvent.click(screen.getByRole('button', { name: 'Live' }))
    expect(screen.getByText('Summer')).toBeVisible()
    expect(screen.queryByText('Last season')).toBeNull()
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '  open01  ' } })
    expect(screen.getByText(/No drafts match/)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    expect(screen.getByText('Autumn')).toBeVisible()
  })

  it('keeps watching separate from taking a seat, including idle and active rooms below capacity', async () => {
    showLobby()
    expect(await screen.findByRole('link', { name: 'Watch Autumn' })).toHaveAttribute('href', '/spectate/OPEN01')
    expect(screen.getByRole('link', { name: /Autumn.*Join/ })).toHaveAttribute('href', '/join-draft?code=OPEN01')
    expect(screen.getByRole('link', { name: /Summer.*Live.*Watch/ })).toHaveAttribute('href', '/spectate/LIVE01')
    expect(screen.getByRole('link', { name: /Last season.*Idle.*Watch/ })).toHaveAttribute('href', '/spectate/OLD001')
    expect(screen.queryByRole('link', { name: /Summer.*Join/ })).toBeNull()
  })

  it('does not turn server errors into empty results or erase a previously loaded room', async () => {
    mocks.leagues.mockRejectedValue(new Error('unavailable'))
    showLobby()
    expect(await screen.findByRole('alert')).toHaveTextContent(/leagues/)
    expect(screen.queryByText('No public leagues right now.')).toBeNull()
    mocks.drafts.mockRejectedValue(new Error('offline'))
    mocks.leagues.mockResolvedValue([])
    await waitFor(() => expect(screen.getByRole('button', { name: 'Refresh' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/refresh drafts/))
    expect(screen.getByText('Autumn')).toBeVisible()
  })
})
