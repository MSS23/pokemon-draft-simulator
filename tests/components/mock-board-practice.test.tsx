import { describe, expect, it, vi } from 'vitest'
import { useState } from 'react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MockBoard } from '@/components/mock-draft/MockBoard'
import { createMockDraft, type MockDraftState, type MockPokemon } from '@/lib/mock-draft/engine'

const pool: MockPokemon[] = [
  { id: '1', name: 'Garchomp', types: ['dragon', 'ground'], cost: 30, bst: 600, speed: 102, attack: 130, specialAttack: 80, bulk: 293, abilities: ['Rough Skin'] },
  { id: '2', name: 'Torkoal', types: ['fire'], cost: 7, bst: 470, speed: 20, attack: 85, specialAttack: 85, bulk: 350, abilities: ['Drought'] },
  ...Array.from({ length: 40 }, (_, i) => ({ id: String(i + 3), name: `Mon${i}`, types: ['water'], cost: 4, bst: 300, speed: 50, abilities: [] })),
]

function Harness({ onQuit }: { onQuit?: () => void }) {
  const [state, setState] = useState<MockDraftState>(() =>
    createMockDraft({ formatId: 'x', draftType: 'points', teams: 4, rosterSize: 6, budget: 100, userSeat: 0, seed: 2 }, pool))
  return <MockBoard state={state} onStateChange={setState} onQuit={onQuit} />
}

describe('mock board practice controls', () => {
  it('keeps the draft order inside the sticky bar, so scrolling never cuts the pills', () => {
    render(<Harness />)
    expect(screen.getByRole('list', { name: 'Draft order' }).closest('.sticky')).toContainElement(screen.getByRole('status'))
  })

  it('shows speed, BST and abilities, and asks before drafting; the search clears after the pick', () => {
    render(<Harness />)
    const search = screen.getByLabelText('Search Pokémon')
    fireEvent.change(search, { target: { value: 'gar' } })
    const row = screen.getByRole('button', { name: 'Draft Garchomp' })
    expect(row).toHaveTextContent('Spe 102 · BST 600')
    expect(row).toHaveTextContent('Rough Skin')
    fireEvent.click(row)
    expect(screen.getByText('Your team (0/6)')).toBeVisible()
    const confirm = within(screen.getByRole('group', { name: 'Confirm pick' }))
    expect(confirm.getByText(/70 pts left/)).toBeVisible()
    fireEvent.click(confirm.getByRole('button', { name: 'Confirm pick' }))
    expect(screen.getByText('Your team (1/6)')).toBeVisible()
    expect(search).toHaveValue('')
    expect(screen.getByTestId('avg-per-slot')).toHaveTextContent('Average 14 pts for each of 5 open slots')
    expect(within(screen.getByRole('region', { name: 'Type weaknesses' })).getByText(/ice/i)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Undo my last pick' }))
    expect(screen.getByText('Your team (0/6)')).toBeVisible()
  })

  it('filters by speed and role, and reorders the queue', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'Filters' }))
    fireEvent.change(screen.getByLabelText('Filter by speed'), { target: { value: 'slow' } })
    fireEvent.change(screen.getByLabelText('Filter by role'), { target: { value: 'bulky' } })
    expect(screen.getAllByRole('button', { name: /^Draft / }).map(b => b.getAttribute('aria-label'))).toEqual(['Draft Torkoal'])
    fireEvent.click(screen.getByRole('button', { name: 'Queue Torkoal' }))
    fireEvent.change(screen.getByLabelText('Filter by role'), { target: { value: '' } })
    fireEvent.change(screen.getByLabelText('Filter by speed'), { target: { value: 'fast' } })
    fireEvent.click(screen.getByRole('button', { name: 'Queue Garchomp' }))
    const queue = screen.getByRole('region', { name: 'Queue' })
    expect(within(queue).getAllByRole('listitem').map(li => li.textContent)).toEqual([expect.stringContaining('Torkoal'), expect.stringContaining('Garchomp')])
    fireEvent.click(within(queue).getByRole('button', { name: 'Move Garchomp up' }))
    expect(within(queue).getAllByRole('listitem')[0]).toHaveTextContent('Garchomp')
  })

  it('drafts from the keyboard, and Enter never skips the confirm step', () => {
    render(<Harness />)
    const press = (key: string) => fireEvent.keyDown(document.activeElement ?? document.body, { key })
    press('ArrowDown')
    press('Enter')
    expect(screen.getByRole('group', { name: 'Confirm pick' })).toBeVisible()
    expect(screen.getByText('Your team (0/6)')).toBeVisible()
    press('Escape')
    expect(screen.queryByRole('group', { name: 'Confirm pick' })).toBeNull()
    press('Enter')
    press('Enter')
    expect(screen.getByText('Your team (1/6)')).toBeVisible()
    expect(screen.getAllByText(/Fastest: 102 base Spe/)[0]).toBeInTheDocument()
  })

  it('goes from / and a typed name to a confirmed pick by keyboard only', () => {
    render(<Harness />)
    const press = (key: string, extra = {}) => fireEvent.keyDown(document.activeElement ?? document.body, { key, ...extra })
    press('/')
    const search = screen.getByLabelText('Search Pokémon')
    expect(search).toHaveFocus()
    fireEvent.change(search, { target: { value: 'tork' } })
    press('Enter')
    expect(screen.queryByRole('group', { name: 'Confirm pick' })).toBeNull()
    press('ArrowDown')
    press('Enter')
    expect(within(screen.getByRole('group', { name: 'Confirm pick' })).getByText(/Torkoal/)).toBeVisible()
    press('Enter', { repeat: true })
    expect(screen.getByText('Your team (0/6)')).toBeVisible()
    press('Enter')
    expect(screen.getByText('Your team (1/6)')).toBeVisible()
  })

  it('asks before quitting', () => {
    const onQuit = vi.fn()
    render(<Harness onQuit={onQuit} />)
    fireEvent.click(screen.getByRole('button', { name: 'Quit' }))
    expect(onQuit).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Keep drafting' }))
    expect(screen.queryByRole('group', { name: 'Quit mock draft' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Quit' }))
    fireEvent.click(screen.getByRole('button', { name: 'Quit draft' }))
    expect(onQuit).toHaveBeenCalledOnce()
  })
})
