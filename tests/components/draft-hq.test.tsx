import { describe, expect, it, vi, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { Pokemon } from '@/types'
import type { PrepData } from '@/lib/prep/types'
import { TeamHQPanel } from '@/components/draft/hq/TeamHQPanel'
import { WhatIfFit } from '@/components/draft/hq/WhatIfFit'
import { RoleCoverage } from '@/components/draft/hq/RoleCoverage'
import { splitRoleTitle } from '@/components/draft/hq/RoleCard'
import { MobileTabBar } from '@/components/draft/room/MobileTabBar'
import { PoolQuickFilters } from '@/components/draft/room/PoolQuickFilters'
import { DEFAULT_POOL_FILTERS } from '@/components/draft/room/room-logic'

vi.mock('@/components/ui/pokemon-sprite', () => ({ PokemonSprite: () => null }))

const prepState: { data: PrepData | null; isLoading: boolean; error: Error | null } = { data: null, isLoading: false, error: null }
vi.mock('@/hooks/usePrepData', () => ({ usePrepData: () => prepState }))

const dataDir = join(__dirname, '..', '..', 'public', 'data')
const manifest = JSON.parse(readFileSync(join(dataDir, 'format-manifest.json'), 'utf8'))
const realPrep: PrepData = JSON.parse(readFileSync(join(dataDir, `prep_${manifest.prepDataHash}.json`), 'utf8'))

let nextId = 1
const mon = (name: string, types: string[], s: number[], abilities: string[], cost = 10): Pokemon => ({
  id: String(nextId++), name, types: types.map(t => ({ name: t, color: '#888' })), abilities, sprite: '', cost, isLegal: true,
  stats: { hp: s[0], attack: s[1], defense: s[2], specialAttack: s[3], specialDefense: s[4], speed: s[5], total: s.reduce((a, b) => a + b, 0) },
})

const SIX = [
  mon('Incineroar', ['fire', 'dark'], [95, 115, 90, 80, 90, 60], ['Blaze', 'Intimidate'], 19),
  mon('Sylveon', ['fairy'], [95, 65, 65, 110, 130, 60], ['Cute Charm', 'Pixilate'], 18),
  mon('Garchomp', ['dragon', 'ground'], [108, 130, 95, 80, 85, 102], ['Sand Veil', 'Rough Skin'], 15),
  mon('Bronzong', ['steel', 'psychic'], [67, 89, 116, 79, 116, 33], ['Levitate', 'Heatproof', 'Heavy Metal'], 8),
  mon('Dondozo', ['water'], [150, 100, 115, 65, 65, 35], ['Unaware', 'Oblivious', 'Water Veil'], 13),
  mon('Talonflame', ['fire', 'flying'], [78, 81, 71, 74, 69, 126], ['Flame Body', 'Gale Wings'], 9),
]
const TWELVE = [...SIX, ...SIX.map(p => ({ ...p, id: `${p.id}b` }))]

beforeEach(() => {
  prepState.data = null
  prepState.isLoading = false
  prepState.error = null
  window.localStorage.clear()
})

const firstBodyRowName = (table: HTMLElement) => within(table.querySelector('tbody tr') as HTMLElement).getByRole('rowheader').textContent

describe('TeamHQPanel', () => {
  it('renders an empty roster with the slot count and no matrix', () => {
    render(<TeamHQPanel teamName="Empty" roster={[]} budget={{ total: 100, left: 100 }} maxPicks={6} />)
    expect(screen.getByText('0/6')).toBeTruthy()
    expect(screen.getAllByText('No picks yet.').length).toBeGreaterThan(0)
    expect(screen.getByText('Inspired by TeamBirb / ScicleX\'s Master Prep Doc')).toBeTruthy()
  })

  it('renders 6 Pokemon: points, 18-row matrix, Speed sort by default, and re-sorts', () => {
    render(<TeamHQPanel teamName="Six" roster={SIX} budget={{ total: 110, left: 28 }} maxPicks={8} />)
    expect(screen.getByText('6/8')).toBeTruthy()
    expect(screen.getByText('82')).toBeTruthy() // spent 110 - 28
    const matrix = screen.getByRole('region', { name: 'Defence matrix' })
    expect(within(matrix).getAllByRole('rowheader')).toHaveLength(18)
    // Bronzong: Ground is "*" (Levitate is one of three abilities), not certain.
    expect(within(matrix).getAllByText('*').length).toBeGreaterThan(0)

    const stats = within(screen.getByRole('region', { name: 'Roster stats' })).getByRole('table')
    expect(firstBodyRowName(stats)).toBe('Talonflame')
    fireEvent.change(screen.getByLabelText('Sort by'), { target: { value: 'hp' } })
    expect(firstBodyRowName(stats)).toBe('Dondozo')
    expect(within(stats).getByText('Average')).toBeTruthy()
  })

  it('renders 12 Pokemon with a full roster and no budget for tiered drafts', () => {
    render(<TeamHQPanel teamName="Twelve" roster={TWELVE} budget={null} maxPicks={12} />)
    expect(screen.getByText('12/12')).toBeTruthy()
    expect(screen.queryByText('Points left')).toBeNull()
    const matrix = screen.getByRole('region', { name: 'Defence matrix' })
    expect(within(matrix).getAllByRole('columnheader')).toHaveLength(1 + 12 + 4)
  })

  it('shows notes only with a key and not read-only; the expected ability feeds the matrix', () => {
    const { rerender } = render(<TeamHQPanel teamName="Mine" roster={SIX} maxPicks={6} notesKey="teamhq:d:t" readOnly />)
    expect(screen.queryByRole('region', { name: 'Notes' })).toBeNull()
    rerender(<TeamHQPanel teamName="Mine" roster={SIX} maxPicks={6} />)
    expect(screen.queryByRole('region', { name: 'Notes' })).toBeNull()
    rerender(<TeamHQPanel teamName="Mine" roster={SIX} maxPicks={6} notesKey="teamhq:d:t" />)
    expect(screen.getByText(/Saved in this browser only/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /^Notes/ })) // closed on phones (matchMedia mock = no match)

    const groundRow = () => within(screen.getByRole('region', { name: 'Defence matrix' })).getAllByRole('row').find(r => r.textContent?.startsWith('ground'))!
    const weakCount = () => groundRow().querySelectorAll('td')[0].textContent // Weak is the first summary column
    expect(weakCount()).toBe('2') // Incineroar and Bronzong (Levitate is only a maybe)
    fireEvent.change(screen.getByLabelText('Expected ability for Bronzong'), { target: { value: 'Levitate' } })
    expect(weakCount()).toBe('1')
    fireEvent.change(screen.getByLabelText('Note for Sylveon'), { target: { value: 'Choice Specs' } })
    expect(JSON.parse(window.localStorage.getItem('teamhq:d:t')!)[SIX[1].id].text).toBe('Choice Specs')
  })

  it('team picker calls onSelectTeam', () => {
    const onSelectTeam = vi.fn()
    render(
      <TeamHQPanel teamName="A" roster={SIX} maxPicks={6} readOnly
        teams={[{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }]} selectedTeamId="a" onSelectTeam={onSelectTeam} />,
    )
    fireEvent.change(screen.getByLabelText('Team'), { target: { value: 'b' } })
    expect(onSelectTeam).toHaveBeenCalledWith('b')
  })

  it('still renders the matrix when move data fails to load', () => {
    prepState.error = new Error('offline')
    render(<TeamHQPanel teamName="A" roster={SIX} maxPicks={6} readOnly />)
    expect(screen.getByText(/Move data did not load/)).toBeTruthy()
    expect(within(screen.getByRole('region', { name: 'Defence matrix' })).getAllByRole('rowheader')).toHaveLength(18)
  })

  it('lists roles from the movepools and what is missing', () => {
    prepState.data = realPrep
    render(<TeamHQPanel teamName="A" roster={SIX} maxPicks={6} readOnly />)
    const roles = screen.getByRole('region', { name: 'Roles' })
    const fake = within(roles).getByRole('article', { name: 'Fake Out' })
    expect(within(fake).getByText('Covered by 1')).toBeTruthy()
    expect(within(fake).queryByRole('list', { name: 'Fills Fake Out' })).toBeNull() // one collapsed row on phones
    fireEvent.click(within(fake).getByRole('button', { name: /Fake Out/ }))
    expect(within(fake).getByRole('list', { name: 'Fills Fake Out' }).textContent).toBe('Incineroar')
    expect(within(roles).getByText(/of 12 roles covered/)).toBeTruthy()
  })
})

