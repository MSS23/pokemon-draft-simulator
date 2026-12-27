/**
 * "My team (Showdown)" card: the full drafted roster (sets where built, species otherwise),
 * the Build team as the default when one is chosen, Copy, Reset to my Build, and league-rule flags.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MyTeamCard } from '@/components/prep/MyTeamCard'
import { LeagueRulesProvider } from '@/components/prep/LeagueRulesContext'
import { readLeagueRules } from '@/lib/league-rules/schema'
import { parsePokePaste } from '@/lib/pokepaste-parser'
import type { PrepMon } from '@/lib/prep/types'

vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => true, useIsMobile: () => false }))

const SPECIES = ['garchomp', 'incineroar', 'amoonguss', 'dragonite', 'kingambit', 'rotom-wash', 'tyranitar', 'volcarona', 'sylveon', 'cinderace']
const roster: PrepMon[] = SPECIES.map((name, i) => ({
  pickId: `p${i}`, pokemonId: String(i), name, types: [], abilities: [], stats: null,
  // Three of ten have sets.
  ...(i < 3 && { set: { name, item: 'Sitrus Berry', ability: 'Intimidate', moves: ['Protect'], evs: {}, ivs: {} } }),
}))
const paste = () => (screen.getByLabelText('My team (Showdown) paste') as HTMLTextAreaElement).value

afterEach(() => vi.unstubAllGlobals())

describe('MyTeamCard', () => {
  it('lists all ten drafted Pokemon, three with sets, and names the ones that need a set', () => {
    render(<MyTeamCard mine={roster} chosen={[]} />)
    expect(parsePokePaste(paste())).toHaveLength(10)
    expect(screen.getByText('10 Pokémon · 3 with sets')).toBeInTheDocument()
    expect(document.querySelector('[data-needs-set]')!.textContent).toBe(
      'Species only, needs a set in Build: Dragonite, Kingambit, Rotom-Wash, Tyranitar, Volcarona, Sylveon, Cinderace.')
  })

  it('defaults to the chosen Build team and offers the full roster', () => {
    render(<MyTeamCard mine={roster} chosen={['p1', 'p0']} />)
    expect(screen.getByRole('button', { name: 'Build team (2)' })).toHaveAttribute('aria-pressed', 'true')
    expect(parsePokePaste(paste()).map(s => s.name)).toEqual(['incineroar', 'garchomp'])
    fireEvent.click(screen.getByRole('button', { name: 'Full roster (10)' }))
    expect(parsePokePaste(paste())).toHaveLength(10)
  })

  it('keeps an edit until Reset to my Build, and copies what is shown', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    render(<MyTeamCard mine={roster.slice(0, 2)} chosen={[]} />)
    const original = paste()
    fireEvent.change(screen.getByLabelText('My team (Showdown) paste'), { target: { value: 'Garchomp' } })
    expect(screen.getByText(/· edited/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Copy my team' }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Copied.'))
    expect(writeText).toHaveBeenCalledWith('Garchomp')
    fireEvent.click(screen.getByRole('button', { name: 'Reset to my Build' }))
    expect(paste()).toBe(original)
    expect(screen.queryByRole('button', { name: 'Reset to my Build' })).toBeNull()
  })

  it('flags a league rule but keeps the team filled', () => {
    const rules = readLeagueRules({
      complexBans: [{ id: 'b1', scope: { kind: 'pokemon', names: ['Garchomp'] }, target: 'item', values: ['Sitrus Berry'] }],
    })
    render(
      <LeagueRulesProvider value={{ rules, captainNames: [] }}>
        <MyTeamCard mine={roster.slice(0, 1)} chosen={[]} />
      </LeagueRulesProvider>,
    )
    expect(paste()).toContain('@ Sitrus Berry')
    expect(document.querySelector('[data-league-flags]')!.textContent).toContain('Check these league rules')
  })

  it('renders nothing without drafted Pokemon', () => {
    const { container } = render(<MyTeamCard mine={[]} chosen={[]} />)
    expect(container.innerHTML).toBe('')
  })
})
