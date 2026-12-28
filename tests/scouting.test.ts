import { describe, expect, it } from 'vitest'
import { aggregateScouting, keyName, ownerAtMatch, pickKeys, type PastTrade, scoutGames, scoutWeeks, type ScoutMatchRow } from '@/lib/scouting'
import { buildSubmittedReport, emptyGame, fromParsedGame, type ReportGame, type RosterMon } from '@/lib/match-report'
import { parseShowdownLog } from '@/lib/showdown-replay'

const OPP = 'team-opp'
const ME = 'team-me'

const match = (over: Omit<Partial<ScoutMatchRow>, 'notes'> & { notes: unknown }): ScoutMatchRow => ({
  id: 'm1', week_number: 1, status: 'completed', home_team_id: OPP, away_team_id: ME, youtube_url: null,
  ...over,
  notes: typeof over.notes === 'string' ? over.notes : JSON.stringify(over.notes),
})

const rosters: Record<'home' | 'away', RosterMon[]> = {
  home: [
    { pickId: 'o1', pokemonId: '445', name: 'Garchomp' },
    { pickId: 'o2', pokemonId: '727', name: 'Incineroar' },
    { pickId: 'o3', pokemonId: '987', name: 'Flutter-Mane' },
    { pickId: 'o4', pokemonId: '892', name: 'Urshifu' },
    { pickId: 'o5', pokemonId: '149', name: 'Dragonite' },
  ],
  away: [
    { pickId: 'm1p', pokemonId: '248', name: 'Tyranitar' },
    { pickId: 'm2p', pokemonId: '681', name: 'Aegislash' },
  ],
}

/** A Switch game with a bring list: o1-o4 brought, o3 (Flutter Mane) neither scored nor fainted. */
function switchGame(): ReportGame {
  return {
    ...emptyGame(1, { videoId: 'abc', url: 'https://youtu.be/abc' }),
    winner: 'home',
    brought: { home: ['o1', 'o2', 'o3', 'o4'], away: ['m1p', 'm2p'] },
    events: [
      { victim: 'm1p', victimTeam: 'away', killer: 'o1', credit: 'direct' },
      { victim: 'm2p', victimTeam: 'away', killer: 'o2', credit: 'passive' },
      { victim: 'o4', victimTeam: 'home', killer: 'm1p', credit: 'direct' },
    ],
  }
}

