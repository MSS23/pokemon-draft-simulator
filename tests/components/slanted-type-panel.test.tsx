import { readFileSync } from 'node:fs'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { TYPE_COLORS } from '@/utils/pokemon'
import { contrastRatio } from '@/utils/team-colors'

const still = vi.hoisted(() => ({ value: false }))
vi.mock('@/hooks/useStillSprites', () => ({ useStillSprites: () => still.value }))
vi.mock('@/hooks/usePokemon', () => ({ usePokemonIndexById: () => ({ data: new Map([['445', { types: [{ name: 'dragon' }, { name: 'ground' }] }]]) }) }))

import { SlantedRoster, SlantedTypePanel, SlantedTypeStrip } from '@/components/pokemon/SlantedTypePanel'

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

it('is tall by default, with the name and details on the lower band, and sprite-only when compact', () => {
  const { container } = render(<SlantedTypePanel {...chomp} types={['dragon', 'ground']} meta={<p>18 pts</p>} />)
  const panel = container.querySelector<HTMLElement>('[data-slant-panel]')!
  expect(panel).toHaveClass('slant-tall')
  expect(panel.querySelector('.slant-art')).toContainElement(screen.getByRole('img', { name: 'Garchomp' }))
  const copy = panel.querySelector<HTMLElement>('.slant-copy')!
  expect(copy).toContainElement(screen.getByText('Garchomp'))
  expect(copy).toContainElement(screen.getByText('18 pts'))
  cleanup()
  const compact = render(<SlantedTypePanel {...chomp} compact />).container.querySelector('[data-slant-panel]')
  expect(compact).not.toHaveClass('slant-tall')
  expect(compact!.querySelector('[data-slant-name]')).toBeNull()
})

it('shows a whole roster, however large, and drains the colour of what was not looked for', () => {
  const mons = Array.from({ length: 11 }, (_, i) => ({ ...chomp, id: `p${i}`, faded: i > 0 }))
  const { container } = render(<SlantedRoster label="Lancers roster" mons={mons} />)
  const items = within(screen.getByRole('list', { name: 'Lancers roster' })).getAllByRole('listitem')
  expect(items).toHaveLength(11)
  expect(items.filter(li => li.dataset.faded)).toHaveLength(10)
  expect(vars(container.querySelector<HTMLElement>('[data-slant-panel]')!)).toEqual([TYPE_COLORS.dragon, TYPE_COLORS.ground])
})

it.each(Object.keys(TYPE_COLORS))('keeps the text of a faded %s panel at 4.5:1 or better', type => {
  const { container } = render(<SlantedRoster label="r" mons={[{ ...chomp, id: 'p', types: [type], faded: true, meta: '18 pts' }]} />)
  const panel = container.querySelector<HTMLElement>('[data-faded] [data-slant-panel]')!
  for (const band of vars(panel)) expect(contrastRatio(band, panel.style.getPropertyValue('--slant-text'))).toBeGreaterThanOrEqual(4.5)
})

it('greys only the art of a faded panel: a filter over the text would change its contrast', () => {
  const css = readFileSync('src/app/globals.css', 'utf8')
  expect([...css.matchAll(/([^{}]*\[data-faded\][^{}]*)\{/g)].map(m => m[1].trim().split('\n').at(-1))).toEqual(['.slant-roster > ul > li[data-faded] .slant-art'])
})

it.each([[4, '4'], [5, '5'], [6, '6'], [8, '4'], [10, '5'], [12, '6']])('lays %i Pokemon out in rows of %s on a wide page', (count, wide) => {
  const { container } = render(<SlantedRoster label="r" mons={Array.from({ length: count }, (_, i) => ({ ...chomp, id: `p${i}` }))} />)
  expect(container.querySelector<HTMLElement>('[data-slant-roster]')!.dataset.wide).toBe(wide)
})

it('shows a small PNG at once and drops it when the animated sprite has loaded', () => {
  const { container } = render(<SlantedTypePanel {...chomp} />)
  const preview = () => container.querySelector('[data-sprite-preview]')
  const fallback = () => container.querySelector('[data-sprite-fallback]')
  // Neither picture has arrived: the initials need no download.
  expect(fallback()).toHaveAttribute('data-sprite-fallback', 'GA')
  expect(preview()).toHaveAttribute('src', expect.stringMatching(/\/445\.png$/))
  // Not lazy, and silent: the real image carries the name.
  expect(preview()).not.toHaveAttribute('loading')
  expect(preview()).toHaveAttribute('aria-hidden', 'true')
  fireEvent.load(preview()!)
  expect(fallback()).toBeNull()
  fireEvent.load(screen.getByRole('img', { name: 'Garchomp' }))
  expect(preview()).toBeNull()
  expect(src()).toMatch(/\.gif$/)
})

it('keeps the initials while the small PNG is missing, until the real image has loaded', () => {
  const { container } = render(<SlantedTypePanel {...chomp} compact />)
  const fallback = () => container.querySelector('[data-sprite-fallback]')
  fireEvent.error(container.querySelector('[data-sprite-preview]')!)
  expect(fallback()).toHaveAttribute('data-sprite-fallback', 'GA')
  fireEvent.load(screen.getByRole('img', { name: 'Garchomp' }))
  expect(fallback()).toBeNull()
})
