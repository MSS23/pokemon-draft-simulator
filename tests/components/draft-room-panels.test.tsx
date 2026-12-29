import { describe, it, expect, vi, afterEach } from 'vitest'
import { act, render, renderHook, screen } from '@testing-library/react'
import type { Pokemon } from '@/types'
import {
  buildBoard,
  buildFeed,
  clockUrgency,
  filterPool,
  DEFAULT_POOL_FILTERS,
  formatQuietResume,
  formBadge,
  isAltForm,
  nextUpTeams,
  picksUntilTeam,
  spotlightMatch,
  teamOnClock,
  teamSummary,
  teamTypeChart,
  type RoomTeam,
} from '@/components/draft/room/room-logic'
import { useJustPicked, JUST_PICKED_MS } from '@/components/draft/room/useJustPicked'
import { TeamsStrip } from '@/components/draft/room/TeamsStrip'
import { OnTheClockHero } from '@/components/draft/OnTheClockHero'
import { parseDraftClockSettings, turnTimeLimit } from '@/lib/draft-clock'

const team = (id: string, draftOrder: number, picks: string[] = [], pickTurns: number[] = [], pickCosts: number[] = []): RoomTeam => ({
  id, name: id.toUpperCase(), draftOrder, picks, pickTurns, pickCosts, budgetRemaining: 100,
})

const mon = (over: Partial<Pokemon> & { id: string; name: string }): Pokemon => ({
  types: [], stats: { hp: 1, attack: 1, defense: 1, specialAttack: 1, specialDefense: 1, speed: 1, total: 6 },
  abilities: [], sprite: '', cost: 10, isLegal: true, ...over,
})
const type = (name: string) => ({ name, color: '#000' })

// 3 teams, 2 picks each: snake turns 1 A, 2 B, 3 C, 4 C, 5 B, 6 A; make-up turns from 7.
describe('teams panel numbers', () => {
  it('sums slots, spent and budget per team', () => {
    const t = { ...team('a', 1, ['1', '4'], [1, 6], [10, 12]), budgetRemaining: 78 }
    expect(teamSummary(t, 10)).toEqual({ slotsFilled: 2, rosterSize: 10, spent: 22, budgetLeft: 78 })
  })

  it('renders the numbers, on-the-clock / next-up marks and the viewer countdown', () => {
    const teams = [{ ...team('a', 1, ['1', '4'], [1, 6], [10, 12]), budgetRemaining: 78 }, team('b', 2), team('c', 3)]
    render(
      <TeamsStrip variant="panel" teams={teams} maxPicks={10} currentTeamId="b" nextUpIds={['c', 'a']}
        viewerTeamId="a" picksUntilViewer={4} pokemonById={new Map()} />
    )
    const a = screen.getByTestId('team-chip-a')
    expect(a.querySelector('[data-testid="team-slots"]')?.textContent).toBe('2/10')
    expect(a.querySelector('[data-testid="team-budget"]')?.textContent).toBe('78 left')
    expect(a.querySelector('[data-testid="team-spent"]')?.textContent).toBe('22 spent')
    expect(a.querySelector('[data-testid="viewer-avg-slot"]')?.textContent).toBe('avg 9/slot')
    expect(screen.getByTestId('team-chip-b').querySelector('[data-testid="viewer-avg-slot"]')).toBeNull()
    expect(screen.getByTestId('team-chip-b').getAttribute('aria-current')).toBe('true')
    expect(screen.getByTestId('team-chip-c').textContent).toContain('Next')
    expect(screen.getByTestId('viewer-turn').textContent).toBe('Your turn in 4 picks')
  })
})

