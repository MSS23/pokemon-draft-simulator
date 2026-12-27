import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const rescheduleAction = vi.fn()
vi.mock('@/lib/league-service', () => ({
  LeagueService: {
    rescheduleAction: (...args: unknown[]) => rescheduleAction(...args),
    parseMatchNotes: (notes: string | null) => (notes ? JSON.parse(notes) : {}),
  },
}))
vi.mock('@/lib/notifications', () => ({ notify: { success: vi.fn(), error: vi.fn() } }))

import { RescheduleProposals } from '@/components/league/RescheduleProposals'
import { RescheduleUnavailableError } from '@/lib/match-reschedule'

const proposal = { id: 'p1', byTeamId: 'home', byUserId: 'ash', times: ['2030-01-02T20:00:00.000Z', '2030-01-03T18:00:00.000Z'], status: 'proposed', createdAt: '2026-12-27T12:00:00.000Z' }
const match = (notes: unknown = { reschedule: { proposals: [proposal] } }) => ({
  id: 'm1', status: 'scheduled', scheduledDate: null, notes: JSON.stringify(notes),
  homeTeam: { id: 'home', name: 'Kanto Kings', ownerId: 'ash' },
  awayTeam: { id: 'away', name: 'Johto Jets', ownerId: 'misty' },
})

afterEach(() => { cleanup(); rescheduleAction.mockReset() })

describe('RescheduleProposals', () => {
  it('shows the proposer a waiting note and no Accept button', () => {
    render(<RescheduleProposals match={match()} userId="ash" isCommissioner={false} onChange={vi.fn()} />)
    expect(screen.getByText('Kanto Kings proposed new times')).toBeInTheDocument()
    expect(screen.getByText('Waiting for Johto Jets to pick one.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull()
  })

  it('lets the other coach accept one time', async () => {
    rescheduleAction.mockResolvedValue({ notes: { reschedule: { proposals: [{ ...proposal, status: 'accepted' }] } }, scheduledDate: proposal.times[1] })
    const onChange = vi.fn()
    render(<RescheduleProposals match={match()} userId="misty" isCommissioner={false} onChange={onChange} />)
    fireEvent.click(screen.getAllByRole('button', { name: 'Accept' })[1])
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ scheduledDate: proposal.times[1] })))
    expect(rescheduleAction).toHaveBeenCalledWith('m1', { kind: 'accept', proposalId: 'p1', time: proposal.times[1] })
  })

  it('shows nothing to a spectator, even with an open proposal', () => {
    const { container } = render(<RescheduleProposals match={match()} userId="brock" isCommissioner={false} onChange={vi.fn()} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('gives the commissioner a direct Set time control', () => {
    render(<RescheduleProposals match={match({})} userId="oak" isCommissioner onChange={vi.fn()} />)
    expect(screen.queryByRole('button', { name: /Propose/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Set time' }))
    expect(screen.getByLabelText('Match time (commissioner)')).toHaveAttribute('name', 'reschedule-set-time')
  })

  it('tells a coach when proposals are not live yet', async () => {
    rescheduleAction.mockRejectedValue(new RescheduleUnavailableError())
    render(<RescheduleProposals match={match({})} userId="ash" isCommissioner={false} onChange={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Propose new times' }))
    fireEvent.change(screen.getByLabelText('Option 1'), { target: { value: '2030-01-02T20:00' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send proposal' }))
    expect(await screen.findByText('Proposing times is not live yet. Ask the commissioner to set the time.')).toBeInTheDocument()
  })
})
