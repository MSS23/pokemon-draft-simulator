import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { LeagueNav } from '@/components/league/LeagueNav'

const nav = vi.hoisted(() => ({ path: '/league/cup' }))
const offers = vi.hoisted(() => vi.fn())
vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'cup' }), usePathname: () => nav.path }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null }) }))
vi.mock('@/lib/league-service', () => ({ LeagueService: {} }))
vi.mock('@/lib/my-leagues', () => ({ countTradeOffers: offers }))
vi.mock('@/lib/notifications', () => ({ notify: { error: vi.fn() } }))

afterEach(cleanup)

const names = (label: string) => {
  const bar = screen.queryByRole('navigation', { name: label })
  return bar && within(bar).getAllByRole('link').map(l => l.textContent)
}
const current = () => screen.getAllByRole('link').filter(l => l.getAttribute('aria-current') === 'page').map(l => l.textContent)
const show = (path: string, props: Partial<Parameters<typeof LeagueNav>[0]> = {}) => {
  nav.path = '/league/cup' + path
  offers.mockReset().mockResolvedValue(0)
  render(<LeagueNav leagueName="Cup" isCommissioner={false} myTeamId="mine" {...props} />)
}

describe('League navigation', () => {
  it('has five tabs for a coach and three for a visitor', () => {
    show('')
    expect(names('League')).toEqual(['Home', 'Matches', 'Teams', 'My team', 'Moves'])
    expect(screen.queryByText('Viewing only')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Commissioner menu' })).toBeNull()
    cleanup()
    show('/schedule', { myTeamId: null })
    expect(names('League')).toEqual(['Home', 'Matches', 'Teams'])
    expect(names('Matches')).toEqual(['Schedule', 'Results'])
    expect(screen.getByText('Viewing only')).toBeVisible()
  })

  // Every league page keeps a place: its tab and its own link in that tab's row, or its pill in the header.
  it.each([
    ['', ['Home']],
    ['/schedule', ['Matches', 'Schedule']],
    ['/prep', ['Matches', 'Prep']],
    ['/weekly-results', ['Matches', 'Results']],
    ['/rankings', ['Power Rankings']],
    ['/stats', ['Stats']],
    ['/teams', ['Teams']],
    ['/team/other', ['Teams']],
    ['/team/mine', ['My team']],
    ['/trades', ['Moves', 'Trades']],
    ['/free-agents', ['Moves', 'Free agency']],
    ['/admin', []],
  ])('marks where %s belongs', (path, expected) => {
    show(path)
    expect(current()).toEqual(expected)
  })

  it.each([
    ['', 'Cup'], ['/schedule', 'Cup: Schedule'], ['/prep', 'Cup: Prep'], ['/weekly-results', 'Cup: Results'], ['/teams', 'Cup: Teams'], ['/team/mine', 'Cup: My team'],
    ['/team/other', 'Cup: Team'], ['/trades', 'Cup: Trades'], ['/free-agents', 'Cup: Free agency'], ['/stats', 'Cup: Stats'], ['/rankings', 'Cup: Power Rankings'], ['/admin', 'Cup: Commissioner tools'],
  ])('names the page %s in its one h1', (path, title) => {
    show(path)
    expect(screen.getAllByRole('heading', { level: 1 }).map(h => h.textContent)).toEqual([title])
  })

  it.each([['a coach', { myTeamId: 'mine' }], ['a visitor', { myTeamId: null }], ['the commissioner', { isCommissioner: true }]])('shows Stats and Power Rankings on every page to %s', (_who, props) => {
    for (const path of ['', '/schedule', '/stats', '/teams', '/trades', '/admin']) {
      show(path, props)
      // One link each, always in the header.
      expect(screen.getByRole('link', { name: 'Stats' })).toHaveAttribute('href', '/league/cup/stats')
      expect(screen.getByRole('link', { name: /Rankings$/ })).toHaveAttribute('href', '/league/cup/rankings')
      expect(names('League')).not.toContain('Stats')
      expect(names('League stats')).toEqual(['Stats', 'Power Rankings'])
      cleanup()
    }
  })

  it('hides Moves when trades are off and Free agency when claims are off', () => {
    show('/schedule', { settings: { enableTrades: false } })
    expect(names('League')).toEqual(['Home', 'Matches', 'Teams', 'My team'])
    cleanup()
    show('/trades', { settings: { enableWaivers: false } })
    expect(names('Moves')).toBeNull()
  })

  it('counts the trade offers that wait for an answer', async () => {
    nav.path = '/league/cup'
    offers.mockReset().mockResolvedValue(2)
    render(<LeagueNav leagueName="Cup" isCommissioner={false} myTeamId="mine" />)
    expect(await screen.findByRole('link', { name: 'Moves 2 offers to answer' })).toHaveAttribute('href', '/league/cup/trades')
    expect(offers).toHaveBeenCalledWith('cup', 'mine')
  })

  it('keeps every commissioner tool in the gear menu', async () => {
    const onSettingsClick = vi.fn()
    show('', { isCommissioner: true, onSettingsClick })
    fireEvent.keyDown(screen.getByRole('button', { name: 'Commissioner menu' }), { key: 'Enter' })
    const items = await screen.findAllByRole('menuitem')
    expect(items.map(i => [i.textContent, i.getAttribute('href')])).toEqual([
      ['League settings', null],
      ['Results, week and schedule', '/league/cup/admin'],
      ['Trade reviews', '/league/cup/admin?tab=trades'],
      ['Announcements', '/league/cup/admin?tab=announcements'],
      ['Power rules and imports', '/league/cup/admin?tab=settings'],
      ['Playoffs', '/league/cup#playoffs'],
    ])
    fireEvent.click(items[0])
    expect(onSettingsClick).toHaveBeenCalled()
  })

  it('opens the league settings on the home page from any other page', async () => {
    show('/stats', { isCommissioner: true })
    fireEvent.keyDown(screen.getByRole('button', { name: 'Commissioner menu' }), { key: 'Enter' })
    expect(await screen.findByRole('menuitem', { name: 'League settings' })).toHaveAttribute('href', '/league/cup?settings=1')
  })
})
