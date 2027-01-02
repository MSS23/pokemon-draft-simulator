import { beforeEach, describe, it, expect, vi } from 'vitest'
import { useState } from 'react'
import { act, render, screen, fireEvent, within } from '@testing-library/react'
import { KOMatrix } from '@/components/league/report/KOMatrix'
import { MatchReportWorkspace } from '@/components/league/report/MatchReportWorkspace'
import { ShowdownReview } from '@/components/league/report/ShowdownReview'
import { emptyGame, type ReportGame, type RosterMon, type TeamSide } from '@/lib/match-report'

const rosters: Record<TeamSide, RosterMon[]> = {
  home: [
    { pickId: 'h1', pokemonId: '727', name: 'Incineroar' },
    { pickId: 'h2', pokemonId: '149', name: 'Dragonite' },
  ],
  away: [
    { pickId: 'a1', pokemonId: '445', name: 'Garchomp' },
    { pickId: 'a2', pokemonId: '778', name: 'Mimikyu' },
  ],
}
const names = { home: 'Home Team', away: 'Away Team' }

const chip = (n: string) => screen.getByRole('button', { name: new RegExp(`${n}$`) })

function Harness({ onGame, bringSize = 2 }: { onGame?: (g: ReportGame) => void; bringSize?: number }) {
  const [game, setGame] = useState<ReportGame>(emptyGame(1))
  return <KOMatrix game={game} names={names} rosters={rosters} bringSize={bringSize} onChange={g => { setGame(g); onGame?.(g) }} />
}

