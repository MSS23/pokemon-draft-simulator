import { describe, it, expect } from 'vitest'
import { isLeagueTitle } from '@/lib/player-profile-service'

describe('isLeagueTitle', () => {
  it('counts an explicit first place', () => {
    expect(isLeagueTitle({ final_placement: 1, current_rank: 3, league_status: 'completed' })).toBe(true)
  })
  it('counts rank 1 in a completed league without placements', () => {
    expect(isLeagueTitle({ final_placement: null, current_rank: 1, league_status: 'completed' })).toBe(true)
  })
  it('does not count leading a league that is still running', () => {
    expect(isLeagueTitle({ final_placement: null, current_rank: 1, league_status: 'active' })).toBe(false)
  })
  it('does not count rank 1 when the final placement says otherwise', () => {
    expect(isLeagueTitle({ final_placement: 2, current_rank: 1, league_status: 'completed' })).toBe(false)
  })
})
