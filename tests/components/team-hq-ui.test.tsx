/**
 * Team HQ design system (src/components/team-hq): CollapsibleBlock, StatBar, TypeChip,
 * the roster compact list, stacked standings rows and the pick preview.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import type { Pokemon } from '@/types'
import { CollapsibleBlock, StatBar, TypeChip } from '@/components/team-hq/ui'
import { StandingsRow } from '@/components/team-hq/StandingsRow'
import { RosterStatTable } from '@/components/draft/hq/RosterStatTable'
import DraftConfirmationModal from '@/components/draft/DraftConfirmationModal'
import { getTypeTextColor } from '@/utils/pokemon'

vi.mock('@/components/ui/pokemon-sprite', () => ({ PokemonSprite: () => null }))
vi.mock('@/hooks/usePrepData', () => ({ usePrepData: () => ({ data: null, isLoading: false, error: null }) }))
vi.mock('@/hooks/usePokemonImage', () => ({
  usePokemonImage: () => ({ imageUrl: '', isLoading: false, hasError: false, handleImageError: () => {}, handleImageLoad: () => {} }),
}))
vi.mock('@/lib/draft-sounds', () => ({ draftSounds: { play: () => {} } }))

const realMatchMedia = window.matchMedia
const setDesktop = (desktop: boolean) => {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: desktop && query.includes('min-width: 768px'),
    media: query, onchange: null,
    addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia
}
afterEach(() => { window.matchMedia = realMatchMedia })

const mon = (id: string, name: string, types: string[], s: number[], cost = 10): Pokemon => ({
  id, name, types: types.map(t => ({ name: t, color: '#888' })), abilities: ['Intimidate', 'Blaze'], sprite: '', cost, isLegal: true,
  stats: { hp: s[0], attack: s[1], defense: s[2], specialAttack: s[3], specialDefense: s[4], speed: s[5], total: s.reduce((a, b) => a + b, 0) },
})

describe('CollapsibleBlock', () => {
  it('toggles aria-expanded and mounts the body only when open', () => {
    render(<CollapsibleBlock title="Roles" summary="3 covered"><p>Body</p></CollapsibleBlock>)
    const btn = screen.getByRole('button', { name: /Roles/ })
    expect(btn.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('Body')).toBeNull()
    expect(screen.getByText('3 covered')).toBeTruthy()
    fireEvent.click(btn)
    expect(btn.getAttribute('aria-expanded')).toBe('true')
    expect(document.getElementById(btn.getAttribute('aria-controls')!)?.textContent).toBe('Body')
    expect(screen.queryByText('3 covered')).toBeNull() // the summary is the collapsed hint
  })

  it('defaultOpen opens on every width', () => {
    render(<CollapsibleBlock title="T" defaultOpen><p>Body</p></CollapsibleBlock>)
    expect(screen.getByText('Body')).toBeTruthy()
  })

  it('defaultOpenDesktop: closed below md, open from md', async () => {
    setDesktop(false)
    const { unmount } = render(<CollapsibleBlock title="T" defaultOpenDesktop><p>Body</p></CollapsibleBlock>)
    expect(screen.getByRole('button').getAttribute('aria-expanded')).toBe('false')
    unmount()
    setDesktop(true)
    await act(async () => { render(<CollapsibleBlock title="T" defaultOpenDesktop><p>Body</p></CollapsibleBlock>) })
    expect(screen.getByRole('button').getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(screen.getByRole('button'))
    expect(screen.queryByText('Body')).toBeNull() // the user's choice wins
  })
})

describe('StatBar and TypeChip', () => {
  it('StatBar shows the label, a right-aligned tabular value and a capped fill (amber for Speed)', () => {
    const { container } = render(<><StatBar label="Atk" value={90} max={180} /><StatBar label="Spe" value={400} speed /></>)
    const atk = container.querySelector('[data-stat-bar="Atk"]')!
    expect(atk.textContent).toBe('Atk90')
    expect(atk.querySelector('.tabular-nums.text-right')).toBeTruthy()
    expect((atk.querySelector('.bg-primary') as HTMLElement).style.width).toBe('50%')
    const spe = container.querySelector('[data-stat-bar="Spe"]')!
    expect((spe.querySelector('.bg-amber-500') as HTMLElement).style.width).toBe('100%')
  })

  it('TypeChip uses the type colour and the contrast text colour', () => {
    render(<TypeChip type="electric" />)
    const chip = screen.getByText('electric')
    expect(chip.style.color).toBeTruthy()
    const probe = document.createElement('span')
    probe.style.color = getTypeTextColor('electric')
    expect(chip.style.color).toBe(probe.style.color)
  })
})

describe('RosterStatTable compact list', () => {
  it('expands a row on tap to all six stats as bars', () => {
    const roster = [mon('1', 'Garchomp', ['dragon', 'ground'], [108, 130, 95, 80, 85, 102]), mon('2', 'Dondozo', ['water'], [150, 100, 115, 65, 65, 35])]
    render(<RosterStatTable roster={roster} />)
    const list = screen.getByRole('list', { name: 'Roster stats list' })
    const row = within(list).getByRole('button', { name: /Garchomp/ })
    expect(row.getAttribute('aria-expanded')).toBe('false')
    expect(list.querySelectorAll('[data-stat-bar]')).toHaveLength(0)
    fireEvent.click(row)
    expect(row.getAttribute('aria-expanded')).toBe('true')
    expect([...list.querySelectorAll('[data-stat-bar]')].map(b => b.getAttribute('data-stat-bar'))).toEqual(['HP', 'Atk', 'Def', 'SpA', 'SpD', 'Spe'])
  })
})

describe('StandingsRow', () => {
  it('stacked phone row holds the full long team name with no truncate or line-clamp', () => {
    const name = 'Lilycove City Landorus Ladies'
    const { container } = render(
      <StandingsRow rank={1} name={name} icon={<span />} gridClass="grid-cols-[2rem_1fr_3rem_1.75rem]"
        stats={[{ key: 'wl', label: 'W-L', value: '3-1' }, { key: 'gd', label: 'GD', value: '+4' }, { key: 'ko', label: 'KO +/-', value: '+12' }]}
        scheduleOpen={false} onOpen={() => {}} onToggleSchedule={() => {}} />,
    )
    const stacked = container.querySelector('[data-standings-stacked]')!
    expect(stacked.textContent).toContain(name)
    const nameEl = stacked.querySelector('[data-team-name]')!
    expect(nameEl.textContent).toBe(name)
    for (let el: Element | null = nameEl; el && el !== container; el = el.parentElement) {
      expect(el.className).not.toMatch(/truncate|line-clamp/)
    }
    expect([...stacked.querySelectorAll('dt')].map(d => d.textContent)).toEqual(['W-L', 'GD', 'KO +/-'])
    expect(stacked.querySelector('dl')!.className).toContain('auto-cols-fr')
  })

  it('a row with no schedule (sibling conference card) has no chevron and opens the team on click', () => {
    const onOpen = vi.fn()
    const name = 'Lilycove City Landorus Ladies'
    const { container } = render(
      <StandingsRow rank={2} name={name} icon={<span />} gridClass="grid-cols-[2rem_minmax(0,1fr)_6rem]"
        stats={[{ key: 'record', label: 'W-L-D', value: '3-1-0' }]} onOpen={onOpen} />,
    )
    expect(screen.queryByRole('button', { name: /schedule/ })).toBeNull()
    expect(container.querySelector('[data-standings-stacked] [data-team-name]')!.textContent).toBe(name)
    fireEvent.click(screen.getAllByRole('button')[0])
    expect(onOpen).toHaveBeenCalled()
  })
})

describe('DraftConfirmationModal', () => {
  it('renders the header, team fit, the 3-up tile, key stats and both buttons', () => {
    const candidate = mon('9', 'Blastoise', ['water'], [79, 83, 100, 85, 105, 78], 15)
    const roster = [mon('3', 'Venusaur', ['grass', 'poison'], [80, 82, 83, 100, 100, 80], 12)]
    render(
      <DraftConfirmationModal pokemon={candidate} isOpen onClose={() => {}} onConfirm={() => {}}
        currentBudget={35} draftedCount={1} maxDrafts={6} roster={roster} budgetLeft={35} />,
    )
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('heading', { name: 'Blastoise' })).toBeTruthy()
    expect(dialog.querySelector('[data-pick-preview]')).toBeTruthy()
    const fit = within(dialog).getByRole('region', { name: 'How this pick fits' })
    expect([...fit.querySelectorAll('[data-fit]')].map(l => l.getAttribute('data-fit'))).toEqual(['weak', 'fixes', 'points', 'speed'])
    expect(fit.querySelectorAll('svg')).toHaveLength(4) // one icon per line
    const tiles = [...dialog.querySelectorAll('[data-stat-tile]')].map(t => t.getAttribute('data-stat-tile'))
    expect(tiles).toEqual(['Cost', 'Left after', 'Slots', 'HP', 'Atk', 'BST'])
    expect(dialog.querySelector('[data-stat-tile="Left after"]')!.textContent).toBe('Left after20')
    expect(dialog.querySelector('[data-stat-tile="Slots"]')!.textContent).toBe('Slots2/6')
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: /Draft Blastoise/ })).toBeTruthy()
    expect(screen.getByRole('dialog').className).toContain('max-h-[calc(100dvh-2rem)]')
  })
})
