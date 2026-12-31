import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { VsBanner } from '@/components/league/VsBanner'

vi.mock('@/hooks/usePokemon', () => ({ usePokemonIndexById: () => ({ data: undefined }) }))
vi.mock('@/hooks/useStillSprites', () => ({ useStillSprites: () => true }))

afterEach(cleanup)
const home = { name: 'Lagoon Lancers', color: '#3b82f6', detail: '3-1' }
const away = { name: 'Ember Knights', color: '#f43f5e' }
const banner = () => document.querySelector<HTMLElement>('[data-vs-banner]')!
const edges = () => ['--vs-home', '--vs-away'].map(v => banner().style.getPropertyValue(v))

it('says VS before the match, with the facts that exist', () => {
  render(<VsBanner eyebrow="Match preview · Week 4" home={home} away={away} meta={['Best of 3', null, false, 'Scheduled']} />)
  expect(screen.getByRole('heading', { level: 2, name: 'Lagoon Lancers vs Ember Knights' })).toBeInTheDocument()
  expect(screen.getByText('VS')).toBeVisible()
  expect(screen.getByText(/Best of 3/)).toHaveTextContent(/^Best of 3 · Scheduled$/)
  expect(screen.queryByText('You')).toBeNull()
  expect(edges()).toEqual([home.color, away.color])
})

it('shows the score, what it counts and the winner', () => {
  render(<VsBanner as="h1" eyebrow="Final" home={home} away={away} score={[1, 2]} winner="away" />)
  expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument()
  expect(screen.queryByText('VS')).toBeNull()
  expect(banner()).toHaveTextContent(/1\s*–\s*to 2\s*Series/)
  expect(screen.getAllByText('Winner')).toHaveLength(1)
})

it('marks my side blue and the opponent red, whichever side I play', () => {
  render(<VsBanner eyebrow="Prep" home={home} away={away} you="away" privateNote="Only you can see your prep" />)
  expect(screen.getAllByText('You')).toHaveLength(1)
  expect(edges()).toEqual(['var(--side-opponent)', 'var(--side-you)'])
  expect(screen.getByText('Only you can see your prep')).toBeVisible()
})

it('lists both rosters, and none when they are not known', () => {
  const mons = [{ pokemonId: '445', pokemonName: 'garchomp' }]
  render(<VsBanner eyebrow="Prep" home={{ ...home, mons }} away={{ ...away, mons: [] }} />)
  expect(screen.getByRole('list', { name: 'Lagoon Lancers roster' })).toBeInTheDocument()
  expect(screen.queryByRole('list', { name: 'Ember Knights roster' })).toBeNull()
})

it('names the team above each sprite row, in the order of the sides', () => {
  const mons = [{ pokemonId: '445', pokemonName: 'garchomp' }]
  render(<VsBanner eyebrow="Your match" home={{ ...home, mons }} away={{ ...away, mons }} />)
  const labels = [...document.querySelectorAll('[data-vs-strip-label]')]
  expect(labels.map(l => l.textContent)).toEqual(['Lagoon Lancers', 'Ember Knights'])
  expect(labels.map(l => l.nextElementSibling!.getAttribute('aria-label'))).toEqual(['Lagoon Lancers roster', 'Ember Knights roster'])
})

it('keeps the main button apart from the compact row', () => {
  render(<VsBanner eyebrow="Your match" home={home} away={away} primary={<button>Prep this match</button>} actions={<><button>Match preview</button><button>Game notes</button></>} />)
  const row = document.querySelector<HTMLElement>('[data-vs-actions]')!
  expect([...row.children].map(b => b.textContent)).toEqual(['Match preview', 'Game notes'])
  expect(row).not.toContainElement(screen.getByRole('button', { name: 'Prep this match' }))
})

it('keeps the two sprite rows visibly apart on desktop', () => {
  const mons = [{ pokemonId: '445', pokemonName: 'garchomp' }]
  render(<VsBanner eyebrow="Your match" home={{ ...home, mons }} away={{ ...away, mons }} />)
  expect(document.querySelector('[data-vs-strip-label]')!.parentElement!.parentElement).toHaveClass('md:grid-cols-2', 'md:gap-x-10', 'lg:gap-x-16')
})
