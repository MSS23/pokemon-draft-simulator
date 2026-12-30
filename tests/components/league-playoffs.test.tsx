import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const service = vi.hoisted(() => ({
  swapPlayoffSeeds: vi.fn(), lockPlayoffs: vi.fn(), reportPlayoffResult: vi.fn(), syncPlayoffs: vi.fn(), getLeagueScoutingData: vi.fn(),
}))
vi.mock('@/lib/league-service', () => ({ LeagueService: service }))
vi.mock('@/lib/share-card', async original => ({ ...await original<object>(), loadSprite: async () => null }))
vi.mock('@/lib/notifications', () => ({ notify: { error: vi.fn(), success: vi.fn() } }))

import { LeaguePlayoffs } from '@/components/league/LeaguePlayoffs'
import { leagueMvpQuery } from '@/components/league/league-mvp-query'
import { lockBracket, seedPlayoffs, type PlayoffRow } from '@/lib/playoffs'
import type { Tournament } from '@/lib/tournament-service'

const teams = Array.from({ length: 8 }, (_, i) => ({ id: `t${i + 1}`, name: `Team ${i + 1}` }))
const onChange = vi.fn()
const show = async (tournament: Tournament, matches: PlayoffRow[] = [], isCommissioner = true, myTeamId: string | null = null) => {
  const ui = render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <LeaguePlayoffs leagueId="L" leagueName="Rage" tournament={tournament} matches={matches} teams={teams} colorOf={() => '#123456'} isCommissioner={isCommissioner} myTeamId={myTeamId} onChange={onChange} onReseed={vi.fn()} />
    </QueryClientProvider>)
  await act(async () => {})
  return ui
}
const done = (id: string, bracketId: string, home: string, away: string): PlayoffRow =>
  ({ id, status: 'completed', homeTeamId: home, awayTeamId: away, winnerTeamId: home, notes: JSON.stringify({ bracketMatchId: bracketId, reportedSeries: [2, 1] }) })
const seeded = seedPlayoffs('P', teams, 4)
beforeEach(() => {
  vi.clearAllMocks()
  for (const f of Object.values(service)) f.mockResolvedValue(seeded)
  service.getLeagueScoutingData.mockResolvedValue({ matches: [], legacy: new Map(), picks: new Map() })
})

