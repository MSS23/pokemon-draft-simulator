/** A split season is two leagues on one draft: the results page must link each coach to their own conference. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { RecapSteps } from '@/components/draft/DraftRecap'

type Row = Record<string, unknown>
const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  /** The team left without its one pick; '' = every roster is full. */
  shortTeam: '' as string | null,
  leagues: [] as Record<string, unknown>[],
  matches: [] as Record<string, unknown>[],
  failConferenceRead: false,
  hold: null as Promise<void> | null,
  success: null as unknown as ReturnType<typeof vi.fn>,
  push: null as unknown as ReturnType<typeof vi.fn>,
  error: null as unknown as ReturnType<typeof vi.fn>,
  onShare: null as (() => Promise<void>) | null,
  onLeagueCreated: null as ((id: string) => void) | null,
}))

/** Just enough of the query builder for the league lookup and the schedule; LeagueService itself is real. */
vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: (table: string) => {
      let rows: Row[] = [...(table === 'leagues' ? state.leagues : state.matches)]
      let error: { message: string } | null = null
      const query = {
        select: () => query,
        eq: (column: string, value: unknown) => {
          if (column === 'league_teams.team_id') {
            if (state.failConferenceRead) error = { message: 'network' }
            rows = rows.filter(r => (r.teams as unknown[]).includes(value))
          } else rows = rows.filter(r => r[column] === value)
          return query
        },
        in: (column: string, values: unknown[]) => { rows = rows.filter(r => values.includes(r[column])); return query },
        like: (column: string, pattern: string) => { rows = rows.filter(r => String(r[column] ?? '').includes(pattern.replaceAll('%', ''))); return query },
        order: (column: string, o: { ascending: boolean }) => {
          rows.sort((a, b) => (a[column]! < b[column]! ? -1 : a[column]! > b[column]! ? 1 : 0) * (o.ascending ? 1 : -1))
          return query
        },
        limit: (n: number) => { rows = rows.slice(0, n); return query },
        maybeSingle: async () => {
          await state.hold
          if (error) return { data: null, error }
          return rows.length > 1 ? { data: null, error: { message: 'multiple rows' } } : { data: rows[0] ?? null, error: null }
        },
        then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: error ? null : rows, error }).then(resolve),
      }
      return query
    },
  },
}))
vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'ROOM1' }), useRouter: () => ({ push: state.push }) }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: state.user }) }))
vi.mock('@/lib/notifications', () => ({ notify: { success: (...a: unknown[]) => state.success(...a), error: (...a: unknown[]) => state.error?.(...a) } }))
vi.mock('@/lib/draft-service', () => ({
  DraftService: {
    getDraftState: async () => ({
      draft: { id: 'draft-1', name: 'Split', status: 'completed', format: 'snake', host_id: 'user_B1', settings: { pokemonPerTeam: 1 }, budget_per_team: 100, max_teams: 4 },
      teams: ['A1', 'A2', 'B1', 'B2'].map((id, i) => ({ id, name: id, draft_order: i + 1, budget_remaining: 0 })),
      participants: ['A1', 'A2', 'B1', 'B2'].map(id => ({ id: `p${id}`, user_id: `user_${id}`, team_id: id, display_name: id, is_host: id === 'B1' })),
      picks: state.shortTeam === null ? [] : ['A1', 'A2', 'B1', 'B2'].filter(id => id !== state.shortTeam).map((id, i) => ({ id: `k${id}`, team_id: id, pokemon_id: String(i + 1), pokemon_name: 'x', cost: 1, pick_order: i + 1, round: 1 })),
    }),
  },
}))
vi.mock('@/hooks/useDraftRecapData', () => ({ useDraftRecapData: () => ({}) }))
vi.mock('@/components/draft/DraftRecap', () => ({
  DraftRecap: ({ steps, freeAgentsHref }: { steps: RecapSteps | null; freeAgentsHref: ((gaps: never[]) => string) | null }) => (
    <section aria-label="Recap">
      {steps?.kind === 'room' && <><a href={steps.build}>Build sets</a><a href={steps.prep}>{steps.prepLabel}</a></>}
      {freeAgentsHref && <a href={freeAgentsHref([])}>Free agents</a>}
    </section>
  ),
}))
vi.mock('@/components/draft/ResultsAnalysis', () => ({ ResultsAnalysis: ({ leagueId }: { leagueId: string | null }) => <p>Analysis league: {leagueId ?? 'none'}</p> }))
vi.mock('@/components/draft/DraftResults', () => ({ default: ({ onShare }: { onShare: () => Promise<void> }) => { state.onShare = onShare; return null } }))
vi.mock('@/components/draft/PokePasteExport', () => ({ PokePasteExportButton: () => null }))
vi.mock('@/components/league/CreateTournamentModal', () => ({ CreateTournamentModal: () => null }))
vi.mock('@/components/league/CreateLeagueModal', () => ({
  CreateLeagueModal: ({ onSuccess }: { onSuccess: (id: string) => void }) => { state.onLeagueCreated = onSuccess; return null },
}))

