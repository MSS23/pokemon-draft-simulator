import { useState } from 'react'
import { expect, it } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { CalcConditions } from '@/components/league/CalcConditions'
import type { DamageConditions } from '@/lib/matchup-calc'

function Panel({ gen = 9, doubles = true }: { gen?: 6 | 9; doubles?: boolean }) {
  const [value, setValue] = useState<DamageConditions>({})
  return <CalcConditions value={value} onChange={setValue} gen={gen} doubles={doubles} />
}

it('summarizes active conditions when collapsed and clears them together', () => {
  render(<Panel />)
  const summary = screen.getByText('Battle conditions').closest('summary')!
  fireEvent.click(summary)
  const reset = screen.getByRole('button', { name: 'Reset conditions' })
  expect(reset).toBeDisabled()
  for (const name of ['Critical hit', 'Burn', 'Helping Hand', 'Reflect', 'Light Screen', 'Aurora Veil']) {
    fireEvent.click(screen.getByRole('checkbox', { name }))
    expect(summary).toHaveTextContent(name)
  }
  const terrain = screen.getByRole('combobox', { name: 'Terrain' })
  fireEvent.change(terrain, { target: { value: 'Electric' } })
  fireEvent.click(summary)
  expect(summary).toHaveTextContent('Electric Terrain')
  fireEvent.click(summary)
  fireEvent.click(reset)
  expect(summary).toHaveTextContent('None')
  expect(terrain).toHaveValue('')
  expect(screen.queryAllByRole('checkbox', { checked: true })).toHaveLength(0)
})

it('hides invalid singles and generation six options', () => {
  render(<Panel gen={6} doubles={false} />)
  fireEvent.click(screen.getByText('Battle conditions').closest('summary')!)
  expect(screen.queryByText('Helping Hand')).toBeNull()
  expect(screen.queryByText('Aurora Veil')).toBeNull()
  expect(screen.queryByText('Psychic')).toBeNull()
  expect(screen.getByText('Misty')).toBeInTheDocument()
})

it('allows switching formats only when the calculator offers the choice', () => {
  function Switchable() {
    const [doubles, setDoubles] = useState(false)
    return <CalcConditions gen={9} value={{}} onChange={() => {}} doubles={doubles} onDoublesChange={setDoubles} />
  }
  render(<Switchable />)
  const summary = screen.getByText('Battle conditions').closest('summary')!
  expect(summary).toHaveTextContent('Singles')
  fireEvent.click(summary)
  expect(screen.queryByText('Helping Hand')).toBeNull()
  fireEvent.click(screen.getByRole('checkbox', { name: 'Doubles' }))
  expect(summary).toHaveTextContent('Doubles')
  expect(screen.getByRole('checkbox', { name: 'Helping Hand' })).toBeInTheDocument()
})
