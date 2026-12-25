import { useState, type ComponentProps } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { GameSide } from '@/components/prep/GameSide'

vi.mock('@/components/ui/pokemon-sprite', () => ({ PokemonSprite: () => null }))

function Side() {
  const [entries, setEntries] = useState<ComponentProps<typeof GameSide>['entries']>({})
  const mons = ['sylveon', 'dondozo', 'excadrill', 'gallade'].map((name, i) => ({
    pickId: 'pick-' + i, pokemonId: String(i), name, types: [], abilities: [], stats: null,
  }))
  return <GameSide title="Mine" mons={mons} entries={entries} onChange={setEntries} />
}
const slot = (name: string) => screen.getByLabelText('Mine ' + name)
const select = (name: string, value: string) => fireEvent.change(slot(name), { target: { value } })

describe('GameSide', () => {
  it('separates unknown from zero and prevents duplicate picks', () => {
    render(<Side />)
    select('Lead 1', 'pick-0')
    expect(slot('Lead 1 KOs')).toHaveValue('')
    expect(within(slot('Backup 1')).getByText('Sylveon')).toBeDisabled()
    select('Lead 1 KOs', '0')
    expect(slot('Lead 1 KOs')).toHaveValue('0')
    select('Lead 1', 'pick-1')
    expect(slot('Lead 1 KOs')).toHaveValue('')
    expect(within(slot('Backup 1')).getByText('Sylveon')).toBeEnabled()
  })
  it('limits the side to four kills and releases them on removal', () => {
    render(<Side />)
    select('Lead 1', 'pick-0')
    select('Backup 1', 'pick-1')
    select('Lead 1 KOs', '3')
    select('Backup 1 KOs', '1')
    expect(within(slot('Backup 1 KOs')).getByText('2')).toBeDisabled()
    expect(screen.getByText('4 KOs logged · 2/4')).toBeVisible()
    select('Lead 1', '')
    expect(within(slot('Backup 1 KOs')).getByText('4')).toBeEnabled()
    expect(slot('Backup 1 KOs')).toHaveValue('1')
  })
})
