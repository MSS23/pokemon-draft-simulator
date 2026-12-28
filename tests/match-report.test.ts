import { describe, expect, it } from 'vitest'
import {
  buildSubmittedReport,
  emptyGame,
  fromParsedGame,
  gameErrors,
  gameTally,
  quickStep,
  setCredit,
  survivors,
  tapMatrix,
  toggleRevival,
  type ReportGame,
  type RosterMon,
} from '@/lib/match-report'
import { parseShowdownLog } from '@/lib/showdown-replay'
import { computeCanonicalScore } from '@/lib/match-score'

const rosters: Record<'home' | 'away', RosterMon[]> = {
  home: [
    { pickId: 'h1', pokemonId: '445', name: 'Garchomp' },
    { pickId: 'h2', pokemonId: '727', name: 'Incineroar' },
    { pickId: 'h3', pokemonId: '1000', name: 'Gholdengo' },
    { pickId: 'h4', pokemonId: '478', name: 'Froslass' },
  ],
  away: [
    { pickId: 'a1', pokemonId: '1013', name: 'Sinistcha' },
    { pickId: 'a2', pokemonId: '324', name: 'Torkoal' },
    { pickId: 'a3', pokemonId: '663', name: 'Talonflame' },
    { pickId: 'a4', pokemonId: '983', name: 'Kingambit' },
  ],
}

const switchGame = (): ReportGame => ({ ...emptyGame(1), brought: { home: ['h1', 'h2', 'h3', 'h4'], away: ['a1', 'a2', 'a3', 'a4'] } })

describe('KO matrix', () => {
  it('records a KO per tap, removes it on a second tap, and lets each victim die once', () => {
    let g = tapMatrix(switchGame(), 'a1', 'away', 'h1').game
    expect(g.events).toEqual([{ victim: 'a1', victimTeam: 'away', killer: 'h1', credit: 'direct' }])
    const again = tapMatrix(g, 'a1', 'away', 'h2')
    expect(again.error).toMatch(/already fainted/)
    expect(again.game).toBe(g)
    g = tapMatrix(g, 'a1', 'away', 'h1').game
    expect(g.events).toEqual([])
  })

  it('reopens a victim with Revival, and drops the extra faint when Revival is undone', () => {
    let g = tapMatrix(switchGame(), 'a1', 'away', 'h1').game
    g = toggleRevival(g, 'a1')
    g = tapMatrix(g, 'a1', 'away', 'h2').game
    expect(gameTally(g).home.map(m => [m.pickId, m.koCount])).toEqual([['h1', 1], ['h2', 1]])
    g = toggleRevival(g, 'a1')
    expect(g.events).toHaveLength(1)
  })

  it('credits the No-credit column to nobody and passive KOs separately', () => {
    let g = tapMatrix(switchGame(), 'h4', 'home', null).game
    g = tapMatrix(g, 'a2', 'away', 'h3').game
    g = setCredit(g, 'a2', 'h3', 'passive')
    const t = gameTally(g)
    expect(t.home).toEqual([
      { pickId: 'h4', koCount: 0, faintedCount: 1, direct: 0, passive: 0 },
      { pickId: 'h3', koCount: 1, faintedCount: 0, direct: 0, passive: 1 },
    ])
    expect(t.away).toEqual([{ pickId: 'a2', koCount: 0, faintedCount: 1, direct: 0, passive: 0 }])
  })

  it('scores survivors and checks the game', () => {
    let g = switchGame()
    for (const v of ['a1', 'a2', 'a3', 'a4']) g = tapMatrix(g, v, 'away', 'h1').game
    g = tapMatrix(g, 'h2', 'home', 'a4').game
    expect(survivors(g, 4)).toEqual({ home: 3, away: 0 })
    expect(gameErrors(g, 4)).toEqual(['Game 1: pick the winner.'])
    expect(gameErrors({ ...g, winner: 'away' }, 4)).toEqual(['Game 1: the winner cannot lose every Pokémon.'])
    expect(gameErrors({ ...g, winner: 'home' }, 4)).toEqual([])
    expect(gameErrors({ ...g, winner: 'home', brought: { ...g.brought, home: ['h1', 'h2', 'h3', 'h4', 'x'] } }, 4)).toEqual(['Game 1: more than 4 Pokémon brought.'])
  })
})