describe('next up', () => {
  it('counts picks until the viewer, skipping full rosters', () => {
    const teams = [team('a', 1, ['1'], [1]), team('b', 2), team('c', 3)]
    const ctx = { teams, currentTurn: 2, currentTeamId: 'b', maxPicks: 2 }
    expect(nextUpTeams(ctx, 2).map(t => t.team.id)).toEqual(['c', 'c'])
    expect(picksUntilTeam(ctx, 'b')).toBe(0)
    expect(picksUntilTeam(ctx, 'c')).toBe(1)
    expect(picksUntilTeam(ctx, 'a')).toBe(4)
    expect(picksUntilTeam(ctx, null)).toBeNull()
  })

  it('follows the make-up queue after the regular rounds', () => {
    // C skipped turn 4; A is on the clock at turn 6; C owes one pick.
    const teams = [team('a', 1, ['1'], [1]), team('b', 2, ['2', '5'], [2, 5]), team('c', 3, ['3'], [3])]
    const base = { teams, currentTurn: 6, currentTeamId: 'a', maxPicks: 2 }
    expect(nextUpTeams({ ...base, makeupQueue: ['c'] }, 2)).toEqual([{ team: teams[2], pick: 7 }])
    expect(picksUntilTeam({ ...base, makeupQueue: ['c'] }, 'c')).toBe(1)
    // A used-up queue: nobody is next.
    expect(nextUpTeams({ ...base, makeupQueue: [] }, 2)).toEqual([])
    expect(picksUntilTeam({ ...base, makeupQueue: [] }, 'c')).toBeNull()
  })
})

describe('board and feed', () => {
  const teams = [team('a', 1, ['1'], [1], [5]), team('b', 2, ['2', '5'], [2, 5], [6, 7]), team('c', 3, ['3'], [3], [8])]

  it('places picks by turn, marks skipped/current/viewer cells and appends make-up rows', () => {
    const rows = buildBoard({ teams, maxPicks: 2, currentTurn: 6, makeupQueue: ['c'], viewerTeamId: 'c', live: true })
    expect(rows.map(r => r.label)).toEqual(['R1', 'R2', 'M1'])
    expect(rows[0].direction).toBe('forward')
    expect(rows[1].direction).toBe('reverse')
    expect(rows[1].cells.map(c => [c?.turn, c?.state])).toEqual([[6, 'current'], [5, 'picked'], [4, 'skipped']])
    expect(rows[1].cells[1]?.pokemonId).toBe('5')
    expect(rows[1].cells[1]?.cost).toBe(7)
    expect(rows[2].makeup).toBe(true)
    expect(rows[2].cells[0]).toBeNull()
    expect(rows[2].cells[2]).toMatchObject({ turn: 7, state: 'upcoming', isViewerUpcoming: true })
  })

  it('lists picks newest first with round.pick labels and make-up skip tags', () => {
    const feed = buildFeed({ teams, maxPicks: 2, currentTurn: 6, makeupQueue: ['c'], timeoutAction: 'wishlist_then_skip', live: true })
    expect(feed.map(e => [e.turn, e.kind, e.slotLabel])).toEqual([
      [5, 'pick', '2.02'], [4, 'skip', '2.01'], [3, 'pick', '1.03'], [2, 'pick', '1.02'], [1, 'pick', '1.01'],
    ])
    expect(feed[1]).toMatchObject({ teamId: 'c', makeupLater: true })
    const plain = buildFeed({ teams, maxPicks: 2, currentTurn: 6, timeoutAction: 'autopick', live: true })
    expect(plain.find(e => e.kind === 'skip')?.makeupLater).toBe(false)
  })
})

