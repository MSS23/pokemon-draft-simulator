import { expect, it } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { FormatPoolSearch } from '@/components/formats/FormatPoolSearch'

const names = ['Mr. Mime', 'Kommo-o', "Farfetch'd", 'Flabébé', 'Garchomp']

it.each([
  ['mr mime', ['Mr. Mime']], ['kommo o', ['Kommo-o']], ['farfetchd', ["Farfetch'd"]], ['flabebe', ['Flabébé']], ['CHOMP', ['Garchomp']],
  ['  ', names], ['!!', []],
])('"%s" finds %j', (typed, found) => {
  render(<FormatPoolSearch tiers={[{ cost: 5, list: names.map((name, i) => ({ id: String(i + 1), name })) }]} />)
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: typed } })
  expect(screen.queryAllByRole('listitem').map(li => li.textContent)).toEqual(found)
})