describe('quick K/D mode', () => {
  it('caps deaths at one and kills at the opponent\'s deaths', () => {
    let g = switchGame()
    g = quickStep(g, 'home', 'h1', 'k', 1)
    expect(g.quick).toBeUndefined() // no opposing faint yet: refused
    g = quickStep(g, 'away', 'a1', 'd', 1)
    g = quickStep(g, 'away', 'a1', 'd', 1)
    expect(g.quick?.a1).toEqual({ k: 0, d: 1 })
    g = quickStep(g, 'home', 'h1', 'k', 1)
    expect(g.quick?.h1).toEqual({ k: 1, d: 0 })
    expect(quickStep(g, 'home', 'h2', 'k', 1)).toBe(g)
    // Removing the death the kill relies on is refused.
    expect(quickStep(g, 'away', 'a1', 'd', -1)).toBe(g)
    expect(gameTally(g).home).toEqual([{ pickId: 'h1', koCount: 1, faintedCount: 0, direct: 1, passive: 0 }])
  })
})

describe('Showdown replay to report', () => {
  const log = [
    '|player|p1|Kai|1|', '|player|p2|Luna|2|', '|gametype|doubles', '|teamsize|p1|4', '|teamsize|p2|4',
    '|tier|[Gen 9 Champions] VGC 2026 Reg M-D',
    '|switch|p1a: Sinistcha|Sinistcha, L50|100/100', '|switch|p2a: Chompy|Garchomp, L50, M|100/100',
    '|turn|1',
    '|move|p2a: Chompy|Earthquake|p1a: Sinistcha', '|-damage|p1a: Sinistcha|0 fnt', '|faint|p1a: Sinistcha',
    '|switch|p1a: Iron Hands|Iron Hands, L50|100/100',
    '|move|p1a: Iron Hands|Drain Punch|p2a: Chompy', '|-damage|p2a: Chompy|0 fnt', '|faint|p2a: Chompy',
    '|win|Luna',
  ].join('\n')

  it('maps sides and species onto picks, keeps off-roster Pokemon visible, and feeds the canonical score', () => {
    const parsed = parseShowdownLog(log)
    const g = fromParsedGame(parsed, 'p2', rosters, 1)
    expect(g.winner).toBe('home')
    expect(g.brought).toEqual({ home: ['h1'], away: ['a1', 'species:Iron Hands'] })
    expect(g.events).toEqual([
      expect.objectContaining({ victim: 'a1', victimTeam: 'away', killer: 'h1', credit: 'direct', cause: 'move', turn: 1 }),
      expect.objectContaining({ victim: 'h1', victimTeam: 'home', killer: 'species:Iron Hands' }),
    ])
    const report = buildSubmittedReport([g], rosters)
    expect(report.games[0].kills).toEqual([
      { name: 'Garchomp', direct: 1, passive: 0 },
      { name: 'Iron Hands', direct: 1, passive: 0 },
    ])
    const score = computeCanonicalScore([{ gameNumber: 1, winnerTeamId: 'H' }], report.gameKOs, 'H', 'A', true)
    expect(score).toEqual({ home: 1, away: 1 })
  })
})

describe('revealed sets on a stored report', () => {
  const log = [
    '|player|p1|Kai|x|', '|player|p2|Luna|y|', '|gametype|singles|', '|gen|9',
    '|switch|p1a: IH|Iron Hands, L50|100/100',
    '|switch|p2a: Chompy|Garchomp, L50, M|100/100',
    '|turn|1',
    '|move|p2a: Chompy|Earthquake|p1a: IH',
    '|move|p1a: IH|Fake Out|p2a: Chompy',
    '|win|Luna',
  ].join('\n')

  it('keys them by pick, or species when off the roster, and stores them', () => {
    const report = buildSubmittedReport([fromParsedGame(parseShowdownLog(log), 'p2', rosters, 1)], rosters)
    const stored = JSON.parse(JSON.stringify(report)) as typeof report
    expect(stored.games[0].revealed).toEqual({
      home: { h1: { moves: ['Earthquake'] } },
      away: { 'species:Iron Hands': { moves: ['Fake Out'] } },
    })
  })

  it('a Switch report has no revealed key, so it reads as not recorded', () => {
    expect(buildSubmittedReport([emptyGame(1)], rosters).games[0]).not.toHaveProperty('revealed')
  })
})
