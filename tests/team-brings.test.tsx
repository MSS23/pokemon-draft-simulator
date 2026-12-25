import { it, vi, expect } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { TeamBrings } from '@/components/league/TeamBrings'

vi.mock('@/lib/supabase', () => ({
  supabase: { from: () => ({
    select() { return this },
    eq() { return this },
    maybeSingle: () => ({ data: { settings: { seriesTotals: { m: { a: [0,1], b: [0,0] } } } } }),
    in: () => ({ data: [] })
  }) }
}))

it('separates confirmed series appearances from personal game notes', async () => {
  const key = 'prep:l:u:games:home:away:m'
  localStorage.setItem(key, JSON.stringify({ format: 1, games: [
    { theirs: { b: { role: 'lead' } } }, { theirs: { a: { role: 'back' } } }
  ] }))
  try {
    render(<TeamBrings userId="u" teamId="away" leagueId="l"
      fixtures={[{ matchId: 'm', opponentId: 'home', opponentName: 'Home', weekNumber: 1 }]}
      picks={[{ id: 'a', pokemonName: 'Heatran', pokemonId: '485' }, { id: 'b', pokemonName: 'Scrafty', pokemonId: '560' }]} />)
    await screen.findByText('Heatran')
    expect(screen.queryByText('Scrafty')).toBeNull()
    expect(screen.getAllByRole('option')).toHaveLength(2)
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '1' } })
    screen.getByText('Scrafty')
    screen.getByText('Lead')
    expect(screen.queryByText('Heatran')).toBeNull()
  } finally {
    localStorage.removeItem(key)
  }
})