describe('KOMatrix', () => {
  it('brings Pokemon, cycles a cell Direct -> Passive -> clear and updates the score', () => {
    let last: ReportGame | null = null
    render(<Harness onGame={g => { last = g }} />)
    for (const n of ['Incineroar', 'Dragonite', 'Garchomp', 'Mimikyu']) fireEvent.click(chip(n))
    expect(screen.getByText(/Home Team 2–2 Away Team/)).toBeTruthy()

    const cell = () => screen.getByRole('button', { name: /^Garchomp KO'd by Incineroar/ })
    fireEvent.click(cell())
    expect(cell().textContent).toBe('D')
    expect(screen.getByText(/Home Team 2–1 Away Team/)).toBeTruthy()
    fireEvent.click(cell())
    expect(cell().textContent).toBe('P')
    expect(last!.events[0].credit).toBe('passive')
    fireEvent.click(cell())
    expect(cell().textContent).toBe('')
    expect(last!.events).toHaveLength(0)
  })

  it('refuses a second KO on the same victim until Revival is marked', () => {
    render(<Harness />)
    for (const n of ['Incineroar', 'Dragonite', 'Garchomp', 'Mimikyu']) fireEvent.click(chip(n))
    fireEvent.click(screen.getByRole('button', { name: /^Garchomp KO'd by Incineroar/ }))
    fireEvent.click(screen.getByRole('button', { name: /^Garchomp KO'd by Dragonite/ }))
    expect(screen.getByRole('alert').textContent).toMatch(/already fainted/)
  })

  it('labels each side "Fainted on <Team>", names sprite-only KO-by columns and keeps No credit', () => {
    render(<Harness />)
    for (const n of ['Incineroar', 'Dragonite', 'Garchomp', 'Mimikyu']) fireEvent.click(chip(n))
    const away = screen.getByRole('table', { name: 'Fainted on Away Team' })
    const headers = within(away).getAllByRole('columnheader')
    expect(headers.map(h => h.getAttribute('aria-label') ?? h.textContent)).toEqual(['Fainted ↓ / KO by →', 'Incineroar', 'Dragonite', 'No credit'])
    expect(headers[1].getAttribute('title')).toBe('Incineroar')
    expect(screen.getByRole('table', { name: 'Fainted on Home Team' })).toBeTruthy()
  })

  it('says quick K/D kills are recorded as direct KOs', () => {
    render(<Harness />)
    for (const n of ['Incineroar', 'Dragonite', 'Garchomp', 'Mimikyu']) fireEvent.click(chip(n))
    fireEvent.click(screen.getByRole('tab', { name: 'Quick K/D' }))
    expect(screen.getByText(/recorded as direct KOs/)).toBeTruthy()
  })

  it('caps the bring at bringSize', () => {
    render(<Harness bringSize={1} />)
    fireEvent.click(chip('Incineroar'))
    fireEvent.click(chip('Dragonite'))
    expect(screen.getByRole('alert').textContent).toMatch(/Each side brings 1/)
    expect(chip('Dragonite').getAttribute('aria-pressed')).toBe('false')
  })
})

describe('ShowdownReview', () => {
  const game: ReportGame = {
    ...emptyGame(1),
    source: 'showdown',
    winner: 'home',
    brought: { home: ['h1', 'h2'], away: ['a1', 'a2'] },
    events: [
      { victim: 'a1', victimTeam: 'away', killer: 'h1', credit: 'direct', turn: 2 },
      { victim: 'a2', victimTeam: 'away', killer: 'h2', credit: 'passive', cause: 'hazard', detail: 'Stealth Rock', turn: 4 },
    ],
    warnings: ['Gholdengo is not on Away\'s drafted roster.'],
  }

  it('pins warnings first and shows score, timeline chips and K/D', () => {
    let cycled = -1
    render(<ShowdownReview game={game} names={names} rosters={rosters} bringSize={2} onCycle={i => { cycled = i }} />)
    expect(screen.getByRole('alert').textContent).toMatch(/Gholdengo/)
    expect(screen.getByText(/Home Team 2–0 Away Team/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Credit for Mimikyu: Passive/ }))
    expect(cycled).toBe(1)
    const home = screen.getByRole('table', { name: 'Home Team' })
    expect(within(home).getByText('(1p)')).toBeTruthy()
  })
})

describe('MatchReportWorkspace, a report that was not sent', () => {
  const key = 'unsent:ash:report:m1'
  const show = (over: object = {}) => render(
    <MatchReportWorkspace names={names} rosters={rosters} bringSize={2} platform="switch" onSubmit={vi.fn()} unsent={{ userId: 'ash', matchId: 'm1', base: null }} {...over} />)
  const fill = () => {
    const first = show()
    expect(localStorage.getItem(key)).toBeNull() // opening the page saves nothing
    fireEvent.click(screen.getByRole('button', { name: /Enter it by hand/ }))
    fireEvent.click(chip('Incineroar'))
    first.unmount()
  }
  beforeEach(() => localStorage.clear())

  it('comes back after a reload and can be started over', () => {
    fill()
    const again = show()
    expect(screen.getByText('This is the report you did not send.')).toBeInTheDocument()
    expect(chip('Incineroar')).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Start over' }))
    expect(screen.queryByText('This is the report you did not send.')).toBeNull()
    expect(localStorage.getItem(key)).toBeNull()
    again.unmount()
    show()
    expect(screen.queryByText('This is the report you did not send.')).toBeNull()
  })

  it('shows a restored game that has only a winner', () => {
    const first = show()
    fireEvent.click(screen.getByRole('button', { name: /Enter it by hand/ }))
    const home = () => within(screen.getByRole('radiogroup', { name: 'Winner' })).getByRole('radio', { name: /Home Team/ })
    fireEvent.click(home())
    first.unmount()
    show()
    expect(home()).toHaveAttribute('aria-checked', 'true')
  })

  it.each([
    ['another account', { unsent: { userId: 'brock', matchId: 'm1', base: null } }],
    ['another match', { unsent: { userId: 'ash', matchId: 'm2', base: null } }],
    ['a roster that lost one of its Pokémon', { rosters: { ...rosters, home: [rosters.home[1]] } }],
  ])('is not shown for %s', (_, over) => {
    fill()
    show(over)
    expect(screen.queryByText('This is the report you did not send.')).toBeNull()
  })

  const OLD = /older report here/
  const byHand = () => fireEvent.click(screen.getByRole('button', { name: /Enter it by hand/ }))

  it('is not shown, and the coach is told, once a newer result was sent for this side', () => {
    fill()
    const view = show({ unsent: { userId: 'ash', matchId: 'm1', base: '2027-01-01T10:00:00Z' } })
    expect(screen.getByText(OLD)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Enter it by hand/ })).toBeInTheDocument() // an empty report
    byHand()
    fireEvent.click(chip('Dragonite'))
    expect(screen.queryByText(OLD)).toBeNull() // new input: nothing on the page deletes it as "old"
    view.unmount()
    show({ unsent: { userId: 'ash', matchId: 'm1', base: '2027-01-01T10:00:00Z' } })
    expect(chip('Dragonite')).toHaveAttribute('aria-pressed', 'true')
    expect(chip('Incineroar')).toHaveAttribute('aria-pressed', 'false')
  })

  it('a Pokémon traded to the other team is never credited to its old one', () => {
    fill() // Incineroar, entered for the home team
    show({ rosters: { home: [rosters.home[1]], away: [...rosters.away, rosters.home[0]] } })
    expect(screen.getByText(/no longer fits this match/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Delete the old report' }))
    expect(localStorage.getItem(key)).toBeNull()
  })

  it('once it has arrived only what was sent is cleared, and it is not saved again', () => {
    let arrived = () => {}
    const onSubmit = vi.fn((_: unknown, onSent: () => void) => { arrived = onSent })
    const props = { onSubmit, unsent: { userId: 'ash', matchId: 'm1', base: null } }
    const view = show(props)
    const report = (base: string | null) => <MatchReportWorkspace names={names} rosters={rosters} bringSize={2} platform="switch" {...props} unsent={{ ...props.unsent, base }} />
    byHand()
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'Winner' })).getByRole('radio', { name: /Home Team/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Submit result' }))
    const other = '{"games":"typed in another tab"}'
    const mine = localStorage.getItem(key)!
    localStorage.setItem(key, other)
    act(() => arrived())
    expect(localStorage.getItem(key)).toBe(other)
    localStorage.setItem(key, mine)
    act(() => arrived())
    view.rerender(report('2027-01-01T10:00:00Z')) // the page reads the match again
    expect(localStorage.getItem(key)).toBeNull()
  })

  it.each([
    ['winner', { winner: 'nobody' }], ['credit', { events: [{ victim: 'a1', victimTeam: 'away', killer: 'h1', credit: 'x' }] }],
    ['side', { events: [{ victim: 'a1', victimTeam: 'north', credit: 'none' }] }], ['killer', { events: [{ victim: 'a1', victimTeam: 'away', killer: 'a2', credit: 'direct' }] }],
    ['video', { youtube: { videoId: 'x', url: 'https://youtu.be/x' } }], ['video object', { youtube: {} }], ['counts', { quick: { h1: { k: 'many', d: 0 } } }],
  ])('a save with an impossible %s opens an empty report', (_, part) => {
    localStorage.setItem(key, JSON.stringify({ base: null, games: [{ report: { ...emptyGame(1), ...part } }] }))
    show()
    expect(screen.getByText(/no longer fits this match/)).toBeInTheDocument()
  })

  it('restores a video as the parser builds it, not as it was stored', () => {
    const youtube = { videoId: 'dQw4w9WgXcQ', url: 'https://youtu.be/dQw4w9WgXcQ?t=90', startSeconds: 'x' }
    localStorage.setItem(key, JSON.stringify({ base: null, games: [{ report: { ...emptyGame(1), youtube } }] }))
    show()
    expect(JSON.parse(localStorage.getItem(key)!).games[0].report.youtube).toEqual({ videoId: 'dQw4w9WgXcQ', startSeconds: 90, url: expect.stringContaining('dQw4w9WgXcQ') })
  })

  it('ignores a damaged save', () => {
    for (const raw of ['{', '{"games":[{}]}', '{"games":[{"report":{"brought":{"home":[],"away":[]},"events":[{}],"warnings":[]}}]}']) {
      localStorage.setItem(key, raw)
      show().unmount()
    }
  })
})

describe('MatchReportWorkspace series', () => {
  const show = (playoffBestOf?: number) =>
    render(<MatchReportWorkspace names={names} rosters={rosters} bringSize={2} platform="switch" onSubmit={vi.fn()} playoffBestOf={playoffBestOf} />)
  const addGame = (n: number, winner: string) => {
    if (n > 1) fireEvent.click(screen.getByRole('button', { name: 'Add game' }))
    const byHand = screen.queryByRole('button', { name: /Enter it by hand/ })
    if (byHand) fireEvent.click(byHand)
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'Winner' })).getByRole('radio', { name: new RegExp(winner) }))
  }
  const submit = () => screen.getByRole('button', { name: 'Submit result' })

  it('holds a playoff report back until the series is finished', () => {
    show(3)
    addGame(1, 'Home Team')
    expect(submit()).toBeDisabled()
    expect(screen.getByText('Playoff best of 3: send it once one team has won 2.')).toBeInTheDocument()
    addGame(2, 'Away Team')
    addGame(3, 'Home Team')
    expect(submit()).toBeEnabled()
    expect(screen.queryByText(/Playoff best of/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Add game' })).toBeNull()
  })
  it('takes one game of a regular-season match as before', () => {
    show()
    addGame(1, 'Home Team')
    expect(submit()).toBeEnabled()
    expect(screen.queryByText(/Playoff best of/)).toBeNull()
  })
})
