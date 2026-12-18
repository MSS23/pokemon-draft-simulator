import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { GameNotebook } from '@/components/prep/GameNotebook'

vi.mock('@/components/ui/pokemon-sprite', () => ({ PokemonSprite: () => null }))
const mon = { name: 'sylveon', pickId: 'a', pokemonId: '700', abilities: [], types: [], stats: null }
const props = { team: 'Home', opponent: 'Away', mine: [mon], theirs: [], fixtures: [], storage: 'test:games', bestOf: 3 as const }
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
describe('game notebook', () => {
  it('saves local notes, resets copied KOs, closes a sweep and preserves hidden games', () => {
    localStorage.clear()
    const view = render(<GameNotebook {...props} />)
    const lead = (suffix = '') => screen.getByLabelText('You · Home Lead 1' + suffix)
    fireEvent.change(lead(), {target: {value:'a'}})
    fireEvent.change(lead(' KOs'), {target: {value:'2'}})
    click('Won')
    click('Game 2')
    click('Copy my Game 1 lineup')
    expect(lead()).toHaveValue('a')
    expect(lead(' KOs')).toHaveValue('')
    fireEvent.change(screen.getByLabelText('What did you change?'), {target:{value:'Swap leads'}})
    click('Won')
    expect(screen.queryByText('Game 3')).toBeNull()
    click('Best of 1')
    expect(screen.queryByText(/Game 2/)).toBeNull()
    view.unmount()
    render(<GameNotebook {...props} />)
    expect(screen.getByText('One game decides the match')).toBeVisible()
    click('Best of 3')
    click('Game 2 · W')
    expect(screen.getByDisplayValue('Swap leads')).toBeVisible()
    click('Lost')
    click('Game 3')
    click('Won')
    expect(screen.getByText('2 – 1')).toBeVisible()
  })
  it('uses fixture format and separates repeated opponents', () => {
    const fixture = { id:'a', home:'h', away:'o', format:'best_of_1', week:1, status:'scheduled' }
    render(<GameNotebook {...props} storage="test:series" fixtures={[fixture,{...fixture,id:'b',week:2,format:'best_of_3'}]} />)
    click('Won')
    expect(screen.getByText('Series won')).toBeVisible()
    fireEvent.change(screen.getByLabelText('Fixture'), {target:{value:'b'}})
    expect(screen.getByText('0 – 0')).toBeVisible()
    expect(screen.getByText('Game 3')).toBeVisible()
  })
})

it('keeps sheet imports separate from closed observations and preserves the second lead', () => {
  render(<GameNotebook {...props} storage="sheet-demo" theirs={[{...mon,pickId:'opponent'}]} />)
  fireEvent.change(screen.getByLabelText('Opponent · Away Lead 2'), {target:{value:'opponent'}})
  const item = () => screen.getByLabelText('Opponent · Away Lead 2 item')
  expect(item()).toHaveValue('')
  click('Open · OTS')
  fireEvent.change(screen.getByLabelText('Opponent open sheet'), {target:{value:'Sylveon @ Throat Spray'}})
  click('Import items')
  expect(item()).toHaveValue('Throat Spray')
  click('Closed · CTS')
  expect(item()).toHaveValue('')
  fireEvent.change(item(), {target:{value:'Leftovers'}})
  click('Game 2')
  click('Copy their Game 1 lineup')
  expect(item()).toHaveValue('Leftovers')
})
