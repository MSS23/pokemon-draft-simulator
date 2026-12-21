import { GameNotebook } from '@/components/prep/GameNotebook'
import { expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { OwnTeamPaste } from '@/components/prep/OwnTeamPaste'
import { GameSide } from '@/components/prep/GameSide'

const mon = { name: 'sylveon', pickId: 'a', pokemonId: '700', abilities: [], types: [], stats: null }

it('imports once on paste and shows the item and moves in a selected slot', () => {
  const onImport = vi.fn()
  render(<OwnTeamPaste mine={[mon]} onImport={onImport} />)
  fireEvent.paste(screen.getByLabelText('My Showdown team'), { clipboardData: { getData: () => 'Spark (Sylveon) (F) @ Throat Spray\n- Hyper Voice\n- Protect' } })
  expect(onImport).toHaveBeenCalledWith({ a: { item: 'Throat Spray', moves: ['Hyper Voice','Protect'] } })
  render(<GameSide title="You" mons={[mon]} entries={{a:{role:'back',kos:null}}} own={onImport.mock.calls[0][0]} setItem={vi.fn()} onChange={vi.fn()} />)
  expect(screen.getByLabelText('You Backup 1 item')).toHaveValue('Throat Spray')
  expect(screen.getByText('Hyper Voice · Protect')).toBeVisible()
})

it('does not partially replace a team when a species is missing', () => {
  const onImport = vi.fn()
  render(<OwnTeamPaste mine={[mon]} onImport={onImport} />)
  fireEvent.paste(screen.getByLabelText('My Showdown team'), { clipboardData: { getData: () => 'Sylveon @ Throat Spray\n\nArbok @ Black Sludge' } })
  expect(onImport).not.toHaveBeenCalled()
  expect(screen.getByText(/Nothing imported/)).toBeInTheDocument()
})

it('retains imported sets when changing games and lineup positions', () => {
  render(<GameNotebook mine={[mon]} team="Home" opponent="Away" storage="test:team" bestOf={3} theirs={[]} fixtures={[]} />)
  fireEvent.paste(screen.getByLabelText('My Showdown team'), { clipboardData: { getData: () => 'Sylveon @ Throat Spray\n- Hyper Voice' } })
  fireEvent.change(screen.getByLabelText('You · Home Lead 1'), {target:{value:'a'}})
  expect(screen.getByLabelText('You · Home Lead 1 item')).toHaveValue('Throat Spray')
  fireEvent.click(screen.getByRole('button',{name:'Game 2'}))
  fireEvent.change(screen.getByLabelText('You · Home Backup 2'), {target:{value:'a'}})
  expect(screen.getByLabelText('You · Home Backup 2 item')).toHaveValue('Throat Spray')
})

it('shares pasted sets with Build, then follows Build edits without copying sets into notes', () => {
  const storage = 'test:shared'
  const onTeamImport = vi.fn(() => ({
    state: { v: 2 as const, statSystem: 'sp' as const, chosen: ['a'], bring4: [], sets: {} },
    imported: [{ pickId: 'a', name: 'Sylveon' }], skipped: [],
  }))
  const props = { storage, onTeamImport, team: 'Home', opponent: 'Away', bestOf: 3 as const, theirs: [], fixtures: [] }
  const view = render(<GameNotebook {...props} mine={[mon]} />)
  fireEvent.change(screen.getByLabelText('You · Home Lead 1'), {target:{value:'a'}})
  fireEvent.change(screen.getByPlaceholderText(/Speed order/), {target:{value:'Their lead switched'}})
  fireEvent.click(screen.getByText('Paste my team'))
  fireEvent.change(screen.getByLabelText('My Showdown team'), {target:{value:'Sylveon @ Throat Spray\n- Hyper Voice'}})
  expect(onTeamImport).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button',{name:'Import my team'}))
  expect(onTeamImport).toHaveBeenCalledWith([expect.objectContaining({item:'Throat Spray', moves:['Hyper Voice']})])
  const set = {name: 'Sylveon', item:'Leftovers', moves:['Protect'], evs:{}, ivs:{}}
  view.rerender(<GameNotebook {...props} chosen={['a']} mine={[{...mon, set}]} />)
  expect(screen.getByLabelText('You · Home Lead 1 item')).toHaveValue('Leftovers')
  expect(screen.getByDisplayValue('Their lead switched')).toBeVisible()
  expect(screen.getAllByText('Protect').length).toBeGreaterThan(0)
  expect(JSON.parse(localStorage.getItem(storage+':practice')!).own).toBeUndefined()
})
