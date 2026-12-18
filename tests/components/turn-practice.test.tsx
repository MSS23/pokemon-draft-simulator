import { expect, it, vi } from 'vitest'
import { fireEvent, screen, render, within } from '@testing-library/react'
import { TurnPractice } from '@/components/prep/TurnPractice'
import type { PrepData } from '@/lib/prep/types'
vi.mock('@/components/ui/pokemon-sprite', () => ({ PokemonSprite: () => null }))
const side = (prefix: string) => ['sylveon','dondozo','gallade'].map((name,i) => ({
  name, pickId: prefix+i, pokemonId:String(i), types:[], abilities:[], stats:null
}))
it('rehearses a switch and a move and undoes both without committing a match', () => {
  const data = { learnsets:{sylveon:{moves:['reflect']}}, moves:{reflect:{name:'Reflect',shortDesc:'Protects your side'}} } as unknown as PrepData
  render(<TurnPractice mine={side('a')} theirs={side('b')} data={data} />)
  const set = (label:string,value:string) => fireEvent.change(screen.getByLabelText(label),{target:{value}})
  expect(screen.getByText('Play turn 1')).toBeDisabled()
  set('Your left lead','a0')
  set('Your right lead','a1')
  set('Their left lead','b0')
  set('Their right lead','b1')
  set('Your left action','reflect')
  set('Your left target','Field')
  set('Your right action','swap:a2')
  fireEvent.click(screen.getByText('Play turn 1'))
  expect(screen.getByText(/Reflect → Field/)).toBeVisible()
  expect(within(screen.getByLabelText('Your right action')).getByText('Dondozo')).toBeTruthy()
  fireEvent.click(screen.getByText('Undo turn'))
  expect(screen.getByLabelText('Your right action')).toHaveValue('swap:a2')
  expect(screen.getByLabelText('Your left target')).toHaveValue('Field')
})
