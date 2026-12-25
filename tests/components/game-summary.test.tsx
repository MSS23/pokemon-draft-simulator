import { expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { GameSummary } from '@/components/prep/GameSummary'
import type { Game } from '@/components/prep/GameNotebook'

vi.mock('@/components/ui/pokemon-sprite', () => ({ PokemonSprite: () => null }))
const mon = { name: 'sylveon', pickId: 'p', pokemonId: '700', types: [], abilities: [], stats: null }
const game: Game = { mine: { p: { role: 'lead', kos: 0 } }, theirs: {}, notes: 'Saw Reflect', result: 'win', changes: '' }

it('shows the BO1 lead and explicit zero without phantom rounds', () => {
  render(<GameSummary mine={[mon]} theirs={[]} games={[game]} />)
  expect(screen.getByText('Lead')).toBeVisible()
  expect(screen.getAllByText('0')).toHaveLength(4)
  expect(screen.queryByText('G2')).toBeNull()
  expect(screen.getByText('Saw Reflect')).toBeVisible()
})

it('distinguishes missing, unknown and zero KOs while switching roles across games', () => {
  render(<GameSummary mine={[mon]} theirs={[mon]} games={[game,
    { ...game, mine: { p: { role: 'back', kos: null } }, changes: 'Held back' },
    { ...game, mine: {}, theirs: { p: { role: 'lead', kos: 2 } } },
  ]} />)
  const [us, them] = screen.getAllByRole('table')
  expect(within(us).getByRole('row', { name: /Sylveon Lead 0 Back \? — 0\+/ })).toBeVisible()
  expect(within(them).getByRole('row', { name: /Sylveon — — Lead 2 2/ })).toBeVisible()
  expect(screen.getByText('Held back')).toBeVisible()
})
