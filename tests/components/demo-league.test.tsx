/** The demo season is over: its pages offer results, never prep, and every tab can be found on a phone. */
import { afterEach, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('@/components/league/ShareCard', () => ({ ShareCard: () => null }))

import { DemoLeague } from '@/components/demo/DemoLeague'
import { DEMO_MATCHES, DEMO_TEAMS, demoHref } from '@/lib/demo-league'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

it.each(['standings', 'schedule', 'teams'] as const)('offers no prep for a finished match on %s', section => {
  render(<DemoLeague section={section} />)
  // The Prep tab shows the tool; nothing else may link there.
  expect([...document.querySelectorAll(`a[href*="${demoHref('prep')}"]`)].map(a => a.textContent)).toEqual(['Prep'])
})

it('links each team to its last result', () => {
  render(<DemoLeague section="teams" />)
  const links = screen.getAllByRole('link', { name: /^Week 7 result vs / })
  expect(links).toHaveLength(DEMO_TEAMS.length)
  links.forEach((link, i) => {
    const match = DEMO_MATCHES.find(m => link.getAttribute('href') === `${demoHref('schedule')}#${m.id}`)
    expect([match?.homeTeamId, match?.awayTeamId]).toContain(DEMO_TEAMS[i].id)
  })
})

it('points to the tabs past the edge while there are some', () => {
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(600)
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(358)
  render(<DemoLeague section="standings" />)
  const strip = screen.getByRole('navigation', { name: 'Demo league' })
  expect(strip).toHaveAttribute('data-more-right')
  expect(strip.className).toMatch(/\bpeer\b/)
  expect(screen.getByTestId('more-tabs').getAttribute('class')).toContain('peer-data-[more-right]:flex')
  expect(strip.nextElementSibling).toBe(screen.getByTestId('more-tabs'))
})

it('shows the draft recap, which loads on its own', async () => {
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
  render(<QueryClientProvider client={new QueryClient()}><DemoLeague section="recap" /></QueryClientProvider>)
  expect(await screen.findByText('Grading the draft…', {}, { timeout: 5000 })).toBeInTheDocument()
  vi.unstubAllGlobals()
})
