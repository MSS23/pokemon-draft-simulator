import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

const getTeamScoutingData = vi.fn()
vi.mock('@/lib/league-service', () => ({ LeagueService: { getTeamScoutingData: (...a: unknown[]) => getTeamScoutingData(...a) } }))

import { OpponentScouting } from '@/components/prep/doc/OpponentScouting'

afterEach(() => { cleanup(); getTeamScoutingData.mockReset() })

describe('OpponentScouting', () => {
  it('shows an empty state before any completed report', async () => {
    getTeamScoutingData.mockResolvedValue({ matches: [], legacy: new Map(), picks: new Map() })
    render(<OpponentScouting leagueId="L1" opponentTeamId="opp" opponentName="Johto Jets" />)
    expect(await screen.findByText('No completed match reports for Johto Jets yet.')).toBeInTheDocument()
  })

  it('lists what was seen in play, labelled as inferred, with a link to the match', async () => {
    getTeamScoutingData.mockResolvedValue({
      matches: [{ id: 'm1', week_number: 2, status: 'completed', home_team_id: 'opp', away_team_id: 'me', notes: null, youtube_url: 'https://www.youtube.com/watch?v=abc123DEF45' }],
      legacy: new Map([['m1', { 'pick-chomp': { k: 2, d: 1 } }]]),
      picks: new Map([['pick-chomp', { name: 'Garchomp', pokemonId: '445' }]]),
    })
    render(<OpponentScouting leagueId="L1" opponentTeamId="opp" opponentName="Johto Jets" />)
    expect(await screen.findByText('Garchomp')).toBeInTheDocument()
    expect(screen.getAllByText(/Seen scoring or fainting/).length).toBeGreaterThan(0)
    expect(screen.getByRole('link', { name: /Week 2/ })).toHaveAttribute('href', '/league/L1/matchup/m1')
    expect(screen.getByText(/prep, Build sets and team sheets are never shown/)).toBeInTheDocument()
  })
})
