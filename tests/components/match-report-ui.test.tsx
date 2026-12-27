import { describe, it, expect } from 'vitest'
import { useState } from 'react'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { KOMatrix } from '@/components/league/report/KOMatrix'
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
