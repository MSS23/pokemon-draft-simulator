import { expect, it } from 'vitest'
import { leagueEntry, type LeagueActivity } from '@/lib/my-leagues'

const now = Date.parse('2026-12-30T12:00:00Z')
const match = (over: Partial<LeagueActivity['open'][number]> = {}) => ({ week_number: 2, home_team_id: 'me', away_team_id: 'them', status: 'scheduled', scheduled_date: null, notes: null, ...over })
const entry = (open: LeagueActivity['open'], over: Partial<LeagueActivity['league']> = {}, offers = 0) =>
  leagueEntry({ league: { id: 'L', name: 'Rage', status: 'active', league_type: 'single', current_week: 2, total_weeks: 6, ...over }, teamId: 'me', open, offers }, now)
const sent = (side: 'home' | 'away') => JSON.stringify({ submissions: { [side]: { homeScore: 1 } } })

it.each([
  ['this week still to play', [match()], 'Week 2 · Prep your match', false],
  ['a week marker is no agreed time', [match({ scheduled_date: '2026-12-28T00:00:00Z' })], 'Week 2 · Prep your match', false],
  ['an agreed time has passed', [match({ scheduled_date: '2026-12-30T10:30:00Z' })], 'Week 2 · Report your result', true],
  ['being played', [match({ status: 'in_progress' })], 'Week 2 · Report your result', true],
  ['the other coach reported', [match({ notes: sent('away') })], 'Week 2 · Confirm the result', true],
  ['I reported and wait', [match({ notes: sent('home') })], 'Week 2 · Prep your match', false],
  ['an older match is open', [match({ week_number: 1 })], 'Week 1 · Match still open', true],
  ['an older match stays open beside this week', [match({ week_number: 1 }), match()], 'Week 1 · Match still open', true],
  ['nothing left this week', [match({ week_number: 5 })], 'Week 2 of 6', false],
  ['notes that are plain text', [match({ notes: 'Cross-conference' })], 'Week 2 · Prep your match', false],
])('%s', (_case, open, line, needsAction) => {
  expect(entry(open)).toMatchObject({ href: '/league/L', line, needsAction })
})

it('puts a trade offer first and opens the trades', () => {
  expect(entry([match({ status: 'in_progress' })], {}, 1)).toMatchObject({ href: '/league/L/trades', line: 'Trade offer to answer', needsAction: true })
})

it('names a season that has not started and a knockout', () => {
  expect(entry([match()], { status: 'scheduled' }).line).toBe('Season not started')
  expect(entry([], { league_type: 'knockout' }).href).toBe('/tournament/L')
})
