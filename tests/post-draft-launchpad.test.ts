import { describe, expect, it } from 'vitest'
import { launchpadSections, firstMatch, recapSteps, rosterPaste, type LaunchpadSnapshot } from '@/lib/post-draft-launchpad'

const teams = Array.from({ length: 8 }, (_, i) => ({ id: `t${i + 1}`, name: `Team ${i + 1}`, picks: 8 }))

const snap = (over: Partial<LaunchpadSnapshot> = {}): LaunchpadSnapshot => ({
  viewer: { isHost: false, isCommissioner: false, teamId: null },
  room: 'ABC123',
  minRoster: 8,
  teams,
  league: null,
  scheduleWeeks: null,
  firstMatch: null,
  tera: { enabled: false, declaredTeamIds: [], deadline: null },
  discord: null,
  copied: false,
  built: false,
  now: Date.parse('2026-12-27T12:00:00Z'),
  ...over,
})

const step = (s: LaunchpadSnapshot, role: 'commissioner' | 'coach', id: string) =>
  launchpadSections(s).find(x => x.role === role)?.steps.find(x => x.id === id)

describe('launchpad roles', () => {
  it('shows nothing to a guest or spectator', () => {
    expect(launchpadSections(snap())).toEqual([])
  })

  it('shows the commissioner checklist to the host and the coach checklist to a team owner', () => {
    expect(launchpadSections(snap({ viewer: { isHost: true, isCommissioner: false, teamId: null } })).map(s => s.title)).toEqual(['Commissioner checklist'])
    expect(launchpadSections(snap({ viewer: { isHost: false, isCommissioner: false, teamId: 't1' } })).map(s => s.title)).toEqual(['Coach checklist'])
    expect(launchpadSections(snap({ viewer: { isHost: false, isCommissioner: true, teamId: 't1' } })).map(s => s.title)).toEqual(['Commissioner checklist', 'Coach checklist'])
  })
})

describe('commissioner checklist', () => {
  const host = { viewer: { isHost: true, isCommissioner: false, teamId: null } }

  it('flags short rosters by name', () => {
    const s = snap({ ...host, teams: teams.map((t, i) => (i < 2 ? { ...t, picks: 6 } : t)) })
    const review = step(s, 'commissioner', 'review-rosters')!
    expect(review.status).toBe('todo')
    expect(review.detail).toBe('2 of 8 rosters short of 8: Team 1, Team 2')
    expect(step(snap(host), 'commissioner', 'review-rosters')).toMatchObject({ status: 'done', detail: 'All 8 rosters have 8 or more' })
  })

  it('walks the season step from create to schedule ready', () => {
    expect(step(snap(host), 'commissioner', 'create-season')).toMatchObject({ status: 'todo', action: 'create-season' })
    const league = { id: 'L1', knockout: false }
    expect(step(snap({ ...host, league, scheduleWeeks: null }), 'commissioner', 'create-season')!.detail).toBe('Checking the schedule…')
    expect(step(snap({ ...host, league, scheduleWeeks: 0 }), 'commissioner', 'create-season')).toMatchObject({ status: 'todo', href: '/league/L1/admin' })
    expect(step(snap({ ...host, league, scheduleWeeks: 7 }), 'commissioner', 'create-season')).toMatchObject({ status: 'done', detail: 'Schedule ready: 7 weeks' })
    expect(step(snap({ ...host, league, scheduleWeeks: 1 }), 'commissioner', 'create-season')!.detail).toBe('Schedule ready: 1 week')
    expect(step(snap({ ...host, league: { id: 'K1', knockout: true } }), 'commissioner', 'create-season')).toMatchObject({ status: 'done', href: '/tournament/K1' })
  })

  it('shows Tera Captain declarations only when the rule is on', () => {
    expect(step(snap(host), 'commissioner', 'tera-declarations')).toBeUndefined()
    const tera = { enabled: true, declaredTeamIds: ['t1', 't2', 't3', 't4', 't5', 'not-a-team'], deadline: null }
    expect(step(snap({ ...host, tera }), 'commissioner', 'tera-declarations')!.status).toBe('blocked')
    const open = step(snap({ ...host, tera, league: { id: 'L1', knockout: false }, scheduleWeeks: 7 }), 'commissioner', 'tera-declarations')!
    expect(open).toMatchObject({ status: 'todo', detail: '5 of 8 teams declared. Set a deadline in league settings.' })
    const all = { ...tera, declaredTeamIds: teams.map(t => t.id), deadline: '2027-01-03T20:00:00Z' }
    expect(step(snap({ ...host, tera: all, league: { id: 'L1', knockout: false } }), 'commissioner', 'tera-declarations')).toMatchObject({ status: 'done', detail: '8 of 8 teams declared', deadline: '2027-01-03T20:00:00Z' })
  })

  it('derives the Discord step from the stored post key and settings', () => {
    const d = (discord: LaunchpadSnapshot['discord']) => step(snap({ ...host, discord }), 'commissioner', 'discord-results')!
    expect(d(null).status).toBe('blocked')
    expect(d({ connected: false, enabled: true, posted: false })).toMatchObject({ status: 'todo', href: '/draft/ABC123/discord' })
    expect(d({ connected: true, enabled: false, posted: false }).status).toBe('blocked')
    expect(d({ connected: true, enabled: true, posted: false })).toMatchObject({ status: 'todo', action: 'post-discord' })
    expect(d({ connected: true, enabled: true, posted: true })).toMatchObject({ status: 'done', detail: 'Posted to Discord' })
  })

  it('counts done steps per section', () => {
    const s = snap({ ...host, league: { id: 'L1', knockout: false }, scheduleWeeks: 7, discord: { connected: true, enabled: true, posted: true } })
    expect(launchpadSections(s)[0].done).toBe(3)
  })
})

