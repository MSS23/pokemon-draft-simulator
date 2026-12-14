/**
 * League matchup page type chart: both sides, ability-aware, with the sheet's
 * OVR. WEAK verdict (resists incl. immunities vs weaknesses).
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MatchupTypeChart, typeVerdict, type TypeChartMon } from '@/components/league/MatchupTypeChart'

vi.mock('@/components/ui/pokemon-sprite', () => ({ PokemonSprite: () => null }))

const mon = (name: string, side: 'home' | 'away', types: string[], abilities: string[], spe: number): TypeChartMon => ({
  pickId: name, pokemonId: name, name, types, abilities, side, cost: 10,
  stats: { hp: 80, atk: 80, def: 80, spa: 80, spd: 80, spe },
})

const mons = [
  mon('rotom-wash', 'home', ['electric', 'water'], ['Levitate'], 86),
  mon('garchomp', 'home', ['dragon', 'ground'], ['Sand Veil', 'Rough Skin'], 102),
  mon('incineroar', 'away', ['fire', 'dark'], ['Blaze', 'Intimidate'], 60),
  mon('bronzong', 'away', ['steel', 'psychic'], ['Levitate', 'Heatproof', 'Heavy Metal'], 33),
]
const teams = { home: { name: 'Home Team', badge: '' }, away: { name: 'Away Team', badge: '' } }

const row = (team: string, type: string) =>
  screen.getByRole('region', { name: `${team} type chart` }).querySelector(`tr[data-type="${type}"]`)!

describe('MatchupTypeChart', () => {
  it('Levitate (only ability) makes Rotom-Wash immune to Ground', () => {
    render(<MatchupTypeChart mons={mons} teams={teams} />)
    const cells = row('Home Team', 'ground').querySelectorAll('td[data-cell]')
    expect(cells[0].textContent).toBe('0') // Rotom-Wash: 2x by type, 0 with Levitate
    expect(cells[1].textContent).toBe('') // Garchomp: neutral
  })

  it('a possible Levitate is starred and counted by type only', () => {
    render(<MatchupTypeChart mons={mons} teams={teams} />)
    const cells = row('Away Team', 'ground').querySelectorAll('td[data-cell]')
    expect(cells[0].textContent).toBe('2×') // Incineroar
    expect(cells[1].textContent).toBe('0*') // Bronzong: 2x by type, 0 with Levitate
    expect(row('Away Team', 'ground').querySelector('[data-verdict]')!.textContent).toBe('weak')
  })

  it('the tooltip lists every ability outcome', () => {
    const scizor = mon('scizor', 'home', ['steel', 'bug'], ['Heatproof', 'Flash Fire'], 65)
    render(<MatchupTypeChart mons={[scizor]} teams={teams} />)
    const cell = row('Home Team', 'fire').querySelector('td[data-cell]')!
    expect(cell.getAttribute('title')).toBe('4× by type; 2× with Heatproof; 0 with Flash Fire')
    expect(cell.querySelector('[aria-label]')!.getAttribute('aria-label')).toBe('if Heatproof or Flash Fire')
  })

  it('verdict row: resist when resists outnumber weaknesses, ntrl when equal', () => {
    render(<MatchupTypeChart mons={mons} teams={teams} />)
    // Home vs Ground: Rotom immune (resist), Garchomp neutral -> resist
    expect(row('Home Team', 'ground').querySelector('[data-verdict]')!.textContent).toBe('resist')
    // Home vs Ice: Rotom-Wash resists (water), Garchomp 4x -> 1 v 1 = ntrl
    expect(row('Home Team', 'ice').querySelector('[data-verdict]')!.textContent).toBe('ntrl')
    expect([typeVerdict(2, 1), typeVerdict(1, 1), typeVerdict(0, 2)]).toEqual(['weak', 'ntrl', 'resist'])
  })

  it('my team comes first, then the speed list fastest first, then the opponent', () => {
    render(<MatchupTypeChart mons={mons} teams={teams} mySide="away" />)
    const regions = screen.getAllByRole('region').map(r => r.getAttribute('aria-label'))
    expect(regions).toEqual(['Away Team type chart', 'Speed', 'Home Team type chart'])
    const speeds = screen.getByRole('region', { name: 'Speed' }).querySelectorAll('li')
    expect([...speeds].map(li => li.textContent?.match(/\d+$/)?.[0])).toEqual(['102', '86', '60', '33'])
  })

  it('every sideways-scrolling box that holds sr-only labels is relative, so it clips them (360px page overflow)', () => {
    const { container } = render(<MatchupTypeChart mons={mons} teams={teams} />)
    const boxes = [...container.querySelectorAll('.overflow-x-auto')].filter(b => b.querySelector('.sr-only'))
    expect(boxes.length).toBe(2)
    for (const b of boxes) expect(b.classList.contains('relative')).toBe(true)
  })
})
