import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { TYPE_COLORS } from '@/utils/pokemon'

const still = vi.hoisted(() => ({ value: false }))
vi.mock('@/hooks/useStillSprites', () => ({ useStillSprites: () => still.value }))
vi.mock('@/hooks/usePokemon', () => ({ usePokemonIndexById: () => ({ data: new Map([['445', { types: [{ name: 'dragon' }, { name: 'ground' }] }]]) }) }))

import { SlantedTypePanel, SlantedTypeStrip } from '@/components/pokemon/SlantedTypePanel'

afterEach(() => { cleanup(); still.value = false })
const chomp = { pokemonId: '445', pokemonName: 'garchomp' }
const src = () => screen.getByRole('img', { name: 'Garchomp' }).getAttribute('src') ?? ''
const vars = (el: HTMLElement) => [el.style.getPropertyValue('--slant-upper'), el.style.getPropertyValue('--slant-lower')]

it('paints the two types and names the Pokemon', () => {
  const { container } = render(<SlantedTypePanel {...chomp} types={['dragon', 'ground']} meta="18 pts" />)
  expect(vars(container.querySelector<HTMLElement>('[data-slant-panel]')!)).toEqual([TYPE_COLORS.dragon, TYPE_COLORS.ground])
  expect(screen.getByText('Garchomp')).toBeVisible()
  expect(screen.getByText('18 pts')).toBeVisible()
})

it('is animated by default and still on request or when the viewer prefers it', () => {
  render(<SlantedTypePanel {...chomp} />)
  expect(src()).toMatch(/\.gif$/)
  cleanup()
  render(<SlantedTypePanel {...chomp} still />)
  expect(src()).toMatch(/\.png$/)
  cleanup()
  render(<SlantedTypePanel {...chomp} animated={false} />)
  expect(src()).toMatch(/\.png$/)
  cleanup()
  still.value = true
  render(<SlantedTypePanel {...chomp} />)
  expect(src()).toMatch(/\.png$/)
})

it('falls back from a broken GIF to a PNG', () => {
  render(<SlantedTypePanel {...chomp} />)
  for (let i = 0; i < 4 && src().endsWith('.gif'); i++) fireEvent.error(screen.getByRole('img'))
  expect(src()).toMatch(/\.png$/)
})

it('lists a row with looked-up types and counts the rest', () => {
  const mons = Array.from({ length: 8 }, () => chomp)
  const { container } = render(<QueryClientProvider client={new QueryClient()}><SlantedTypeStrip compact label="Lancers roster" mons={mons} /></QueryClientProvider>)
  const list = screen.getByRole('list', { name: 'Lancers roster' })
  expect(within(list).getAllByRole('listitem')).toHaveLength(7)
  expect(within(list).getByText('2 more')).toBeInTheDocument()
  expect(vars(container.querySelector<HTMLElement>('[data-slant-panel]')!)).toEqual([TYPE_COLORS.dragon, TYPE_COLORS.ground])
})
