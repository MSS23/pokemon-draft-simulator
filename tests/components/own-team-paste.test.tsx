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