describe('board regressions', () => {
  it('auction: places purchases under the winning team by roster index', () => {
    // B won purchases 1 and 2 in a row, then A won purchase 3.
    const teams = [team('a', 1, ['30'], [3]), team('b', 2, ['10', '20'], [1, 2]), team('c', 3)]
    const rows = buildBoard({ teams, maxPicks: 2, currentTurn: 4, viewerTeamId: 'a', live: true, snake: false })
    expect(rows.map(r => r.cells.map(c => c?.pokemonId ?? null))).toEqual([['30', '10', null], [null, '20', null]])
    expect(rows.every(r => r.direction === null)).toBe(true)
    expect(rows.flatMap(r => r.cells).some(c => c?.state === 'skipped' || c?.state === 'current')).toBe(false)
  })

  it('snake without a make-up queue: rows run past teams x picks so overflow picks show', () => {
    // 2 teams, 1 pick each, but the server kept snaking: turn 3 (A) was picked, B is on turn 4.
    const teams = [team('a', 1, ['1', '3'], [1, 3]), team('b', 2, ['2'], [2])]
    const rows = buildBoard({ teams, maxPicks: 1, currentTurn: 4, live: true })
    expect(rows.map(r => r.label)).toEqual(['R1', 'R2'])
    expect(rows[1].cells.map(c => [c?.turn, c?.state, c?.pokemonId])).toEqual([[4, 'current', undefined], [3, 'picked', '3']])
    const feed = buildFeed({ teams, maxPicks: 1, currentTurn: 4, live: true })
    expect(feed[0]).toMatchObject({ turn: 3, slotLabel: '2.01' })
  })
})

describe('broadcast team on the clock', () => {
  const rows = [
    { id: 'a', draft_order: 1, timeout_penalty_pending: false },
    { id: 'b', draft_order: 2, timeout_penalty_pending: false },
    { id: 'c', draft_order: 3, timeout_penalty_pending: true },
  ]
  const settings = { timeLimit: 14400, skipPenaltySeconds: 7200, pokemonPerTeam: 2, timeoutAction: 'wishlist_then_skip' }

  it('uses the make-up queue (and that team penalty flag) after the regular rounds', () => {
    const onClock = teamOnClock(rows, 7, settings, ['c'])
    expect(onClock?.id).toBe('c')
    expect(turnTimeLimit(parseDraftClockSettings(settings), onClock!.timeout_penalty_pending)).toBe(7200)
    // Plain snake would have put A (no penalty) on turn 7.
    expect(teamOnClock(rows, 7, { ...settings, timeoutAction: 'autopick' }, null)?.id).toBe('a')
    expect(teamOnClock(rows, 7, settings, [])).toBeNull()
  })
})

describe('just-picked highlight', () => {
  afterEach(() => { vi.useRealTimers() })

  it('highlights only picks that arrive after mount, for ~8 s', () => {
    vi.useFakeTimers()
    const { result, rerender } = renderHook(({ turns }) => useJustPicked(turns), { initialProps: { turns: [1, 2] } })
    expect(result.current.size).toBe(0)
    rerender({ turns: [1, 2, 3] })
    expect(result.current.has(3)).toBe(true)
    expect(result.current.has(1)).toBe(false)
    act(() => { vi.advanceTimersByTime(JUST_PICKED_MS - 1) })
    expect(result.current.has(3)).toBe(true)
    act(() => { vi.advanceTimersByTime(2) })
    expect(result.current.has(3)).toBe(false)
  })

  it('treats the first loaded snapshot as the baseline (loading -> existing picks -> new pick)', () => {
    const { result, rerender } = renderHook(({ turns }: { turns: number[] | null }) => useJustPicked(turns), { initialProps: { turns: null as number[] | null } })
    rerender({ turns: [1, 2, 3] })
    expect(result.current.size).toBe(0)
    rerender({ turns: [1, 2, 3, 4] })
    expect([...result.current]).toEqual([4])
  })
})

