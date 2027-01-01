import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { MockBoard } from '@/components/mock-draft/MockBoard'
import { createMockDraft } from '@/lib/mock-draft/engine'
import PokemonGrid from '@/components/pokemon/PokemonGrid'
import { PoolQuickFilters } from '@/components/draft/room/PoolQuickFilters'
import { DEFAULT_POOL_FILTERS } from '@/components/draft/room/room-logic'

describe('Mobile draft controls', () => {
  it('keeps the search when checking the team or feed and clears an empty result', () => {
    const state = createMockDraft(
      { formatId: 'x', draftType: 'points', teams: 4, rosterSize: 6, budget: 100, userSeat: 0, seed: 1 },
      Array.from({ length: 32 }, (_, index) => ({
        id: String(index + 1), name: 'Mon' + index, types: ['fire'], cost: 5, bst: 300,
      })),
    )
    const update = vi.fn()
    render(<MockBoard state={state} onStateChange={update} />)
    const search = screen.getByLabelText('Search Pokémon')
    fireEvent.change(search, { target: { value: 'missing' } })
    for (const name of ['Team (0)', 'Feed', 'Pool']) {
      const view = screen.getByRole('button', { name })
      fireEvent.click(view)
      expect(view).toHaveAttribute('aria-pressed', 'true')
    }
    expect(search).toHaveValue('missing')
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(search).toHaveValue('')
    expect(screen.getByRole('button', { name: /^Draft Mon0\b/ })).toBeEnabled()
    expect(update).not.toHaveBeenCalled()
  })

  it('combines room search, sorting and advanced filters in one toolbar', () => {
    const onChange = vi.fn()
    render(<PokemonGrid pokemon={[]} poolControls={{
      value: { ...DEFAULT_POOL_FILTERS, query: 'fire', hideDrafted: true },
      onChange, availableTotal: 20, canFilterAffordable: true,
    }} />)
    expect(screen.getAllByRole('searchbox')).toHaveLength(1)
    expect(screen.queryByPlaceholderText(/Search by name/)).toBeNull()
    expect(screen.getByRole('combobox', { name: 'Sort Pokémon' })).toBeVisible()
    const filters = screen.getByRole('button', { name: 'Pool filters (1 active)' })
    expect(screen.queryByText('Filter by Stats')).toBeNull()
    fireEvent.click(filters)
    expect(screen.getByText('Filter by Stats')).toBeVisible()
    fireEvent.click(filters)
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect(onChange).toHaveBeenCalledWith(DEFAULT_POOL_FILTERS)
  })

  it('shows one count, and the filtered count only while a search or filter is on', () => {
    const mon = (id: string) => ({ id, name: 'Mon' + id, types: [], abilities: [], cost: 5, isLegal: true, stats: { hp: 1, attack: 1, defense: 1, specialAttack: 1, specialDefense: 1, speed: 1, total: 6 } }) as never
    const grid = (value: typeof DEFAULT_POOL_FILTERS) => <PokemonGrid pokemon={[mon('1'), mon('2')]} draftedPokemonIds={['2']} poolControls={{ value, onChange: vi.fn(), availableTotal: 238, canFilterAffordable: true }} />
    const { rerender } = render(grid(DEFAULT_POOL_FILTERS))
    expect(screen.getAllByText(/available/)).toHaveLength(1)
    expect(screen.getByText(/238 available/)).toBeVisible()
    expect(screen.queryByText(/Filtered/)).toBeNull()
    rerender(grid({ ...DEFAULT_POOL_FILTERS, query: 'mon' }))
    expect(screen.getByText('Filtered: 1')).toBeVisible()
  })

  it('reports applied filters even with the filter panel collapsed', () => {
    const onChange = vi.fn()
    render(<PoolQuickFilters
      value={{ ...DEFAULT_POOL_FILTERS, type: 'fire', query: 'char' }}
      canFilterAffordable onChange={onChange}
    />)
    const filters = screen.getByRole('button', { name: 'Pool filters (1 active)' })
    expect(filters).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(filters)
    expect(filters).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect(onChange).toHaveBeenCalledWith(DEFAULT_POOL_FILTERS)
  })
})
