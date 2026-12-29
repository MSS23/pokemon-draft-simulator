import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

vi.mock('@/lib/notifications', () => ({ notify: { success: vi.fn(), error: vi.fn() } }))

import { DraftRecap, recapCard, type DraftRecapProps } from '@/components/draft/DraftRecap'
import { gradeDraft, type GradePick } from '@/lib/draft-grades'
import { freeAgentsHref } from '@/lib/free-agent-needs'
import type { PrepData } from '@/lib/prep/types'
import type { Pokemon } from '@/types'

const mon = (id: string, name: string, types: string[], speed: number, cost: number): GradePick => ({ id, name, types, abilities: [], speed, bst: 500, cost })
const props: DraftRecapProps = {
  draftName: 'Friday draft',
  teams: [
    { id: 'a', name: 'Alpha', coach: 'Ash', picks: [mon('149', 'dragonite', ['dragon', 'flying'], 80, 10), mon('445', 'garchomp', ['dragon', 'ground'], 102, 20), mon('373', 'salamence', ['dragon', 'flying'], 100, 20)] },
    { id: 'b', name: 'Bravo', picks: [mon('143', 'snorlax', ['normal'], 30, 20)] },
  ],
  pool: [{ id: '149', bst: 500, cost: 20 }, { id: '445', bst: 500, cost: 20 }],
  formatId: 'vgc-reg-h',
  draftType: 'points',
  budget: 100,
  viewerTeamId: 'a',
  prepData: { moves: {}, learnsets: {} } as unknown as PrepData,
  loading: false,
  retryMovepools: null,
  steps: { kind: 'room', build: '/prep?tab=build', prep: '/prep?opponent=b', prepLabel: 'Prep Week 1' },
  freeAgentsHref: gaps => freeAgentsHref('L1', gaps),
}