describe('scouting from completed match reports', () => {
  it('counts a brought Pokemon that never scored or fainted (bring list, not inference)', () => {
    const report = buildSubmittedReport([switchGame()], rosters)
    const games = scoutGames([match({ notes: { submissions: { home: { homeScore: 1, awayScore: 0, report } } } })], OPP)
    expect(games).toHaveLength(1)
    expect(games[0].source).toBe('brought')
    expect(games[0].mons).toEqual(['o1', 'o2', 'o3', 'o4'])
    const agg = aggregateScouting(games)
    const flutter = agg.mons.find(m => m.key === 'o3')!
    expect(flutter).toMatchObject({ games: 1, broughtGames: 1, seenGames: 0, direct: 0, faints: 0 })
    expect(agg.mons.find(m => m.key === 'o1')).toMatchObject({ direct: 1, passive: 0, faints: 0 })
    expect(agg.mons.find(m => m.key === 'o2')).toMatchObject({ direct: 0, passive: 1 })
    expect(agg.mons.find(m => m.key === 'o4')).toMatchObject({ faints: 1 })
    expect(agg.links).toEqual([{ matchId: 'm1', weekNumber: 1, gameNumber: 1, kind: 'vod', url: 'https://youtu.be/abc' }])
    expect(games[0].won).toBe(true)
  })

  describe('videos from both coaches', () => {
    const [A, B] = ['aaaaaaaaaaa', 'bbbbbbbbbbb']
    const sent = (...ids: (string | null)[]) => ({
      winnerTeamId: OPP,
      report: buildSubmittedReport(ids.map((id, i) => ({ ...switchGame(), gameNumber: i + 1, youtube: id ? { videoId: id, url: `https://youtu.be/${id}` } : undefined })), rosters),
    })
    const week = (home: object, away: object, notes: object = {}) => {
      const m = match({ notes: { submissions: { home, away }, ...notes } })
      return scoutWeeks([m], OPP, scoutGames([m], OPP))[0]
    }

    it('finds a video only the away coach attached, and keeps the stats of one report', () => {
      const { games, otherVods } = week(sent(null), sent(A))
      expect(games.map(g => [g.gameNumber, g.vodUrls])).toEqual([[1, [`https://youtu.be/${A}`]]])
      expect(games[0].stats.o1).toEqual({ direct: 1, passive: 0, faints: 0 })
      expect(otherVods).toEqual([])
    })
    it('keeps two recordings of one game, the approved side first, and one of the same video', () => {
      const urls = (away: object, notes?: object) => week(sent(A), away, notes).games[0].vodUrls
      expect(urls(sent(B))).toEqual([`https://youtu.be/${A}`, `https://youtu.be/${B}`])
      expect(urls(sent(B), { approvedSide: 'away' })).toEqual([`https://youtu.be/${B}`, `https://youtu.be/${A}`])
      const late = sent(A)
      late.report.games[0].youtube!.url = `https://youtu.be/${A}?t=90s`
      expect(urls(late)).toEqual([`https://youtu.be/${A}`])
    })
    it('lists a video of a game the kept report does not have, without counting that game', () => {
      const w = week(sent(null), sent(null, B))
      expect(w.games).toHaveLength(1)
      expect(w.otherVods).toEqual([{ gameNumber: 2, url: `https://youtu.be/${B}` }])
    })
    it('counts neither report when the commissioner entered another score, but keeps the videos', () => {
      const w = week(sent(A), sent(B), { approvedSide: null })
      expect(w.games).toEqual([])
      expect(w.otherVods.map(v => v.url)).toEqual([`https://youtu.be/${A}`, `https://youtu.be/${B}`])
    })
  })

  it('falls back to who scored or fainted when an older report has no bring list', () => {
    const report = buildSubmittedReport([switchGame()], rosters)
    // Reports made before bring lists were saved: strip the field.
    const old = { ...report, games: report.games.map(({ brought: _b, ...g }) => g) }
    const games = scoutGames([match({ notes: { submissions: { home: { report: old } } } })], OPP)
    expect(games[0].source).toBe('inferred')
    expect(games[0].mons.sort()).toEqual(['o1', 'o2', 'o4'])
    const agg = aggregateScouting(games)
    expect(agg.inferredGames).toBe(1)
    expect(agg.mons.find(m => m.key === 'o1')).toMatchObject({ games: 1, broughtGames: 0, seenGames: 1 })
    expect(agg.mons.find(m => m.key === 'o3')).toBeUndefined()
  })

  it('reads the side the team played and ignores matches that are not completed', () => {
    const report = buildSubmittedReport([switchGame()], rosters)
    const notes = { submissions: { away: { report } } }
    const mine = scoutGames([match({ notes })], ME)
    expect(mine[0].mons).toEqual(['m1p', 'm2p'])
    expect(mine[0].won).toBe(false)
    expect(scoutGames([match({ notes, status: 'scheduled' })], OPP)).toEqual([])
    expect(scoutGames([match({ notes, home_team_id: 'x', away_team_id: 'y' })], OPP)).toEqual([])
  })

  it('uses the approved side when both coaches sent reports', () => {
    const report = buildSubmittedReport([switchGame()], rosters)
    const other = buildSubmittedReport([{ ...switchGame(), brought: { home: ['o5'], away: ['m1p'] }, events: [] }], rosters)
    const games = scoutGames([match({ notes: { approvedSide: 'away', submissions: { home: { report }, away: { report: other } } } })], OPP)
    expect(games[0].mons).toEqual(['o5'])
  })

  it('uses legacy KO totals for a completed match without a report, labelled as inferred', () => {
    const legacy = new Map([['m1', { [OPP]: { o1: { k: 2, d: 0 }, o5: { k: 0, d: 1 }, o3: { k: 0, d: 0 } }, [ME]: { m1p: { k: 1, d: 2 } } }]])
    const games = scoutGames([match({ notes: 'Cross-conference', youtube_url: 'https://youtu.be/v' })], OPP, legacy)
    expect(games).toEqual([expect.objectContaining({ gameNumber: 0, source: 'inferred', mons: ['o1', 'o5'], vodUrls: ['https://youtu.be/v'] })])
  })

  it('never surfaces prep, Build sets or team sheets stored beside the report (CTS privacy)', () => {
    const report = buildSubmittedReport([switchGame()], rosters)
    const notes = {
      submissions: { home: { report, teamSheet: 'Garchomp @ Choice Scarf\nAbility: Rough Skin' } },
      prep: { sets: { o1: { item: 'Choice Scarf' } } },
      teamSheets: { [OPP]: 'Flutter Mane @ Booster Energy' },
    }
    const out = JSON.stringify(aggregateScouting(scoutGames([match({ notes })], OPP)))
    expect(out).not.toMatch(/Choice Scarf|Booster Energy|Rough Skin|teamSheet/)
  })

  it('keeps leads and Tera from a parsed Showdown replay through the submission', () => {
    const log = [
      '|player|p1|Alice|', '|player|p2|Bob|', '|gametype|doubles|', '|gen|9|', '|tier|[Gen 9] VGC 2025 Reg H|',
      '|poke|p1|Garchomp, L50|', '|poke|p1|Incineroar, L50|', '|poke|p1|Dragonite, L50|',
      '|poke|p2|Tyranitar, L50|', '|poke|p2|Aegislash, L50|',
      '|teampreview|4', '|start|',
      '|switch|p1a: Garchomp|Garchomp, L50|100/100', '|switch|p1b: Incineroar|Incineroar, L50|100/100',
      '|switch|p2a: Tyranitar|Tyranitar, L50|100/100', '|switch|p2b: Aegislash|Aegislash, L50|100/100',
      '|turn|1',
      '|-terastallize|p1a: Garchomp|Steel',
      '|move|p1a: Garchomp|Earthquake|p2a: Tyranitar|[spread] p2a,p2b',
      '|-damage|p2a: Tyranitar|0 fnt', '|faint|p2a: Tyranitar',
      '|turn|2',
      '|switch|p1b: Dragonite|Dragonite, L50|100/100',
      '|-damage|p2b: Aegislash|0 fnt', '|faint|p2b: Aegislash',
      '|win|Alice',
    ].join('\n')
    const parsed = parseShowdownLog(log)
    expect(parsed.leads).toEqual({ p1: ['p1:Garchomp', 'p1:Incineroar'], p2: ['p2:Tyranitar', 'p2:Aegislash'] })
    const game = { ...fromParsedGame(parsed, 'p1', rosters, 1), replayUrl: 'https://replay.pokemonshowdown.com/gen9vgc-1' }
    const report = buildSubmittedReport([game], rosters)
    expect(report.games[0].brought?.home.sort()).toEqual(['o1', 'o2', 'o5'])
    expect(report.games[0].leads).toEqual({ home: ['o1', 'o2'], away: ['m1p', 'm2p'] })
    expect(report.games[0].tera).toEqual([{ team: 'home', mon: 'o1', type: 'Steel' }])

    const agg = aggregateScouting(scoutGames([match({ notes: { submissions: { home: { report } } } })], OPP))
    expect(agg.leadGames).toBe(1)
    expect(agg.mons.find(m => m.key === 'o1')).toMatchObject({ leads: 1, tera: [{ type: 'Steel', week: 1 }] })
    expect(agg.mons.find(m => m.key === 'o5')).toMatchObject({ leads: 0, games: 1 })
    expect(agg.links[0]).toMatchObject({ kind: 'replay', url: 'https://replay.pokemonshowdown.com/gen9vgc-1' })
  })

  it('names keys from picks or the species and lists pick ids to load', () => {
    const games = scoutGames([match({ notes: { submissions: { home: { report: buildSubmittedReport([{ ...switchGame(), brought: { home: ['o1', 'species:Iron Hands'], away: [] } }], rosters) } } } })], OPP)
    expect(pickKeys(games)).not.toContain('species:Iron Hands')
    expect(keyName('species:Iron Hands', new Map())).toBe('Iron Hands')
    expect(keyName('o1', new Map([['o1', { name: 'Garchomp' }]]))).toBe('Garchomp')
  })
})