describe('spotlight', () => {
  const zard = mon({ id: '10034', name: 'Charizard-Mega-X', types: [type('fire'), type('dragon')], abilities: ['tough-claws'], cost: 20 })

  it('matches name, type, ability and cost expressions', () => {
    for (const q of ['char', 'fire', 'drag', 'tough claws', '20', '15-25', 'cost:20', '>=20', 'fire <=20', '']) {
      expect(spotlightMatch(zard, q), q).toBe(true)
    }
    for (const q of ['water', '<=19', '>20', 'fire >25', '21']) {
      expect(spotlightMatch(zard, q), q).toBe(false)
    }
  })

  it('flags Megas and forms and filters the pool', () => {
    const base = mon({ id: '6', name: 'Charizard', types: [type('fire')], cost: 12 })
    expect(isAltForm(zard)).toBe(true)
    expect(formBadge(zard)).toBe('Mega')
    expect(formBadge(mon({ id: '10100', name: 'Rotom-Wash' }))).toBe('Form')
    expect(formBadge(base)).toBeNull()
    const pool = [base, zard]
    expect(filterPool(pool, { ...DEFAULT_POOL_FILTERS, forms: 'hide' }, {})).toEqual([base])
    expect(filterPool(pool, { ...DEFAULT_POOL_FILTERS, forms: 'only' }, {})).toEqual([zard])
    expect(filterPool(pool, { ...DEFAULT_POOL_FILTERS, affordableOnly: true }, { maxAffordableCost: 15 })).toEqual([base])
    expect(filterPool(pool, { ...DEFAULT_POOL_FILTERS, affordableOnly: true }, { maxAffordableCost: 15, unsafeIds: new Set(['6']) })).toEqual([])
    expect(filterPool(pool, { ...DEFAULT_POOL_FILTERS, hideDrafted: true }, { draftedIds: new Set(['6']) })).toEqual([zard])
  })
})

describe('type chart', () => {
  it('counts weak / resist / immune members per attacking type', () => {
    const roster = [
      mon({ id: '6', name: 'Charizard', types: [type('fire'), type('flying')] }),
      mon({ id: '130', name: 'Gyarados', types: [type('water'), type('flying')] }),
    ]
    const chart = Object.fromEntries(teamTypeChart(roster).map(r => [r.type, r]))
    expect(chart.ground).toMatchObject({ weak: 0, resist: 0, immune: 2 })
    expect(chart.electric).toMatchObject({ weak: 2, resist: 0, immune: 0 })
    expect(chart.rock).toMatchObject({ weak: 2 })
    expect(chart.fire).toMatchObject({ resist: 2, weak: 0 })
    // Grass: fire/flying 0.25x (resist), water/flying 2 x 0.5 = 1x (neutral).
    expect(chart.grass).toMatchObject({ weak: 0, resist: 1, immune: 0 })
  })
})

describe('on-the-clock states', () => {
  const teams = [team('a', 1), team('b', 2), team('c', 3)]
  const props = { teams, currentTeamId: 'a', userTeamId: 'b', currentTurn: 1, maxRounds: 2, timeRemaining: 5000, timeLimit: 14400, draftStatus: 'drafting' as const }

  it('shows night pause with the resume time in the draft zone', () => {
    render(<OnTheClockHero {...props} isQuietPaused quietResumesAt="2026-12-01T08:00:00Z" quietTimeZone="Europe/London" />)
    expect(screen.getByTestId('quiet-badge').textContent).toContain('Paused overnight, resumes 08:00 London')
    expect(screen.getByTestId('next-up').textContent).toBe('Next up: B, then C')
  })

  it('shows the penalty timer and h:mm:ss clock', () => {
    render(<OnTheClockHero {...props} isPenaltyTurn turnLimitSec={7200} />)
    expect(screen.getByTestId('penalty-badge').textContent).toContain('2 h penalty timer')
    expect(screen.getByText('1:23:20')).toBeTruthy()
  })

  it('labels make-up turns and resolves the team from the queue', () => {
    render(<OnTheClockHero {...props} currentTurn={7} currentTeamId="c" makeupQueue={['c']} />)
    expect(screen.getByTestId('makeup-badge').textContent).toContain('Make-up round M1')
    expect(screen.getByRole('status').textContent).toBe('C is on the clock, make-up pick')
  })
})

describe('clock copy', () => {
  it('formats the resume time and urgency steps', () => {
    expect(formatQuietResume('2026-07-01T07:00:00Z', 'Europe/London')).toBe('08:00 London')
    expect(clockUrgency(700, 14400)).toBe('calm')
    expect(clockUrgency(600, 14400)).toBe('urgent')
    expect(clockUrgency(60, 14400)).toBe('critical')
    expect(clockUrgency(25, 60)).toBe('warn')
    expect(clockUrgency(4, 60)).toBe('critical')
  })
})
