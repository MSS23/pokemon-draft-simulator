/**
 * Game notes per format: singles brings a lead and up to five more in order (six KOs a side);
 * doubles keeps two leads and two backups. Notes saved before singles support load in both.
 */
import { useState, type ComponentProps } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { GameSide } from '@/components/prep/GameSide'
import { GameNotebook } from '@/components/prep/GameNotebook'
import { PrepRulesProvider } from '@/components/prep/PrepRulesContext'
import { getPrepRules } from '@/lib/prep/format-rules'

vi.mock('@/components/ui/pokemon-sprite', () => ({ PokemonSprite: () => null }))

const SINGLES = getPrepRules('gen9-ou')
const mons = ['great-tusk', 'gholdengo', 'kingambit', 'dragapult', 'corviknight', 'toxapex'].map((name, i) => ({
  pickId: 'p' + i, pokemonId: String(i), name, types: [], abilities: [], stats: null,
}))

function Side() {
  const [entries, setEntries] = useState<ComponentProps<typeof GameSide>['entries']>({})
  return <GameSide title="Mine" mons={mons} entries={entries} onChange={setEntries} />
}
const slot = (name: string) => screen.getByLabelText('Mine ' + name)
const select = (name: string, value: string) => fireEvent.change(slot(name), { target: { value } })

afterEach(() => localStorage.clear())

describe('GameSide in singles', () => {
  it('has one lead, then 2nd to 6th, and allows six KOs a side', () => {
    render(<PrepRulesProvider value={SINGLES}><Side /></PrepRulesProvider>)
    for (const name of ['Lead', '2nd', '3rd', '4th', '5th', '6th']) expect(slot(name)).toBeInTheDocument()
    expect(within(slot('Lead')).getByRole('option', { name: 'Pokémon' })).toHaveValue('') // short enough for a 390px slot
    expect(screen.queryByLabelText('Mine Lead 2')).toBeNull()
    expect(screen.queryByLabelText('Mine Backup 1')).toBeNull()
    select('Lead', 'p0')
    select('2nd', 'p1')
    select('Lead KOs', '6')
    expect(slot('Lead KOs')).toHaveValue('6')
    expect(within(slot('2nd KOs')).getByText('1')).toBeDisabled()
    expect(screen.getByText('6 KOs logged · 2/6')).toBeVisible()
  })
})

describe('saved doubles notes', () => {
  const game = (mine: object) => ({ mine, theirs: {}, result: '', notes: '', changes: '' })
  const old = {
    format: 3,
    games: [
      { ...game({ p0: { role: 'lead', kos: 2, position: 0 }, p1: { role: 'back', kos: 1, position: 1 } }), result: 'win', notes: 'Old note' },
      game({}),
      game({}),
    ],
  }
  const props = { team: 'Home', opponent: 'Away', mine: mons, theirs: [], fixtures: [], storage: 'test:old', bestOf: 3 as const }

  it('load unchanged in doubles', () => {
    localStorage.setItem('test:old:practice', JSON.stringify(old))
    render(<GameNotebook {...props} />)
    expect(screen.getByLabelText('You · Home Lead 1')).toHaveValue('p0')
    expect(screen.getByLabelText('You · Home Lead 1 KOs')).toHaveValue('2')
    expect(screen.getByLabelText('You · Home Backup 2')).toHaveValue('p1')
    expect(screen.getByLabelText('What happened?')).toHaveValue('Old note')
  })

  it('load in singles: the lead stays the lead and backups keep their order', () => {
    localStorage.setItem('test:old:practice', JSON.stringify(old))
    render(<PrepRulesProvider value={SINGLES}><GameNotebook {...props} /></PrepRulesProvider>)
    expect(screen.getByLabelText('You · Home Lead')).toHaveValue('p0')
    expect(screen.getByLabelText('You · Home 3rd')).toHaveValue('p1')
    expect(screen.getByLabelText('You · Home 3rd KOs')).toHaveValue('1')
  })
})