describe('coach checklist', () => {
  const coach = { viewer: { isHost: false, isCommissioner: false, teamId: 't1' } }

  it('links Build and Week 1 prep to the league prep page', () => {
    const s = snap({ ...coach, league: { id: 'L1', knockout: false }, scheduleWeeks: 7, firstMatch: { week: 1, opponentId: 't4' } })
    expect(step(s, 'coach', 'build-team')!.href).toBe('/league/L1/prep?team=t1&opponent=t4&tab=build')
    expect(step(s, 'coach', 'prep-week1')).toMatchObject({ status: 'todo', detail: 'Week 1 vs Team 4', href: '/league/L1/prep?team=t1&opponent=t4' })
  })

  it('falls back to the draft prep page without a season', () => {
    const s = snap(coach)
    expect(step(s, 'coach', 'build-team')!.href).toBe('/draft/ABC123/prep?team=t1&tab=build')
    expect(step(s, 'coach', 'prep-week1')).toMatchObject({ status: 'blocked', href: '/draft/ABC123/prep?team=t1' })
    expect(step(snap({ ...coach, league: { id: 'K1', knockout: true } }), 'coach', 'build-team')!.href).toBe('/draft/ABC123/prep?team=t1&tab=build')
  })

  it('marks copy and build done from this visit and this device', () => {
    expect(step(snap(coach), 'coach', 'copy-roster')).toMatchObject({ status: 'todo', action: 'copy-roster', detail: 'Your 8 Pokémon, species only. Full sets export from Build.' })
    expect(step(snap({ ...coach, copied: true }), 'coach', 'copy-roster')!.status).toBe('done')
    expect(step(snap({ ...coach, built: true }), 'coach', 'build-team')!.status).toBe('done')
  })

  it('handles Tera Captain declaration states', () => {
    expect(step(snap(coach), 'coach', 'declare-captains')).toBeUndefined()
    const tera = { enabled: true, declaredTeamIds: [] as string[], deadline: null as string | null }
    const league = { id: 'L1', knockout: false }
    expect(step(snap({ ...coach, tera }), 'coach', 'declare-captains')!.status).toBe('blocked')
    expect(step(snap({ ...coach, tera, league }), 'coach', 'declare-captains')).toMatchObject({ status: 'todo', href: '/league/L1/team/t1' })
    expect(step(snap({ ...coach, tera: { ...tera, declaredTeamIds: ['t1'] }, league }), 'coach', 'declare-captains')!.status).toBe('done')
    const closed = step(snap({ ...coach, tera: { ...tera, deadline: '2026-12-26T00:00:00Z' }, league }), 'coach', 'declare-captains')!
    expect(closed).toMatchObject({ status: 'blocked', detail: 'Declarations are closed. Ask the commissioner.' })
  })
})

describe('helpers', () => {
  it('finds the first unplayed-week opponent, skipping cancelled matches', () => {
    const weeks = [
      { weekNumber: 2, matches: [{ homeTeamId: 't3', awayTeamId: 't1', status: 'scheduled' }] },
      { weekNumber: 1, matches: [{ homeTeamId: 't1', awayTeamId: 't2', status: 'cancelled' }, { homeTeamId: 't5', awayTeamId: 't6', status: 'scheduled' }] },
    ]
    expect(firstMatch(weeks, 't1')).toEqual({ week: 2, opponentId: 't3' })
    expect(firstMatch(weeks, 't5')).toEqual({ week: 1, opponentId: 't6' })
    expect(firstMatch(weeks, null)).toBeNull()
  })

  it('sends the recap to the first opponent by name, and promises no week without one', () => {
    const league = { id: 'L1', knockout: false }
    expect(recapSteps('ABC123', league, 't1', { week: 2, opponentId: 't3' })).toEqual({
      kind: 'room', build: '/league/L1/prep?team=t1&opponent=t3&tab=build', prep: '/league/L1/prep?team=t1&opponent=t3', prepLabel: 'Prep Week 2',
    })
    expect(recapSteps('ABC123', null, 't1', null)).toMatchObject({ prep: '/draft/ABC123/prep?team=t1', prepLabel: 'Prep a matchup' })
  })

  it('builds a species-only Showdown paste', () => {
    expect(rosterPaste('Kanto Kings', ['Charizard-Mega-Y', 'Incineroar'])).toBe('=== Kanto Kings ===\n\nCharizard-Mega-Y\n\nIncineroar\n')
  })
})