describe('DraftRecap', () => {
  afterEach(cleanup)

  it('shows the grade with its reasons, points spent and Speed groups', () => {
    render(<DraftRecap {...props} />)
    const mine = screen.getByRole('region', { name: 'Alpha' })
    expect(within(mine).getByRole('img', { name: /^Grade [A-D]$/ })).toBeInTheDocument()
    expect(mine).toHaveTextContent('50 of 100 points spent')
    expect(mine).toHaveTextContent('Paid 10 points less than the going rate')
    expect(mine).toHaveTextContent('Garchomp 102, Salamence 100')
  })

  it('links every gap, and all of them together, to filtered free agents', () => {
    render(<DraftRecap {...props} />)
    const gaps = screen.getByRole('region', { name: "Your team's gaps" })
    expect(within(gaps).getByRole('link', { name: /weak to Ice.*find free agents/ })).toHaveAttribute('href', '/league/L1/free-agents?need=resist-ice')
    expect(within(gaps).getByRole('link', { name: 'Find free agents for these gaps' }).getAttribute('href')).toMatch(/need=.*fakeout.*resist-ice/)
  })

  it('has no free agent links before there is a league', () => {
    render(<DraftRecap {...props} freeAgentsHref={null} />)
    expect(screen.queryByRole('link', { name: /free agents/ })).toBeNull()
  })

  it('lists steals with the team that got them', () => {
    render(<DraftRecap {...props} />)
    const steals = screen.getByRole('region', { name: 'Steals of the draft' })
    expect(within(steals).getAllByRole('listitem')).toHaveLength(1)
    expect(steals).toHaveTextContent('DragoniteAlpha')
    expect(steals).toHaveTextContent('paid 10, going rate 20')
  })

  it('copies the roster and links Build and Prep once, inside the grade card', async () => {
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    render(<DraftRecap {...props} />)
    const steps = within(within(screen.getByRole('region', { name: 'Alpha' })).getByRole('navigation', { name: 'Next steps' }))
    expect(steps.getByRole('link', { name: 'Build sets' })).toHaveAttribute('href', '/prep?tab=build')
    expect(steps.getByRole('link', { name: 'Prep Week 1' })).toHaveAttribute('href', '/prep?opponent=b')
    expect(screen.getAllByRole('link', { name: 'Build sets' })).toHaveLength(1)
    fireEvent.click(steps.getByRole('button', { name: 'Export roster (species only)' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining('=== Alpha ===')))
  })

  it('says which roles were not checked when movepools fail, and offers a retry instead of claiming full coverage', () => {
    const retryMovepools = vi.fn()
    const teams = [{ id: 'a', name: 'Alpha', picks: [mon('143', 'snorlax', ['normal'], 30, 20)] }]
    render(<DraftRecap {...props} teams={teams} prepData={null} retryMovepools={retryMovepools} />)
    const gaps = screen.getByRole('region', { name: "Your team's gaps" })
    expect(gaps).not.toHaveTextContent('Every key role is covered')
    expect(gaps).toHaveTextContent(/Not checked: Speed control, Fake Out, Redirection/)
    fireEvent.click(within(gaps).getByRole('button', { name: 'Try again' }))
    expect(retryMovepools).toHaveBeenCalled()
  })

  it('does not claim balance for two shared weaknesses: it names the threshold of three', () => {
    const teams = [{ id: 'a', name: 'Alpha', picks: [mon('25', 'pikachu', ['electric'], 90, 5), mon('26', 'raichu', ['electric'], 110, 10)] }]
    render(<DraftRecap {...props} teams={teams} />)
    const mine = screen.getByRole('region', { name: 'Alpha' })
    expect(mine).toHaveTextContent('No type hits 3 or more of the team while fewer resist it')
    expect(mine).toHaveTextContent('A type is listed when 3 or more are weak to it and fewer resist it')
    expect(mine).toHaveTextContent(/Defence \(20\): loses 5 points for each type that 3 or more/)
  })

  it('labels each score with its category, counts the weak and resisting Pokémon, and explains the letters', () => {
    render(<DraftRecap {...props} />)
    const mine = screen.getByRole('region', { name: 'Alpha' })
    expect(mine).toHaveTextContent(/Roles \d+\/40/)
    expect(mine).toHaveTextContent(/Defence 5\/20Ice: 3 weak, 0 resist; Dragon: 3 weak, 0 resist/)
    expect(mine).toHaveTextContent('Value 40/40')
    const how = screen.getByText('How grades work').closest('details')!
    expect(how).toHaveTextContent('A: 75 or more. B: 60 to 74. C: 45 to 59. D: under 45.')
    expect(how).toHaveTextContent('Paying the average scores 20, 10% less scores 40 and 10% more scores 0.')
  })

  it('opens a read-only list of matching free agents where there is no free agency page', () => {
    const agent = (id: string, name: string, type: string) => ({ id, name, types: [{ name: type }], abilities: [], cost: 12 }) as unknown as Pokemon
    render(<DraftRecap {...props} freeAgentsHref={null} previewAgents={[agent('9', 'blastoise', 'water'), agent('3', 'venusaur', 'grass')]} />)
    const gaps = within(screen.getByRole('region', { name: "Your team's gaps" }))
    fireEvent.click(gaps.getByRole('button', { name: /weak to Ice/ }))
    const preview = gaps.getByRole('status')
    expect(preview).toHaveTextContent('Blastoise')
    expect(preview).not.toHaveTextContent('Venusaur')
    expect(preview).toHaveTextContent('Preview only')
    expect(gaps.queryByRole('link')).toBeNull()
  })

  it('uses the same category labels on the share card', () => {
    const graded = gradeDraft(props.teams, { pool: props.pool, prepData: props.prepData, doubles: true, draftType: 'points' }).teams[0]
    const text = recapCard('Friday', props.teams[0], 0, graded, 100)!.reasons.map(r => r.text)
    expect(text).toHaveLength(3)
    expect(text[1]).toBe('Defence 5/20. Ice: 3 weak, 0 resist; Dragon: 3 weak, 0 resist; Fairy: 3 weak, 0 resist')
    expect(text[2]).toMatch(/^Value 40\/40\. Paid 10 points less/)
  })

  it('gives a spectator every team but no gaps, steps or share card', () => {
    render(<DraftRecap {...props} viewerTeamId={null} />)
    expect(screen.queryByRole('region', { name: "Your team's gaps" })).toBeNull()
    expect(screen.queryByRole('navigation')).toBeNull()
    expect(screen.queryByText('Draft recap card')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^Bravo/ }))
    expect(screen.getByText('Snorlax 30')).toBeInTheDocument()
  })

  it('hides points in a tiered draft', () => {
    const { container } = render(<DraftRecap {...props} draftType="tiered" />)
    expect(container).not.toHaveTextContent(/of 100 points spent|Steals of the draft|10 pts/)
  })

  it('waits for the data instead of showing a grade that changes, and offers a retry when it fails', () => {
    const retry = vi.fn()
    const { rerender } = render(<DraftRecap {...props} loading />)
    expect(screen.queryByRole('img', { name: /Grade/ })).toBeNull()
    rerender(<DraftRecap {...props} retry={retry} />)
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(retry).toHaveBeenCalled()
  })
})