import DraftResultsPage from '@/app/draft/[id]/results/page'
import { LeagueService } from '@/lib/league-service'

const match = (league: string, week: number, home: string, away: string, notes: string | null = null): Row => ({
  id: `${league}-${week}-${home}`, league_id: league, week_number: week, match_number: 1, home_team_id: home, away_team_id: away,
  status: 'scheduled', notes, home_team: { id: home, name: home }, away_team: { id: away, name: away },
})
const league = (id: string, type: string, created: string, teams: string[]): Row => ({ id, draft_id: 'draft-1', league_type: type, created_at: created, settings: {}, teams })
const season = (newest: 'A' | 'B') => {
  state.leagues = [
    league('conf-a', 'split_conference_a', newest === 'A' ? '2026-02' : '2026-01', ['A1', 'A2']),
    league('conf-b', 'split_conference_b', newest === 'B' ? '2026-02' : '2026-01', ['B1', 'B2']),
  ]
  state.matches = [
    match('conf-a', 1, 'A1', 'A2'), match('conf-b', 1, 'B1', 'B2'),
    match('conf-a', 7, 'A1', 'B1', 'Cross-conference'), match('conf-a', 7, 'A2', 'B2', 'Cross-conference'),
  ]
}
const href = (name: string) => screen.getByRole('link', { name }).getAttribute('href')

/** Like the modal: calls back without waiting for the page's lookup. */
const create = () => act(async () => { state.onLeagueCreated!('conf-a') })
/** Where the last toast's button goes, or null when it has none. */
const toastTarget = () => {
  const options = state.success.mock.lastCall?.[2] as { action: { onClick: () => void } } | undefined
  if (!options) return null
  options.action.onClick()
  return state.push.mock.lastCall?.[0]
}

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false })))
  state.success = vi.fn()
  state.push = vi.fn()
  state.user = null
  state.shortTeam = ''
  state.failConferenceRead = false
  state.hold = null
  season('A')
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it.each([
  ['B1', 'A', 'conf-b', 'B2'],
  ['B1', 'B', 'conf-b', 'B2'],
  ['A1', 'A', 'conf-a', 'A2'],
  ['A1', 'B', 'conf-a', 'A2'],
] as const)('sends %s to their own conference when Conference %s is the newest league', async (team, newest, id, opponent) => {
  season(newest)
  state.user = { id: `user_${team}` }
  render(<DraftResultsPage />)
  const prep = `/league/${id}/prep?team=${team}&opponent=${opponent}&week=1`
  expect((await screen.findAllByRole('link', { name: 'Prep Week 1' }))[0].getAttribute('href')).toBe(prep)
  expect(href('Build sets')).toBe(`${prep}&tab=build`)
  expect(href('Free agents')).toMatch(new RegExp(`^/league/${id}/free-agents`))
  expect(screen.getByText(`Analysis league: ${id}`)).toBeInTheDocument()
  await waitFor(() => expect(href('Prep Week 1 →')).toBe(prep))
  expect(href('League hub')).toBe(`/league/${id}`)
})

it('looks the conference up again when sign-in resolves after the draft has loaded', async () => {
  const view = render(<DraftResultsPage />)
  expect(await screen.findByText('Analysis league: conf-a')).toBeInTheDocument()
  state.user = { id: 'user_B1' }
  view.rerender(<DraftResultsPage />)
  expect((await screen.findAllByRole('link', { name: 'Prep Week 1' }))[0].getAttribute('href')).toBe('/league/conf-b/prep?team=B1&opponent=B2&week=1')
})

it('switches the prep strip and the recap to the new season at once, without a reload', async () => {
  state.leagues = []
  state.user = { id: 'user_B1' }
  render(<DraftResultsPage />)
  expect(await screen.findByText('Analysis league: none')).toBeInTheDocument()
  expect(href('Prep a matchup →')).toBe('/draft/ROOM1/prep')
  expect(screen.queryByRole('link', { name: 'League hub' })).not.toBeInTheDocument()

  season('A')
  await create()
  const prep = '/league/conf-b/prep?team=B1&opponent=B2&week=1'
  await waitFor(() => expect(href('Prep Week 1 →')).toBe(prep))
  expect(href('League hub')).toBe('/league/conf-b')
  expect(screen.getByRole('heading', { name: 'Week 1 vs B2' })).toBeInTheDocument()
  for (const link of await screen.findAllByRole('link', { name: 'Prep Week 1' })) expect(link.getAttribute('href')).toBe(prep)
  expect(toastTarget()).toBe('/league/conf-b')
})