describe('RoleCoverage', () => {
  it('shows one "Loading movepools..." line while loading, with no skeletons', () => {
    prepState.isLoading = true
    const { container } = render(<RoleCoverage roster={SIX} />)
    expect(screen.getByRole('status').textContent).toBe('Loading movepools...')
    expect(container.querySelector('.animate-pulse')).toBeNull()
  })

  it('summary strip, missing chips, groups and a missing card with its moves', () => {
    prepState.data = realPrep
    const roster = [SIX[2], SIX[3]] // Garchomp, Bronzong: no Fake Out
    render(<RoleCoverage roster={roster} title="Their roles" compact />)
    const region = screen.getByRole('region', { name: 'Their roles' })
    expect(within(region).getByText(/\d+ of 12 roles covered/)).toBeTruthy()
    expect(within(within(region).getByRole('list', { name: 'Missing roles' })).getByText('Nobody can Fake Out')).toBeTruthy()
    expect(within(region).getAllByRole('heading', { level: 5 }).map(h => h.textContent)).toEqual(['Core', 'Support', 'Damage and setup'])
    const fake = within(region).getByRole('article', { name: 'Fake Out' })
    expect(within(fake).getByText('Missing')).toBeTruthy()
    expect(fake.textContent).toMatch(/Nobody learns any of: Fake Out/)
    const spread = within(region).getByRole('article', { name: 'Spread attacks (hit both foes)' })
    // Short title, muted subtitle: titles keep whole words.
    expect(spread.querySelector('[data-role-title]')!.textContent).toBe('Spread attacks')
    expect(spread.querySelector('[data-role-subtitle]')!.textContent).toBe('hit both foes')
    expect(fake.querySelector('[data-role-subtitle]')).toBeNull()
    // Collapsed: members are chips, not a comma list.
    expect(spread.textContent).not.toMatch(/Garchomp, /)
    expect(within(spread).queryByText(/Show moves/)).toBeNull()
    fireEvent.click(within(spread).getByRole('button', { name: /Spread attacks/ }))
    fireEvent.click(within(spread).getByRole('button', { name: /Show moves/ }))
    expect(within(spread).getByRole('button', { name: /Show moves/ }).getAttribute('aria-expanded')).toBe('true')
    expect(spread.textContent).toMatch(/Garchomp/)
  })
  it('role cards stay at least 18rem wide (one column when narrow), and compact is always one column', () => {
    prepState.data = realPrep
    const { unmount } = render(<RoleCoverage roster={SIX} />)
    const grid = document.querySelector<HTMLElement>('[data-role-grid]')!
    expect(grid.style.gridTemplateColumns).toContain('18rem')
    unmount()
    render(<RoleCoverage roster={SIX} compact />)
    expect(document.querySelector<HTMLElement>('[data-role-grid]')!.style.gridTemplateColumns).toBe('')
  })

  it('splitRoleTitle splits only a trailing parenthesis', () => {
    expect(splitRoleTitle('Pivoting (switch out after attacking)')).toEqual({ title: 'Pivoting', subtitle: 'switch out after attacking' })
    expect(splitRoleTitle('Redirection')).toEqual({ title: 'Redirection', subtitle: null })
  })
})

