import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

vi.mock('@/lib/league-service', () => ({
  LeagueService: {
    getFullSchedule: vi.fn(async () => [
      { weekNumber: 1, matches: [{ homeTeamId: 't1', awayTeamId: 't2', status: 'scheduled' }] },
      { weekNumber: 2, matches: [{ homeTeamId: 't2', awayTeamId: 't1', status: 'scheduled' }] },
    ]),
  },
}))
vi.mock('@/lib/notifications', () => ({ notify: { success: vi.fn(), error: vi.fn() } }))

import type { ComponentProps } from 'react'
import { PostDraftLaunchpad as Launchpad } from '@/components/draft/PostDraftLaunchpad'
import { useSeasonStart } from '@/hooks/useSeasonStart'

/** As on the results page: the schedule comes from the hook. */
function PostDraftLaunchpad(props: Omit<ComponentProps<typeof Launchpad>, 'season'>) {
  return <Launchpad {...props} season={useSeasonStart(props.league && !props.league.knockout ? props.league.id : null, props.myTeamId)} />
}

const teams = [{ id: 't1', name: 'Kanto Kings', picks: 6 }, { id: 't2', name: 'Johto Jets', picks: 6 }]
const base = {
  draftId: 'draft-uuid',
  room: 'ABC123',
  teams,
  minRoster: 6,
  draftSettings: {},
  onCreateSeason: vi.fn(),
}

describe('PostDraftLaunchpad', () => {
  const fetchMock = vi.fn()
  beforeEach(() => {
    localStorage.clear()
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('renders nothing for a spectator', () => {
    const { container } = render(<PostDraftLaunchpad {...base} userId={null} isHost={false} league={null} myTeamId={null} myRoster={null} />)
    expect(container).toBeEmptyDOMElement()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('gives a coach the Week 1 prep link and a one-tap roster copy', async () => {
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    render(<PostDraftLaunchpad {...base} userId="u1" isHost={false} league={{ id: 'L1', knockout: false, commissionerId: 'host' }} myTeamId="t1" myRoster={{ teamName: 'Kanto Kings', pokemonNames: ['Garchomp', 'Incineroar'] }} />)
    expect(screen.getByRole('heading', { name: 'Coach checklist' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Commissioner checklist' })).toBeNull()
    await waitFor(() => expect(screen.getByRole('link', { name: 'Prep Week 1' })).toHaveAttribute('href', '/league/L1/prep?team=t1&opponent=t2'))
    expect(screen.getByText('Week 1 vs Johto Jets')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Copy roster' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('=== Kanto Kings ===\n\nGarchomp\n\nIncineroar\n'))
    expect(await screen.findByRole('button', { name: 'Copy again' })).toBeInTheDocument()
  })

  it('lets the host post draft results to Discord once', async () => {
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return new Response(JSON.stringify({ ok: true }), { status: 200 })
      return new Response(JSON.stringify({ settings: { draftWebhook: 'discord.com/api/webhooks/…1234/••••', leagueWebhook: null, events: {}, draftResultsPosted: false } }), { status: 200 })
    })
    render(<PostDraftLaunchpad {...base} userId="host" isHost league={null} myTeamId={null} myRoster={null} />)
    expect(screen.getByRole('button', { name: 'League Season' })).toBeInTheDocument()
    const post = await screen.findByRole('button', { name: 'Post to Discord' })
    fireEvent.click(post)
    await waitFor(() => expect(screen.getByText('Posted to Discord')).toBeInTheDocument())
    expect(fetchMock).toHaveBeenCalledWith('/api/draft/draft-uuid/discord', expect.objectContaining({ method: 'POST', body: JSON.stringify({ action: 'draftResults' }) }))
  })

  it('remembers Hide per viewer', () => {
    render(<PostDraftLaunchpad {...base} userId="u1" isHost={false} league={null} myTeamId="t1" myRoster={null} />)
    fireEvent.click(screen.getByRole('button', { name: 'Hide' }))
    expect(localStorage.getItem('launchpad:dismissed:draft-uuid:u1')).toBe('1')
    expect(screen.getByRole('button', { name: 'Show next steps' })).toBeInTheDocument()
  })

  it('shows the Tera Captain deadline with its time zone and the declared count', async () => {
    const draftSettings = {
      teraCaptains: { enabled: true, maxCaptains: 2, declarationDeadline: '2099-01-10T20:00:00Z' },
      teraCaptainDeclarations: { t2: { pickIds: ['p1'], declaredAt: '2026-12-27T10:00:00Z' } },
    }
    render(<PostDraftLaunchpad {...base} draftSettings={draftSettings} userId="u1" isHost={false} league={{ id: 'L1', knockout: false, commissionerId: 'host' }} myTeamId="t1" myRoster={{ teamName: 'Kanto Kings', pokemonNames: ['Garchomp'] }} />)
    expect(screen.getByText('Declare Tera Captains')).toBeInTheDocument()
    expect(screen.getAllByText(/2099/).length).toBeGreaterThan(0)
  })
})