describe('ownerAtMatch', () => {
  const played = { home_team_id: 'A', away_team_id: 'B', scheduled_date: '2026-11-08T00:00:00Z', completed_at: '2026-12-20T00:00:00Z' }
  const trade = (from: string, to: string, day: string): PastTrade =>
    ({ team_a_id: from, team_b_id: to, team_a_gives: ['p'], team_b_gives: ['other'], completed_at: `2026-${day}T12:00:00+00:00` })
  it('is the current owner when nothing was traded since', () => {
    expect(ownerAtMatch(played, 'p', 'A', [])).toBe('A')
    expect(ownerAtMatch(played, 'p', 'A', [trade('B', 'A', '11-01')])).toBe('A')
  })
  it('undoes later trades, to the opponent and through other teams', () => {
    expect(ownerAtMatch(played, 'p', 'B', [trade('A', 'B', '11-15')])).toBe('A')
    expect(ownerAtMatch(played, 'other', 'A', [trade('A', 'B', '11-15')])).toBe('B')
    expect(ownerAtMatch(played, 'p', 'D', [trade('A', 'C', '11-15'), trade('C', 'D', '11-22')])).toBe('A')
  })
  it('without dates, takes the latest owner that played in the match', () => {
    const undated = { ...played, scheduled_date: null, completed_at: null }
    expect(ownerAtMatch(undated, 'p', 'C', [trade('A', 'C', '11-15')])).toBe('A')
  })
  it('is null when neither side owned it', () => expect(ownerAtMatch(played, 'p', 'C', [])).toBeNull())
})