describe('WhatIfFit', () => {
  const venusaur = mon('Venusaur', ['grass', 'poison'], [80, 82, 83, 100, 100, 80], ['Overgrow', 'Chlorophyll'], 12)
  const blastoise = mon('Blastoise', ['water'], [79, 83, 100, 85, 105, 78], ['Torrent', 'Rain Dish'], 15)

  it('shows fixes, new weaknesses, points left and speed rank for a known pair', () => {
    render(<WhatIfFit roster={[venusaur]} candidate={blastoise} budgetLeft={20} />)
    const line = (key: string) => document.querySelector(`[data-fit="${key}"]`)?.textContent
    expect(line('fixes')).toBe('Covers your weakness to: Fire, Ice')
    expect(line('weak')).toBe('New weakness: Electric, Grass')
    expect(line('points')).toBe('Points left after: 5')
    expect(line('speed')).toBe('Speed: 2nd fastest of 2 on your team')
    expect(document.querySelector('[data-fit="roles"]')).toBeNull() // no prep data yet: no role line
  })

  it('says when the types do not change and adds a role line once movepools load', () => {
    prepState.data = realPrep
    const inc = SIX[0]
    const twin = { ...inc, id: 'twin', name: 'Incineroar' }
    render(<WhatIfFit roster={[SIX[2]]} candidate={twin} budgetLeft={null} />)
    expect(document.querySelector('[data-fit="roles"]')?.textContent).toMatch(/^Fills role: .*Fake Out/)
    cleanup()
    render(<WhatIfFit roster={[inc]} candidate={{ ...twin, id: 'twin2' }} budgetLeft={null} />)
    expect(document.querySelector('[data-fit="types"]')?.textContent).toBe('No change to type holes')
  })

  it('drops the points line without a budget', () => {
    render(<WhatIfFit roster={[venusaur]} candidate={blastoise} budgetLeft={null} />)
    expect(document.querySelector('[data-fit="points"]')).toBeNull()
  })
})

describe('room controls', () => {
  it('MobileTabBar groups HQ under Teams and limits navigation to five actions', () => {
    const onChange = vi.fn()
    render(<MobileTabBar active="hq" onChange={onChange} onQueue={() => {}} queueCount={0} showQueue />)
    expect(screen.getAllByRole('tab')).toHaveLength(4)
    expect(screen.getByRole('tab', { name: 'Teams' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('button', { name: /Open pick queue/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('tab', { name: 'Activity' }))
    expect(onChange).toHaveBeenCalledWith('feed')
  })

  it('Learns move box loads moves on focus and sets the move id once the name is known', () => {
    const onChange = vi.fn()
    const onLearnsFocus = vi.fn()
    render(
      <PoolQuickFilters value={DEFAULT_POOL_FILTERS} onChange={onChange} matchCount={1} totalCount={1} canFilterAffordable={false}
        moveOptions={[{ id: 'fakeout', name: 'Fake Out' }]} onLearnsFocus={onLearnsFocus} />,
    )
    const box = screen.getByLabelText('Learns move')
    fireEvent.focus(box)
    expect(onLearnsFocus).toHaveBeenCalled()
    fireEvent.change(box, { target: { value: 'Fake' } })
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.change(box, { target: { value: 'Fake Out' } })
    expect(onChange).toHaveBeenLastCalledWith({ ...DEFAULT_POOL_FILTERS, learns: 'fakeout' })
    expect(screen.getByRole('button', { name: 'Clear move filter' })).toBeTruthy()
  })
})