it('never sends a Conference B host to Conference A, or offers a second season, when the lookup after creating fails', async () => {
  state.leagues = []
  state.user = { id: 'user_B1' }
  const { container } = render(<DraftResultsPage />)
  expect(await screen.findByRole('button', { name: 'League Season' })).toBeInTheDocument()

  season('A')
  state.failConferenceRead = true
  await create()
  expect(await screen.findByRole('alert')).toHaveTextContent('Your season could not be loaded')
  expect(toastTarget()).toBeNull()
  expect(container.innerHTML).not.toContain('conf-a')
  expect(screen.queryByRole('button', { name: 'League Season' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Knockout Tournament' })).not.toBeInTheDocument()

  state.failConferenceRead = false
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(href('League hub')).toBe('/league/conf-b'))
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(container.innerHTML).not.toContain('conf-a')
})

it.each([
  ['the conference read fails', () => { state.failConferenceRead = true }],
  ['no conference lists the team', () => { state.leagues.forEach(l => { l.teams = [] }) }],
])('uses draft prep and offers no second season on load when %s', async (_, breakIt) => {
  breakIt()
  state.user = { id: 'user_B1' }
  const { container } = render(<DraftResultsPage />)
  expect(await screen.findByRole('alert')).toBeInTheDocument()
  expect(href('Prep a matchup →')).toBe('/draft/ROOM1/prep')
  expect(container.innerHTML).not.toContain('conf-a')
  expect(screen.queryByRole('button', { name: 'League Season' })).not.toBeInTheDocument()
})

it('offers no second season while the lookup after creating is pending, or when it and a retry find nothing', async () => {
  const offers = () => screen.queryAllByRole('button', { name: /^(League Season|Knockout Tournament)$/ })
  state.leagues = []
  state.user = { id: 'user_B1' }
  render(<DraftResultsPage />)
  await screen.findByRole('button', { name: 'League Season' })
  expect(offers()).toHaveLength(2)

  // The modal calls back and closes at once; the lookup is still on the wire.
  let release = () => {}
  state.hold = new Promise<void>(resolve => { release = resolve })
  await create()
  expect(offers()).toHaveLength(0)
  expect(screen.getByRole('status')).toHaveTextContent('Loading your season')
  expect(screen.getByRole('button', { name: 'Try again' })).toBeDisabled()
  expect(state.success).not.toHaveBeenCalled()

  // It comes back empty, and so does a retry: creation did succeed, so it stays closed.
  await act(async () => release())
  expect(await screen.findByRole('alert')).toHaveTextContent('Your season could not be loaded')
  expect(offers()).toHaveLength(0)
  expect(toastTarget()).toBeNull()
  state.hold = null
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Try again' })) })
  expect(await screen.findByRole('alert')).toBeInTheDocument()
  expect(offers()).toHaveLength(0)

  season('A')
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(href('League hub')).toBe('/league/conf-b'))
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(offers()).toHaveLength(0)
})

it('warns the host about short rosters once, and no one else', async () => {
  state.shortTeam = 'A2'
  state.user = { id: 'user_B1' }
  const { unmount } = render(<DraftResultsPage />)
  expect(await screen.findByRole('alert')).toHaveTextContent('1 of 4 rosters short of 1: A2 (0)')
  expect(screen.getAllByText(/short of/)).toHaveLength(1)
  unmount()
  state.user = { id: 'user_A1' }
  render(<DraftResultsPage />)
  await screen.findByText('Analysis league: conf-a')
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

it('titles the page with the draft name and puts the recap before the checklist', async () => {
  state.user = { id: 'user_B1' }
  render(<DraftResultsPage />)
  expect(await screen.findByRole('heading', { level: 1, name: 'Draft Recap: Split' })).toBeInTheDocument()
  expect(screen.getByText('ROOM1')).toBeInTheDocument()
  expect(screen.queryByRole('link', { name: /Back to/ })).toBeNull()
  const recap = screen.getByRole('region', { name: 'Recap' })
  expect(recap.compareDocumentPosition(await screen.findByText('Commissioner checklist')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
})

it('loads the schedule once, so the recap, the checklist and the strip name the same next match', async () => {
  const schedule = vi.spyOn(LeagueService, 'getFullSchedule')
  state.user = { id: 'user_B1' }
  render(<DraftResultsPage />)
  await waitFor(() => expect(href('Prep Week 1 →')).toBe('/league/conf-b/prep?team=B1&opponent=B2&week=1'))
  expect(schedule).toHaveBeenCalledExactlyOnceWith('conf-b')
  schedule.mockRestore()
})

it('Share shows the link when the clipboard refuses, and claims nothing', async () => {
  season('A')
  state.user = { id: 'user_A1' }
  state.onShare = null
  state.error = vi.fn()
  Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true })
  render(<DraftResultsPage />)
  await waitFor(() => expect(state.onShare).not.toBeNull())
  await act(async () => { await state.onShare!() })
  expect(state.error).toHaveBeenCalledWith(expect.any(String), expect.stringContaining('/results'), expect.anything())
  expect(state.success).not.toHaveBeenCalled()
})
