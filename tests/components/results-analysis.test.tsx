/**
 * Draft results: read-only Team HQ for any team (Megas and forms resolved from
 * the merged dex index) and the "Prep a matchup" link.
 */
import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import type { Pokemon } from '@/types'
import { ResultsAnalysis, prepHref } from '@/components/draft/ResultsAnalysis'

vi.mock('@/components/ui/pokemon-sprite', () => ({ PokemonSprite: () => null }))
vi.mock('@/hooks/usePrepData', () => ({ usePrepData: () => ({ data: null, isLoading: false, error: null }) }))

const mon = (id: string, name: string, types: string[], s: number[], abilities: string[]): Pokemon => ({
  id, name, types: types.map(t => ({ name: t, color: '#888' })), abilities, sprite: '', cost: 0, isLegal: true,
  stats: { hp: s[0], attack: s[1], defense: s[2], specialAttack: s[3], specialDefense: s[4], speed: s[5], total: s.reduce((a, b) => a + b, 0) },
})
// Forms and Megas have PokeAPI ids above 10000 (pokemon_forms file, merged into usePokemonIndexById).
const index = new Map([
  ['10035', mon('10035', 'Charizard-Mega-Y', ['fire', 'flying'], [78, 104, 78, 159, 115, 100], ['Drought'])],
  ['10009', mon('10009', 'Rotom-Wash', ['electric', 'water'], [50, 65, 107, 105, 107, 86], ['Levitate'])],
  ['445', mon('445', 'Garchomp', ['dragon', 'ground'], [108, 130, 95, 80, 85, 102], ['Sand Veil', 'Rough Skin'])],
])
vi.mock('@/hooks/usePokemon', () => ({ usePokemonIndexById: () => ({ data: index }) }))

const teams = [
  { id: 't1', name: 'Alpha', budgetRemaining: 20 },
  { id: 't2', name: 'Bravo', budgetRemaining: 5 },
]
const picks = [
  { team_id: 't1', pokemon_id: '10035', cost: 30, pick_order: 1 },
  { team_id: 't2', pokemon_id: '445', cost: 25, pick_order: 2 },
  { team_id: 't1', pokemon_id: '10009', cost: 15, pick_order: 3 },
]
const base = { teams, picks, maxPicks: 6, budgetPerTeam: 100, leagueId: null, draftKey: 'ABCDEF' }

describe('ResultsAnalysis', () => {
  it("renders the viewer's team with its Mega and form", () => {
    render(<ResultsAnalysis {...base} viewerTeamId="t1" />)
    const hq = screen.getByRole('region', { name: 'Team HQ: Alpha' })
    expect(hq.textContent).toContain('Mega Charizard Y')
    expect(hq.textContent).toContain('Rotom-Wash')
    expect(hq.textContent).not.toContain('Garchomp')
    expect(screen.getByText('2/6')).toBeTruthy()
  })

  it('the picker switches team', () => {
    render(<ResultsAnalysis {...base} viewerTeamId={null} />)
    expect(screen.getByRole('region', { name: 'Team HQ: Alpha' })).toBeTruthy() // no viewer team: the first
    fireEvent.change(screen.getByLabelText('Team'), { target: { value: 't2' } })
    const hq = screen.getByRole('region', { name: 'Team HQ: Bravo' })
    expect(hq.textContent).toContain('Garchomp')
  })

  it('Prep a matchup goes to league prep when a league exists, else the draft prep page', () => {
    const { rerender } = render(<ResultsAnalysis {...base} viewerTeamId="t1" leagueId="lg-1" />)
    expect(screen.getByRole('link', { name: 'Prep a matchup' }).getAttribute('href')).toBe('/league/lg-1/prep')
    rerender(<ResultsAnalysis {...base} viewerTeamId="t1" />)
    expect(screen.getByRole('link', { name: 'Prep a matchup' }).getAttribute('href')).toBe('/draft/ABCDEF/prep?team=t1')
    expect(prepHref(null, 'ABCDEF', null)).toBe('/draft/ABCDEF/prep')
  })

  it('is collapsible on phones: hidden until Show is pressed', () => {
    render(<ResultsAnalysis {...base} viewerTeamId="t1" />)
    const body = document.getElementById('results-analysis-body')!
    expect(body.className).toContain('hidden md:block')
    fireEvent.click(screen.getByRole('button', { name: 'Show' }))
    expect(body.className).not.toContain('hidden')
  })
})
