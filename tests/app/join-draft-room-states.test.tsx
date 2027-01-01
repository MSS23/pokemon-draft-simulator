import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const h = vi.hoisted(() => ({
  push: vi.fn(), joinDraft: vi.fn(), joinAsSpectator: vi.fn(), inviteViewed: vi.fn(), joinFailed: vi.fn(), name: 'Ash',
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: h.push }), useSearchParams: () => new URLSearchParams('code=ABC123') }))
vi.mock('@/contexts/AuthContext', () => {
  const user = { id: 'user_1', email: 'ash@b.c', user_metadata: {} }
  return { useAuth: () => ({ user, loading: false }) }
})
vi.mock('@/lib/supabase', () => ({
  supabase: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { display_name: h.name }, error: null }) }) }) }) },
}))
vi.mock('@/components/layout/SidebarLayout', () => ({ SidebarLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }))
vi.mock('@/lib/logger', () => ({ createLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }) }))
vi.mock('@/lib/draft-service', () => ({ DraftService: { joinAsSpectator: h.joinAsSpectator, joinDraft: h.joinDraft } }))
vi.mock('@/lib/draft-access', () => ({ grantDraftAccess: vi.fn() }))
vi.mock('@/lib/analytics', () => ({ analytics: { inviteViewed: h.inviteViewed, joinFailed: h.joinFailed } }))

import JoinDraftPage from '@/app/join-draft/page'

const room = (over: object) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
  hasPassword: false, currentTeams: 2, maxTeams: 4, draftType: 'snake', timeLimit: 60, status: 'waiting', ...over,
}))))

beforeEach(() => { vi.clearAllMocks(); h.name = 'Ash' })

describe('JoinDraftPage signed in: room states', () => {
  it.each([
    ['This draft is full', 'Full', { currentTeams: 4 }, 'waiting', true],
    ['This draft has already started', 'Drafting now', { status: 'active' }, 'active', false],
    ['This draft has already started', 'Paused', { status: 'paused' }, 'paused', false],
    ['This draft has finished', 'Finished', { status: 'completed' }, 'completed', false],
  ])('says "%s" (%s) and offers only Spectate', async (title, badge, over, status, full) => {
    room(over)
    render(<JoinDraftPage />)
    expect(await screen.findByText(title)).toBeVisible()
    expect(screen.getByText(badge)).toBeVisible()
    expect(screen.queryByText('Draft Found!')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Join Draft' })).toBeNull()
    expect(screen.queryByLabelText('Team Name')).toBeNull()
    await waitFor(() => expect(h.inviteViewed).toHaveBeenCalledExactlyOnceWith({ roomCode: 'ABC123', signedIn: true, status, full }))
    h.joinAsSpectator.mockResolvedValue({})
    await userEvent.click(screen.getByRole('button', { name: /spectate/i }))
    await waitFor(() => expect(h.push).toHaveBeenCalledWith('/draft/abc123?spectator=true'))
  })

  it('sends a player of a started draft back to the room', async () => {
    room({ status: 'active', hasTeam: true })
    render(<JoinDraftPage />)
    await userEvent.click(await screen.findByRole('button', { name: 'Open draft room' }))
    expect(h.push).toHaveBeenCalledWith('/draft/abc123')
    expect(screen.queryByRole('button', { name: /spectate/i })).toBeNull()
  })
})

describe('JoinDraftPage signed in: team name', () => {
  it('suggests an editable name and joins with it', async () => {
    room({})
    h.joinDraft.mockResolvedValue({})
    render(<JoinDraftPage />)
    const field = await screen.findByLabelText('Team Name')
    await waitFor(() => expect(field).toHaveValue("Ash's Team"))
    await userEvent.click(screen.getByRole('button', { name: 'Join Draft' }))
    await waitFor(() => expect(h.joinDraft).toHaveBeenCalledWith(expect.objectContaining({ teamName: "Ash's Team" })))
  })

  it('keeps the suggestion within 50 characters and leaves a cleared field empty', async () => {
    room({})
    h.name = 'x'.repeat(50)
    render(<JoinDraftPage />)
    const field = await screen.findByLabelText('Team Name') as HTMLInputElement
    await waitFor(() => expect(field.value).toBe(`${'x'.repeat(43)}'s Team`))
    await userEvent.clear(field)
    expect(field).toHaveValue('')
  })

  it('reports a failed join and keeps the name', async () => {
    room({})
    h.joinDraft.mockRejectedValue(new Error('Team name "Aces" is already taken'))
    render(<JoinDraftPage />)
    const field = await screen.findByLabelText('Team Name')
    await userEvent.clear(field)
    await userEvent.type(field, 'Aces')
    await userEvent.click(screen.getByRole('button', { name: 'Join Draft' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('already taken')
    expect(field).toHaveValue('Aces')
    expect(h.joinFailed).toHaveBeenCalledWith({ roomCode: 'ABC123', error: 'Team name "Aces" is already taken' })
  })
})