describe('week by week', () => {
  const game = (over: Record<string, unknown>) => ({ gameNumber: 1, winner: 'home', brought: { home: ['o1', 'o2'], away: ['m1p'] }, events: [], ...over })
  const week = (n: number, games: unknown[], over: Partial<ScoutMatchRow> = {}): ScoutMatchRow => match({
    id: `w${n}`, week_number: n, home_score: 2, away_score: 1, winner_team_id: OPP, ...over,
    notes: { submissions: { home: { report: { games } } } },
  })
  const matches = [
    week(1, [game({})], { away_team_id: 'kanto' }), // made before revealed sets were stored
    week(2, [
      game({
        leads: { home: ['o1'], away: ['m1p'] }, tera: [{ team: 'home', mon: 'o1', type: 'Steel' }],
        revealed: { home: { o1: { moves: ['Earthquake'], item: 'Life Orb', tera: 'Steel' } }, away: { m1p: { moves: ['Rock Slide'], item: 'Secret' } } },
        events: [{ victim: 'm1p', victimTeam: 'away', killer: 'o1', credit: 'direct' }, { victim: 'o2', victimTeam: 'home', killer: 'm1p', credit: 'direct' }],
      }),
    ]),
    // They play away here and lose on the recorded winner although the score reads level.
    week(3, [game({ brought: { home: ['x'], away: ['o1'] }, revealed: { home: {}, away: { o1: { moves: ['Protect', 'Earthquake'], item: 'Choice Scarf', ability: 'Rough Skin' } } } })],
      { home_team_id: 'johto', away_team_id: OPP, home_score: 1, away_score: 1, winner_team_id: 'johto' }),
    match({ id: 'w4', week_number: 4, winner_team_id: null, notes: '' }), // completed with no report
    week(5, [game({})], { status: 'scheduled' }),
  ]
  const games = scoutGames(matches, OPP)

  it('lists every completed match, latest first, with opponent, score and result from their side', () => {
    expect(scoutWeeks(matches, OPP, games).map(w => [w.weekNumber, w.opponentTeamId, w.score, w.result, w.games.length])).toEqual([
      [4, ME, null, null, 0],
      [3, 'johto', [1, 1], 'lost', 1],
      [2, ME, [2, 1], 'won', 1],
      [1, 'kanto', [2, 1], 'won', 1],
    ])
  })

  it('keeps brings, leads, Tera, KOs, deaths and reveals per week', () => {
    const [g] = scoutWeeks(matches, OPP, games).find(w => w.weekNumber === 2)!.games
    expect(g).toMatchObject({ mons: ['o1', 'o2'], leads: ['o1'], tera: [{ mon: 'o1', type: 'Steel' }] })
    expect(g.stats).toEqual({ o1: { direct: 1, passive: 0, faints: 0 }, o2: { direct: 0, passive: 0, faints: 1 } })
    expect(g.revealed).toEqual({ o1: { moves: ['Earthquake'], item: 'Life Orb', tera: 'Steel' } }) // never the other side's
  })

  it('merges what was shown over the weeks, latest week first', () => {
    const chomp = aggregateScouting(games).mons.find(m => m.key === 'o1')!
    expect(chomp.weeks).toEqual([1, 2, 3])
    expect(chomp.revealed).toEqual({
      items: [{ value: 'Choice Scarf', weeks: [3] }, { value: 'Life Orb', weeks: [2] }],
      abilities: [{ value: 'Rough Skin', weeks: [3] }],
      moves: [{ value: 'Earthquake', weeks: [3, 2] }, { value: 'Protect', weeks: [3] }],
      tera: [{ value: 'Steel', weeks: [2] }],
    })
  })

  it('an older report loads as "not recorded", and malformed reveals are dropped', () => {
    expect(games.find(g => g.weekNumber === 1)!.revealed).toBeNull()
    const [bad] = scoutGames([week(6, [game({ revealed: { home: { o1: { moves: 'x', item: 7 }, o2: null } } })])], OPP)
    expect(bad.revealed).toEqual({ o1: { moves: [] } })
  })

  it('reads every revealed name as one line, whatever was stored', () => {
    const evil = 'Leftovers\r\nAbility: Fake\n- Fake Move'
    const [g] = scoutGames([week(6, [game({
      tera: [{ team: 'home', mon: 'o1', type: 'Steel\n- Fake Move' }, { team: 'home', mon: 'o1', type: '\n' }],
      revealed: { home: { o1: { item: evil, ability: '- Rough\u2028Skin', tera: 'Steel\u0000', moves: ['\n- Protect', '\n', 7] } } },
    })])], OPP)
    expect(g.revealed).toEqual({ o1: { item: 'Leftovers Ability: Fake - Fake Move', ability: 'Rough Skin', tera: 'Steel', moves: ['Protect'] } })
    expect(g.tera).toEqual([{ mon: 'o1', type: 'Steel - Fake Move' }])
  })
})