describe('LeaguePlayoffs', () => {
  it('lets the commissioner swap two seeds and lock', async () => {
    await show(seeded)
    fireEvent.click(screen.getByRole('button', { name: /Team 1/ }))
    expect(screen.getByRole('status')).toHaveTextContent('Seed 1, Team 1, is selected')
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Team 4/ })) })
    expect(service.swapPlayoffSeeds).toHaveBeenCalledExactlyOnceWith('L', 't1', 't4')
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Lock bracket' })) })
    expect(service.lockPlayoffs).toHaveBeenCalledWith('L')
  })

  it('gives a coach, and a locked bracket, no way to swap', async () => {
    const coach = await show(seeded, [], false)
    expect(screen.queryByRole('button', { name: /Team 1/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Lock bracket' })).toBeNull()
    coach.unmount()
    await show(lockBracket(seeded))
    expect(screen.queryByRole('button', { name: /Team 1/ })).toBeNull()
  })

  it('has one tab per round: three for 8 teams, two for 4', async () => {
    const tabs = () => within(screen.getByRole('group', { name: 'Playoff round' })).getAllByRole('button').map(b => b.textContent)
    const eight = await show(seedPlayoffs('P', teams, 8), [], false)
    expect(tabs()).toEqual(['Quarterfinals', 'Semifinals', 'Finals'])
    fireEvent.click(screen.getByRole('button', { name: 'Finals' }))
    expect(screen.getByRole('button', { name: 'Finals' })).toHaveAttribute('aria-pressed', 'true')
    eight.unmount()
    await show(seeded, [], false)
    expect(tabs()).toEqual(['Semifinals', 'Finals'])
  })

  it('links Prep and Match report only for a pairing with a real match', async () => {
    const row: PlayoffRow = { ...done('m1', 'round-1-match-1', 't1', 't4'), status: 'scheduled', winnerTeamId: null }
    const { container } = await show(lockBracket(seeded), [row], false)
    const [first, second] = [...container.querySelectorAll<HTMLElement>('[data-pairing]')]
    expect(within(first).getByRole('link', { name: 'Prep' })).toHaveAttribute('href', '/league/L/prep?team=t1&opponent=t4')
    expect(within(first).getByRole('link', { name: 'Match report' })).toHaveAttribute('href', '/league/L/matchup/m1/report')
    expect(within(second).queryAllByRole('link')).toEqual([])
  })

  it.each([
    ['home', 't1', 'team=t1&opponent=t4'],
    ['away', 't4', 'team=t4&opponent=t1'],
  ])('opens Prep from the %s coach\'s own side', async (_, me, query) => {
    const row: PlayoffRow = { ...done('m1', 'round-1-match-1', 't1', 't4'), status: 'scheduled', winnerTeamId: null }
    await show(lockBracket(seeded), [row], false, me)
    expect(screen.getByRole('link', { name: 'Prep' })).toHaveAttribute('href', `/league/L/prep?${query}`)
  })

  const open = (bracketId: string, home: string, away: string, battleFormat: string): PlayoffRow =>
    ({ ...done('m1', bracketId, home, away), status: 'scheduled', winnerTeamId: null, battleFormat, notes: JSON.stringify({ bracketMatchId: bracketId }) })

  it.each([
    ['best_of_1', ['1-0'], ['0-0', '1-1', '2-0', '2-1']],
    ['best_of_3', ['2-0', '2-1', '1-2'], ['1-0', '1-1', '2-2', '3-0', '3-2', '2-']],
    ['best_of_5', ['3-0', '3-2'], ['2-1', '3-3', '4-1']],
  ])('takes only a finished %s', async (format, good, bad) => {
    const { container } = await show(lockBracket(seeded), [open('round-1-match-1', 't1', 't4', format)])
    const first = within(container.querySelector<HTMLElement>('[data-pairing]')!)
    fireEvent.click(first.getByRole('button', { name: 'Enter score' }))
    const save = (score: string) => {
      score.split('-').forEach((value, i) => fireEvent.change(first.getByLabelText(`Games won by Team ${[1, 4][i]}`), { target: { value } }))
      return !(first.getByRole('button', { name: 'Save result' }) as HTMLButtonElement).disabled
    }
    expect(good.filter(s => !save(s))).toEqual([])
    expect(bad.filter(save)).toEqual([])
  })

  it('records a series score', async () => {
    const { container } = await show(lockBracket(seeded), [open('round-1-match-1', 't1', 't4', 'best_of_3')])
    const first = within(container.querySelector<HTMLElement>('[data-pairing]')!)
    fireEvent.click(first.getByRole('button', { name: 'Enter score' }))
    fireEvent.change(first.getByLabelText('Games won by Team 1'), { target: { value: '1' } })
    fireEvent.change(first.getByLabelText('Games won by Team 4'), { target: { value: '1' } })
    expect(first.getByRole('button', { name: 'Save result' })).toBeDisabled()
    fireEvent.change(first.getByLabelText('Games won by Team 4'), { target: { value: '2' } })
    await act(async () => { fireEvent.click(first.getByRole('button', { name: 'Save result' })) })
    expect(service.reportPlayoffResult).toHaveBeenCalledWith('L', 'round-1-match-1', 't4', { participant1: 1, participant2: 2 })
  })

  it('crowns the champion once the final is played, and does not invent an MVP', async () => {
    const semis = [done('a', 'round-1-match-1', 't1', 't4'), done('b', 'round-1-match-2', 't2', 't3')]
    const early = await show(lockBracket(seeded), semis, false)
    expect(screen.queryByRole('region', { name: 'Season Champion' })).toBeNull()
    early.unmount()
    await show(lockBracket(seeded), [...semis, done('c', 'round-2-match-1', 't1', 't2')], false)
    const banner = await screen.findByRole('region', { name: 'Season Champion' })
    expect(banner).toHaveTextContent('Team 1')
    expect(await within(banner).findByText(/No playoffs MVP/)).toBeVisible()
    expect(service.syncPlayoffs).not.toHaveBeenCalled()
  })

  describe('playoffs MVP after the final', () => {
    const semis = [done('a', 'round-1-match-1', 't1', 't4'), done('b', 'round-1-match-2', 't2', 't3')]
    const final = done('c', 'round-2-match-1', 't1', 't2')
    const report = (row: PlayoffRow, victims: number, team: 'home' | 'away', killer: string) => ({
      id: row.id, week_number: 9, status: 'completed', home_team_id: row.homeTeamId, away_team_id: row.awayTeamId, winner_team_id: row.winnerTeamId,
      notes: JSON.stringify({ ...JSON.parse(row.notes!), approvedSide: 'home', submissions: { home: { report: { games: [{
        gameNumber: 1, winner: 'home', brought: { home: [], away: [] },
        events: Array.from({ length: victims }, (_, i) => ({ victimTeam: team, victim: `v${i}`, killer, credit: 'direct' })),
      }] } } } }),
    })
    const picks = new Map([['leader', { name: 'garchomp', pokemonId: '445' }], ['finalist', { name: 'pelipper', pokemonId: '279' }]])
    const semifinal = { matches: [report(semis[1], 2, 'away', 'leader')], legacy: new Map(), picks }
    const all = { ...semifinal, matches: [...semifinal.matches, report(final, 4, 'away', 'finalist')] }
    const view = (client: QueryClient, matches: PlayoffRow[], change = onChange) => (
      <QueryClientProvider client={client}>
        <LeaguePlayoffs leagueId="L" leagueName="Rage" tournament={lockBracket(seeded)} matches={matches} teams={teams} colorOf={() => '#123456'} isCommissioner myTeamId={null} onChange={change} onReseed={vi.fn()} />
      </QueryClientProvider>)

    it('a final score replaces the cached semifinal leader', async () => {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
      service.getLeagueScoutingData.mockResolvedValue(semifinal)
      await client.fetchQuery(leagueMvpQuery('L')) // Best performers was opened before the final.
      const openFinal = { ...final, status: 'scheduled', winnerTeamId: null, battleFormat: 'best_of_3', notes: JSON.stringify({ bracketMatchId: 'round-2-match-1' }) }
      const ui = render(view(client, [...semis, openFinal]))
      service.getLeagueScoutingData.mockResolvedValue(all)
      fireEvent.click(screen.getByRole('button', { name: 'Enter score' }))
      fireEvent.change(screen.getByLabelText('Games won by Team 1'), { target: { value: '2' } })
      fireEvent.change(screen.getByLabelText('Games won by Team 2'), { target: { value: '0' } })
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save result' })) })
      expect(client.getQueryState(['league-mvp', 'L'])?.isInvalidated).toBe(true)
      ui.rerender(view(client, [...semis, final]))
      const banner = await screen.findByRole('region', { name: 'Season Champion' })
      expect(await within(banner).findByText(/4 KOs/)).toBeVisible()
      expect(banner).toHaveTextContent('Pelipper')
      expect(banner).not.toHaveTextContent('Garchomp')
    })

    it('the champion card cannot be downloaded or copied until the MVP is known', async () => {
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
      let arrive = (_: unknown) => {}
      service.getLeagueScoutingData.mockReturnValue(new Promise(resolve => { arrive = resolve }))
      render(view(new QueryClient({ defaultOptions: { queries: { retry: false } } }), [...semis, final]))
      fireEvent.click(screen.getByRole('button', { name: /^Season champion card/ }))
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })
      const controls = () => ['Download PNG', 'Copy image'].map(name => (screen.getByRole('button', { name }) as HTMLButtonElement).disabled)
      expect(controls()).toEqual([true, true])
      expect(screen.getByText('Loading match reports…')).toBeVisible()
      await act(async () => arrive(all))
      await waitFor(() => expect(controls()).toEqual([false, false]))
      expect(screen.getByRole('img', { name: /Playoffs MVP: Pelipper/ })).toBeVisible()
    })

    it('a failed load still allows the export, without an MVP', async () => {
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
      service.getLeagueScoutingData.mockRejectedValue(new Error('offline'))
      render(view(new QueryClient({ defaultOptions: { queries: { retry: false } } }), [...semis, final]))
      fireEvent.click(screen.getByRole('button', { name: /^Season champion card/ }))
      await waitFor(() => expect(screen.getByRole('button', { name: 'Download PNG' })).toBeEnabled())
      expect(screen.getByText(/Match reports could not load/)).toBeVisible()
    })

    it('a result saved on another page never shows the cached leader, even while the new totals load', async () => {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
      service.getLeagueScoutingData.mockResolvedValue(semifinal)
      await client.fetchQuery(leagueMvpQuery('L'))
      let arrive = (_: unknown) => {}
      service.getLeagueScoutingData.mockReturnValue(new Promise(resolve => { arrive = resolve }))
      render(view(client, [...semis, final]))
      const banner = await screen.findByRole('region', { name: 'Season Champion' })
      expect(banner).not.toHaveTextContent('Garchomp')
      await act(async () => arrive(all))
      expect(await within(banner).findByText('Pelipper')).toBeVisible()
    })
  })
})
