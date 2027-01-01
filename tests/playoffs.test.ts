/** Season playoffs: seeding, the lock, results folded in from league matches, and what is saved. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const db: { leagues: Row[]; matches: Row[]; beforeWrite?: (table: string) => void } = { leagues: [], matches: [] }
vi.mock('@/lib/discord-notify', () => ({ notifyDiscord: vi.fn() }))
vi.mock('@/lib/supabase', () => ({
  supabase: {
    /** confirm_match_side and approve_match_result, as far as these tests need them. */
    rpc: async (fn: string, args: { p_match_id: string; p_side: 'home' | 'away'; p_submission?: Row }) => {
      const m = db.matches.find(r => r.id === args.p_match_id)!
      const notes = JSON.parse((m.notes as string) ?? '{}')
      if (args.p_submission) notes.submissions = { ...notes.submissions, [args.p_side]: args.p_submission }
      const { home, away } = notes.submissions
      const same = ['homeScore', 'awayScore', 'winnerTeamId'].every(k => home?.[k] === away?.[k])
      const status = fn === 'approve_match_result' || same ? 'confirmed' : home && away ? 'disputed' : 'pending'
      if (fn === 'approve_match_result') notes.approvedSide = args.p_side
      Object.assign(m, { notes: JSON.stringify({ ...notes, confirmationStatus: status }) })
      if (status === 'confirmed') Object.assign(m, { status: 'completed', winner_team_id: notes.submissions[args.p_side].winnerTeamId })
      return { data: { status }, error: null }
    },
    from: (table: 'leagues' | 'matches') => {
      const tests: ((r: Row) => boolean)[] = []
      let patch: Row | null = null
      let single = false
      const q: Record<string, unknown> = {
        select: () => q,
        eq: (c: string, v: unknown) => { tests.push(r => r[c] === v); return q },
        neq: (c: string, v: unknown) => { tests.push(r => r[c] !== v); return q },
        like: (c: string, v: string) => { tests.push(r => String(r[c]).includes(v.replaceAll('%', ''))); return q },
        single: () => { single = true; return q },
        update: (p: Row) => { patch = p; return q },
        insert: async (rows: Row[]) => { db.matches.push(...rows.map((r, i) => ({ id: `m${db.matches.length + i}`, winner_team_id: null, ...r }))); return { error: null } },
        then: (done: (v: unknown) => unknown) => {
          if (patch) db.beforeWrite?.(table)
          const found = db[table].filter(r => tests.every(t => t(r)))
          if (patch) found.forEach(r => Object.assign(r, patch))
          return Promise.resolve({ data: structuredClone(single ? found[0] : found), error: null }).then(done)
        },
      }
      return q
    },
  },
}))

import { CommissionerService } from '@/lib/commissioner-service'
import { LeagueService } from '@/lib/league-service'
import { playoffMvp } from '@/lib/league-mvp'
import { bracketRounds, foldResults, lockBracket, needsSync, playoffCard, playoffRound, playoffSizes, seedPlayoffs, seriesScore, settleSubmissions, swapSeeds, type PlayoffRow } from '@/lib/playoffs'
import { readReport } from '@/lib/discord-dispatch'
import { scoutGames, scoutWeeks, type ScoutMatchRow } from '@/lib/scouting'
import { weekLabel } from '@/lib/league-schedule-view'
import { exportTournament, type Tournament } from '@/lib/tournament-service'

const teams = Array.from({ length: 10 }, (_, i) => ({ id: `t${i + 1}`, name: `Team ${i + 1}` }))
const pairs = (t: Tournament, round = 0) => bracketRounds(t)[round].matches.map(m => [m.participant1?.seed, m.participant2?.seed])
const row = (id: string, bracketId: string, home: string, away: string, over: Partial<PlayoffRow> = {}, notes: object = {}): PlayoffRow => ({
  id, status: 'completed', homeTeamId: home, awayTeamId: away, winnerTeamId: home, notes: JSON.stringify({ bracketMatchId: bracketId, ...notes }), ...over,
})

describe('seeding', () => {
  it('offers 4 and 8 only when the league has the teams', () => {
    expect([1, 3, 4, 7, 8, 12].map(playoffSizes)).toEqual([[], [2], [4], [4], [4, 8], [4, 8]])
    expect(() => seedPlayoffs('P', teams.slice(0, 5), 8)).toThrow('needs 8 teams')
  })
  it('seeds the top 4 and top 8 in standings order, 1 and 2 in opposite halves', () => {
    const four = seedPlayoffs('P', teams, 4)
    expect(four.participants.map(p => p.name)).toEqual(['Team 1', 'Team 2', 'Team 3', 'Team 4'])
    expect(pairs(four)).toEqual([[1, 4], [2, 3]])
    expect(pairs(seedPlayoffs('P', teams, 8))).toEqual([[1, 8], [4, 5], [2, 7], [3, 6]])
    expect(bracketRounds(seedPlayoffs('P', teams, 8)).map(r => r.matches.length)).toEqual([4, 2, 1])
  })
  it('swaps two seeds before the lock and refuses after it', () => {
    const swapped = swapSeeds(seedPlayoffs('P', teams, 4), 't1', 't4')
    expect(swapped.participants.map(p => [p.seed, p.id])).toEqual([[1, 't4'], [2, 't2'], [3, 't3'], [4, 't1']])
    const locked = lockBracket(swapped)
    expect(locked.rounds[0].matches[0].participant1?.id).toBe('t4')
    expect(() => swapSeeds(locked, 't1', 't4')).toThrow('locked')
    expect(() => lockBracket(locked)).toThrow('locked')
  })
})

describe('results from league matches', () => {
  const locked = lockBracket(seedPlayoffs('P', teams, 4))
  it('advances winners and crowns the champion, with series scores either way round', () => {
    const rows = [
      row('a', 'round-1-match-1', 't4', 't1', { winnerTeamId: 't1' }, { reportedSeries: [1, 2] }),
      row('b', 'round-1-match-2', 't2', 't3', {}, { submissions: { home: { report: { games: [{ winner: 'home' }, { winner: 'home' }] } } } }),
      row('c', 'round-2-match-1', 't1', 't2'),
    ]
    const t = foldResults(locked, rows)
    expect(t.rounds[0].matches.map(m => m.score)).toEqual([{ participant1: 2, participant2: 1 }, { participant1: 2, participant2: 0 }])
    expect(t.rounds[1].matches[0].score).toBeUndefined()
    expect([t.status, t.winner?.name]).toEqual(['completed', 'Team 1'])
    expect(locked.status).toBe('in-progress')
    expect(locked.participants.every(p => p.wins === 0)).toBe(true)
  })
  it('ignores other teams, unfinished matches and season matches', () => {
    const rows = [row('a', 'round-1-match-1', 't1', 't9'), row('b', 'round-1-match-2', 't2', 't3', { status: 'scheduled' }), { ...row('c', '', 't2', 't3'), notes: null }]
    expect(foldResults(locked, rows)).toBe(locked)
  })
  it('advances a best of three on 2-1, never on 1-0 or 3-2', () => {
    const won = (home: number, away: number) => ({ report: { games: [...Array(home).fill({ winner: 'home' }), ...Array(away).fill({ winner: 'away' })] } })
    const fold = (notes: object, battleFormat = 'best_of_3') => foldResults(locked, [row('a', 'round-1-match-1', 't1', 't4', { battleFormat }, notes)])
    for (const [h, a] of [[1, 0], [3, 2], [1, 1]]) {
      expect(fold({ submissions: { home: won(h, a), away: won(h, a) }, confirmationStatus: 'confirmed' })).toBe(locked)
    }
    expect(fold({ reportedSeries: [1, 0] })).toBe(locked)
    expect(fold({ submissions: { home: won(2, 1) } }).rounds[1].matches[0].participant1?.id).toBe('t1')
    expect(fold({ submissions: { home: won(3, 2) } }, 'best_of_5').rounds[1].matches[0].participant1?.id).toBe('t1')
    expect(fold({ submissions: { home: won(1, 0) } }, 'best_of_1').rounds[1].matches[0].participant1?.id).toBe('t1')
  })
  it('never invents a series score', () => {
    expect(seriesScore(row('a', 'round-1-match-1', 't1', 't4'))).toBeNull()
    expect(seriesScore(row('a', 'round-1-match-1', 't1', 't4', { winnerTeamId: 't4' }, { reportedSeries: [2, 0] }))).toBeNull()
  })
  it('labels playoff weeks', () => {
    const notes = JSON.stringify({ bracketMatchId: 'round-2-match-1' })
    expect([playoffRound(notes), playoffRound(null), playoffRound('bracketMatchId but not JSON')]).toEqual([2, null, null])
    expect([weekLabel({ weekNumber: 9, matches: [{ notes }] }), weekLabel({ weekNumber: 3, matches: [{ notes: null }] })]).toEqual(['Playoffs round 2', 'Week 3'])
  })
})

describe('settleSubmissions', () => {
  const report = { games: [{ winner: 'home' }] }
  const home = { homeScore: 6, awayScore: 2, winnerTeamId: 't1', report }
  const away = { homeScore: 5, awayScore: 7, winnerTeamId: 't4', report }
  const settle = (notes: object, after: [number, number, string | null], before = { status: 'scheduled', winnerTeamId: null as string | null }) =>
    JSON.parse(settleSubmissions(JSON.stringify(notes), before, { homeScore: after[0], awayScore: after[1], winnerTeamId: after[2] }, 'now')!)
  const played = { status: 'completed', winnerTeamId: 't1' }

  it('approves the side that sent exactly this result, a report first, else nobody', () => {
    const disputed = { submissions: { home, away }, confirmationStatus: 'disputed', bracketMatchId: 'x' }
    expect(settle(disputed, [6, 2, 't1'])).toEqual({ ...disputed, confirmationStatus: 'confirmed', approvedSide: 'home', approvedAt: 'now' })
    expect(settle(disputed, [5, 7, 't4']).approvedSide).toBe('away')
    expect(settle(disputed, [6, 3, 't1']).approvedSide).toBeNull()
    expect(settle({ submissions: { home: { ...home, report: undefined }, away: home } }, [6, 2, 't1']).approvedSide).toBe('away')
  })
  it('leaves notes without submissions as they are', () => {
    for (const notes of [null, 'Cross-conference', '{"reschedule":{}}', '3']) expect(settleSubmissions(notes, played, { homeScore: 1, awayScore: 0, winnerTeamId: 't1' }, 'now')).toBe(notes)
  })
  it('never re-chooses between two sides that sent the same score once the result is confirmed', () => {
    for (const approvedSide of ['away', null]) {
      const confirmed = { submissions: { home, away: home }, confirmationStatus: 'confirmed', approvedSide }
      expect(settle(confirmed, [6, 2, 't1'], played)).toEqual(confirmed)
    }
    const flipped = settle({ submissions: { home, away: home }, confirmationStatus: 'confirmed', approvedSide: 'away' }, [2, 6, 't4'], played)
    expect(settle(flipped, [6, 2, 't1'], { status: 'completed', winnerTeamId: 't4' }).approvedSide).toBe('away')
  })
  it('keeps a confirmed report when only the score is corrected, and drops its KO rows when the winner flips', () => {
    const confirmed = { submissions: { home, away: home }, confirmationStatus: 'confirmed' }
    expect(settle(confirmed, [6, 3, 't1'], played)).toEqual(confirmed)
    const flipped = settle(confirmed, [3, 6, 't4'], played)
    expect(flipped).toMatchObject({ approvedSide: null, droppedSide: 'home' })
    const match = { id: 'm', week_number: 1, status: 'completed', home_team_id: 't1', away_team_id: 't4', winner_team_id: 't4', notes: JSON.stringify(flipped) }
    expect(scoutGames([match], 't1', new Map([['m', { t1: { p1: { k: 6, d: 0 } } }]]) as never)).toEqual(
      scoutGames([match], 't1'))
  })
})

it('drops the KO rows of an overturned result without a report, until that result is back', () => {
  const sent = { winnerTeamId: 't1', homeScore: 6, awayScore: 2 }
  const notes = JSON.stringify({ submissions: { home: sent, away: sent }, confirmationStatus: 'confirmed' })
  const settle = (from: string, before: string, [homeScore, awayScore, winnerTeamId]: [number, number, string]) =>
    settleSubmissions(from, { status: 'completed', winnerTeamId: before }, { homeScore, awayScore, winnerTeamId }, 'now')!
  const flipped = settle(notes, 't1', [2, 6, 't4'])
  expect(JSON.parse(flipped).koRowsRejected).toBe(true)
  expect(JSON.parse(settle(flipped, 't4', [6, 2, 't1'])).koRowsRejected).toBe(false)
})

it('without submissions, an override drops the KO rows of the other winner; a new full record brings its own', () => {
  const settle = (from: string | null, before: string, winnerTeamId: string, savesKos = false) =>
    settleSubmissions(from, { status: 'completed', winnerTeamId: before }, { homeScore: 2, awayScore: 6, winnerTeamId }, 'now', savesKos)
  const flipped = settle(null, 't1', 't4')!
  expect(JSON.parse(flipped).koRowsRejected).toBe(true)
  expect(JSON.parse(settle(flipped, 't4', 't1')!).koRowsRejected).toBe(false)
  expect(JSON.parse(settle(flipped, 't4', 't4', true)!).koRowsRejected).toBe(false)
  expect(settle(null, 't1', 't4', true)).toBeNull()
  expect(settle('Cross-conference', 't1', 't4')).toBe('Cross-conference')
})

describe('playoffMvp', () => {
  const match = (id: string, notes: object, kos: number) => ({
    id, week_number: 1, status: 'completed', home_team_id: 't1', away_team_id: 't2',
    notes: JSON.stringify({ ...notes, submissions: { home: { report: { games: [{ winner: 'home', events: Array.from({ length: kos }, () => ({ victimTeam: 'away', victim: 'b', killer: 'a', credit: 'direct' })) }] } } } }),
  })
  const picks = new Map([['a', { name: 'garchomp', pokemonId: '445' }], ['b', { name: 'pelipper', pokemonId: '279' }]])
  it('counts playoff matches only, and is null without a KO', () => {
    const season = match('s', {}, 9)
    expect(playoffMvp({ matches: [season, match('p', { bracketMatchId: 'round-1-match-1' }, 3)], legacy: new Map(), picks }, teams)).toMatchObject({ name: 'garchomp', kos: 3 })
    expect(playoffMvp({ matches: [season], legacy: new Map(), picks }, teams)).toBeNull()
  })
})

describe('saved bracket', () => {
  beforeEach(() => {
    db.leagues = [{ id: 'L', league_type: 'single', settings: { matchFormat: 'best_of_3', commissionerId: 'me' }, updated_at: 'v1', total_weeks: 7 }]
    db.matches = []
    db.beforeWrite = undefined
  })
  const saved = () => (db.leagues[0].settings as { playoff: Tournament }).playoff

  it('seeds, swaps, locks, then refuses swaps and reseeding in the save path', async () => {
    await LeagueService.seedPlayoffs('L', 'Rage', teams, 4)
    await LeagueService.swapPlayoffSeeds('L', 't1', 't2')
    expect(saved().participants.map(p => p.id)).toEqual(['t2', 't1', 't3', 't4'])
    expect(db.matches).toEqual([])
    await LeagueService.lockPlayoffs('L')
    const before = structuredClone(saved())
    await expect(LeagueService.swapPlayoffSeeds('L', 't1', 't2')).rejects.toThrow('locked')
    await expect(LeagueService.seedPlayoffs('L', 'Rage', teams, 8)).rejects.toThrow('locked')
    expect(saved()).toEqual(before)
    expect(db.leagues[0].settings).toMatchObject({ commissionerId: 'me' })
  })

  it('creates one league match per playable pairing after the season, once', async () => {
    await LeagueService.seedPlayoffs('L', 'Rage', teams, 4)
    await LeagueService.lockPlayoffs('L')
    await LeagueService.syncPlayoffs('L')
    expect(db.matches.map(m => [m.week_number, m.home_team_id, m.away_team_id, m.battle_format])).toEqual([[8, 't1', 't4', 'best_of_3'], [8, 't2', 't3', 'best_of_3']])
  })

  it('completes the match for a score entered on the bracket, and unlocks the final', async () => {
    await LeagueService.seedPlayoffs('L', 'Rage', teams, 4)
    await expect(LeagueService.reportPlayoffResult('L', 'round-1-match-1', 't1', { participant1: 2, participant2: 0 })).rejects.toThrow('Lock')
    await LeagueService.lockPlayoffs('L')
    await LeagueService.reportPlayoffResult('L', 'round-1-match-1', 't4', { participant1: 1, participant2: 2 })
    expect(db.matches[0]).toMatchObject({ status: 'completed', winner_team_id: 't4' })
    expect(JSON.parse(db.matches[0].notes as string)).toEqual({ bracketMatchId: 'round-1-match-1', reportedSeries: [1, 2] })
    // The coaches report the other semifinal on its match; the commissioner's visit brings it in.
    Object.assign(db.matches[1], { status: 'completed', winner_team_id: 't2' })
    const t = await LeagueService.syncPlayoffs('L')
    expect(t.rounds[1].matches[0]).toMatchObject({ participant1: { id: 't4' }, participant2: { id: 't2' }, status: 'pending' })
    expect(db.matches[2]).toMatchObject({ week_number: 9, home_team_id: 't4', away_team_id: 't2' })
    const rows = db.matches.map(m => ({ id: m.id, status: m.status, homeTeamId: m.home_team_id, awayTeamId: m.away_team_id, winnerTeamId: m.winner_team_id, notes: m.notes }) as PlayoffRow)
    expect(needsSync(t, rows)).toBe(false)
  })

  it('leaves a knockout tournament alone, whose match rows use the same bracket ids', async () => {
    const bracket = lockBracket(seedPlayoffs('Cup', teams, 4))
    const played = { league_id: 'L', id: 'k1', status: 'completed', week_number: 1, home_team_id: 't1', away_team_id: 't4', winner_team_id: 't4', battle_format: 'best_of_3', notes: JSON.stringify({ bracketMatchId: 'round-1-match-1' }), updated_at: 'v1' }
    db.leagues = [{ id: 'L', league_type: 'knockout', settings: { tournament: bracket }, updated_at: 'v1', total_weeks: 2 }]
    db.matches = [played]
    const before = structuredClone(db)
    const refused = async () => {
      for (const write of [
        () => LeagueService.seedPlayoffs('L', 'Cup', teams, 4),
        () => LeagueService.swapPlayoffSeeds('L', 't1', 't2'),
        () => LeagueService.lockPlayoffs('L'),
        () => LeagueService.syncPlayoffs('L'),
        () => LeagueService.reportPlayoffResult('L', 'round-1-match-1', 't1', { participant1: 2, participant2: 0 }),
      ]) await expect(write()).rejects.toThrow('A knockout tournament has its own bracket')
    }
    await refused()
    expect(db).toEqual(before)
    // One seeded by mistake before this rule neither shows nor changes.
    Object.assign(db.leagues[0], { settings: { tournament: bracket, playoff: JSON.parse(exportTournament(bracket)) } })
    await refused()
    expect(await LeagueService.getPlayoffState('L')).toBeNull()
    expect(db.matches).toEqual(before.matches)
    await expect(LeagueService.writeDirectResult('k1', { homeScore: 1, awayScore: 1, winnerTeamId: null })).rejects.toThrow('needs a winner')
    db.matches[0].notes = JSON.stringify({ bracketMatchId: 'round-1-match-1', submissions: { home: { homeScore: 1, awayScore: 1, winnerTeamId: null } } })
    await expect(LeagueService.approveMatchResult('k1', 'home')).rejects.toThrow('needs a winner')
    // Once the bracket holds the match, an override keeps its winner and its score. Seed 4 is the away side here.
    const slot = bracket.rounds[0].matches[0], home = slot.participant1!.teamId === 't1'
    Object.assign(slot, { winner: home ? slot.participant2 : slot.participant1, score: home ? { participant1: 0, participant2: 2 } : { participant1: 2, participant2: 0 } })
    await expect(LeagueService.writeDirectResult('k1', { homeScore: 2, awayScore: 0, winnerTeamId: 't1' })).rejects.toThrow('winner cannot change')
    await expect(LeagueService.writeDirectResult('k1', { homeScore: 1, awayScore: 2, winnerTeamId: 't4' })).rejects.toThrow('already holds this match as 0-2')
    await LeagueService.writeDirectResult('k1', { homeScore: 0, awayScore: 2, winnerTeamId: 't4' })
  })

  it('does not overwrite a league somebody else saved in between', async () => {
    await LeagueService.seedPlayoffs('L', 'Rage', teams, 4)
    db.beforeWrite = () => {
      db.beforeWrite = undefined
      Object.assign(db.leagues[0], { updated_at: 'v2', settings: { playoff: JSON.parse(exportTournament(lockBracket(seedPlayoffs('P', teams, 4)))) } })
    }
    await expect(LeagueService.swapPlayoffSeeds('L', 't1', 't2')).rejects.toThrow('locked')
    expect(saved().participants[0].id).toBe('t1')
  })

  it('keeps the lock and the results when league settings are saved from an older page', async () => {
    await LeagueService.seedPlayoffs('L', 'Rage', teams, 4)
    const stale = await LeagueService.getLeagueSettings('L')
    await LeagueService.lockPlayoffs('L')
    await LeagueService.reportPlayoffResult('L', 'round-1-match-1', 't1', { participant1: 2, participant2: 0 })
    const before = structuredClone(saved())
    await LeagueService.updateLeagueSettings('L', { ...stale, weeklyTradeDeadline: false })
    expect(saved()).toEqual(before)
    expect(saved().status).toBe('in-progress')
    expect(db.leagues[0].settings).toMatchObject({ weeklyTradeDeadline: false, commissionerId: 'me' })
  })

  it('applies a settings save on top of one that landed in between, and gives up when it never lands', async () => {
    let writes = 0
    db.beforeWrite = () => { if (writes++ === 0) Object.assign(db.leagues[0], { updated_at: 'v2', settings: { rosterLocked: true, announcements: [{ id: 'x' }] } }) }
    await CommissionerService.postAnnouncement('L', 'Hello', 'World')
    expect(db.leagues[0].settings).toMatchObject({ rosterLocked: true, announcements: [{ title: 'Hello' }, { id: 'x' }] })
    db.beforeWrite = () => { db.leagues[0].updated_at = `v${writes++}` }
    await expect(LeagueService.updateLeagueSettings('L', { rosterLocked: false })).rejects.toThrow('changed while saving')
    expect(db.leagues[0].settings).toMatchObject({ rosterLocked: true })
  })

  describe('two people entering one result', () => {
    const semi = 'round-1-match-1'
    const byCommissioner = (winner: string, a: number, b: number) => LeagueService.reportPlayoffResult('L', semi, winner, { participant1: a, participant2: b })
    /** What confirm_match_side does: nothing once the match is completed. */
    const byCoaches = (winner: string) => {
      if (db.matches[0].status !== 'completed') Object.assign(db.matches[0], { status: 'completed', winner_team_id: winner, updated_at: 'coaches' })
    }
    const agreesOn = async (winner: string) => {
      const t = await LeagueService.syncPlayoffs('L')
      expect(db.matches[0].winner_team_id).toBe(winner)
      expect(saved().rounds[0].matches[0].winner?.id).toBe(winner)
      expect(saved().rounds[1].matches[0].participant1?.id).toBe(winner)
      const [one, two] = playoffCard('Rage', t, null, () => '#000').rounds[0].matches[0]
      expect([one, two].find(s => s?.won)?.name).toBe(`Team ${winner.slice(1)}`)
    }
    beforeEach(async () => {
      await LeagueService.seedPlayoffs('L', 'Rage', teams, 4)
      await LeagueService.lockPlayoffs('L')
      db.matches.forEach(m => { m.updated_at = 'v1' })
    })

    it('coaches first: the old form is refused and their winner advances', async () => {
      byCoaches('t1')
      await expect(byCommissioner('t4', 0, 2)).rejects.toThrow('already has a confirmed result')
      await agreesOn('t1')
    })
    it('coaches confirm while the form is saving: still refused', async () => {
      db.beforeWrite = table => { if (table === 'matches') byCoaches('t1') }
      await expect(byCommissioner('t4', 0, 2)).rejects.toThrow('changed while you were saving')
      db.beforeWrite = undefined
      await agreesOn('t1')
    })
    it('commissioner first: the coaches cannot replace it, and saving it again is harmless', async () => {
      await byCommissioner('t4', 0, 2)
      byCoaches('t1')
      await agreesOn('t4')
      await expect(byCommissioner('t4', 0, 2)).resolves.toBeDefined()
      await expect(byCommissioner('t1', 2, 0)).rejects.toThrow('already has a confirmed result')
      await agreesOn('t4')
    })
    it('an admin override cannot change a winner the bracket has advanced', async () => {
      await byCommissioner('t4', 0, 2)
      await expect(CommissionerService.overrideMatchResult('m0', 4, 2, 't1')).rejects.toThrow('already advanced Team 4')
      await expect(LeagueService.updateMatchResult('m0', { homeScore: 4, awayScore: 2, winnerTeamId: 't1' })).rejects.toThrow('already advanced Team 4')
      await agreesOn('t4')
    })
    describe('an override replaces a winner while another tab syncs the bracket', () => {
      const rows = () => db.matches.map(m => ({ id: m.id, status: m.status, homeTeamId: m.home_team_id, awayTeamId: m.away_team_id, winnerTeamId: m.winner_team_id, notes: m.notes }) as PlayoffRow)
      beforeEach(() => { Object.assign(db.matches[0], { status: 'completed', winner_team_id: 't1', home_score: 4, away_score: 1 }) })

      it('the sync saves first: the override is refused and the match put back', async () => {
        db.beforeWrite = table => {
          if (table !== 'matches') return
          db.beforeWrite = undefined
          Object.assign(db.leagues[0], { updated_at: 'synced', settings: { ...db.leagues[0].settings as Row, playoff: JSON.parse(exportTournament(foldResults(saved(), rows()))) } })
        }
        await expect(CommissionerService.overrideMatchResult('m0', 0, 4, 't4')).rejects.toThrow('already advanced Team 1')
        expect(db.matches[0]).toMatchObject({ status: 'completed', winner_team_id: 't1', home_score: 4, away_score: 1 })
        await agreesOn('t1')
      })
      it('the override saves first: the sync reads the matches again', async () => {
        db.beforeWrite = table => {
          if (table !== 'leagues') return
          db.beforeWrite = undefined
          Object.assign(db.matches[0], { winner_team_id: 't4' })
          db.leagues[0].updated_at = 'override'
        }
        await agreesOn('t4')
      })
      it('the override saves the league too, so a sync that read the old winner cannot save', async () => {
        db.leagues[0].updated_at = 'read by the sync'
        await LeagueService.writeDirectResult('m0', { homeScore: 0, awayScore: 4, winnerTeamId: 't4' })
        expect(db.leagues[0].updated_at).not.toBe('read by the sync')
        await agreesOn('t4')
      })
      it('a lost answer never puts the old winner back: the bracket may hold the new one', async () => {
        const change = vi.spyOn(LeagueService, 'changeLeagueSettings').mockRejectedValue(new Error('fetch failed'))
        await expect(LeagueService.writeDirectResult('m0', { homeScore: 0, awayScore: 4, winnerTeamId: 't4' })).rejects.toThrow('The result was saved')
        expect(change).toHaveBeenCalledTimes(2)
        change.mockRestore()
        expect(db.matches[0].winner_team_id).toBe('t4')
      })
    })
    it('a direct result is refused when the coaches changed the match meanwhile', async () => {
      db.beforeWrite = table => { if (table === 'matches') byCoaches('t1') }
      await expect(CommissionerService.overrideMatchResult('m0', 0, 4, 't4')).rejects.toThrow('changed while you were saving')
      db.beforeWrite = undefined
      await agreesOn('t1')
    })
    describe('settles results the coaches sent', () => {
      const games = (...winners: string[]) => ({ games: winners.map((winner, i) => ({ gameNumber: i + 1, winner, brought: { home: ['p1'], away: ['p2'] }, events: [] })) })
      const home = { homeScore: 6, awayScore: 2, winnerTeamId: 't1', report: games('home', 'home') }
      const away = { homeScore: 5, awayScore: 7, winnerTeamId: 't4', report: games('away', 'home', 'away') }
      const send = (confirmationStatus: string, submissions: object) =>
        Object.assign(db.matches[0], { notes: JSON.stringify({ bracketMatchId: semi, submissions, confirmationStatus }) })
      const notes = () => JSON.parse(db.matches[0].notes as string)
      const scouted = () => scoutGames(db.matches as unknown as ScoutMatchRow[], 't1').map(g => g.won)

      it('a dispute: approves the side that reported this score', async () => {
        send('disputed', { home, away })
        await byCommissioner('t4', 1, 2)
        expect(notes()).toMatchObject({ confirmationStatus: 'confirmed', approvedSide: 'away', reportedSeries: [1, 2], submissions: { home, away } })
        expect(db.matches[0]).toMatchObject({ status: 'completed', home_score: 5, away_score: 7 })
        expect(scouted()).toEqual([false, true, false])
        await agreesOn('t4')
      })
      it('a dispute: approves nobody when the score is a third one, so no report contradicts it', async () => {
        send('disputed', { home, away })
        await byCommissioner('t1', 2, 1)
        expect(notes()).toMatchObject({ confirmationStatus: 'confirmed', approvedSide: null, submissions: { home, away } })
        expect(scouted()).toEqual([])
        await agreesOn('t1')
      })
      it('a rejected report never counts, even when the approved side sent only a score', async () => {
        const kos = (g: { games: object[] }) => ({ games: g.games.map(x => ({ ...x, events: [{ victimTeam: 'away', victim: 'p2', killer: 'p1', credit: 'direct' }] })) })
        const video = 'https://youtu.be/dQw4w9WgXcQ'
        const sweep = kos(games('home', 'home'))
        Object.assign(sweep.games[0], { source: 'youtube', youtube: { url: video } })
        send('disputed', { home: { ...home, report: sweep }, away: { ...away, report: undefined } })
        await byCommissioner('t4', 1, 2)
        expect(notes()).toMatchObject({ approvedSide: 'away', reportedSeries: [1, 2] })
        const matches = db.matches as unknown as ScoutMatchRow[]
        expect(scoutGames(matches, 't1').filter(g => g.source === 'brought')).toEqual([])
        const picks = new Map([['p1', { name: 'garchomp', pokemonId: '445' }], ['p2', { name: 'pelipper', pokemonId: '279' }]])
        expect(playoffMvp({ matches, legacy: new Map(), picks }, teams)).toBeNull()
        expect(readReport(db.matches[0].notes as string)).toEqual({ replayUrls: [], vodUrls: [], topPerformer: null })
        // Videos are not results: the rejected side's recording stays in Past games.
        expect(JSON.stringify(scoutWeeks(matches, 't1', scoutGames(matches, 't1')))).toContain('dQw4w9WgXcQ')
        await agreesOn('t4')
      })
      it('scoring an approved match again, or with another series, leaves the approval alone', async () => {
        send('confirmed', { home, away: home })
        const approved = JSON.stringify({ ...notes(), approvedSide: 'away' })
        Object.assign(db.matches[0], { status: 'completed', winner_team_id: 't1', notes: approved })
        await byCommissioner('t1', 2, 0)
        await expect(byCommissioner('t1', 2, 1)).rejects.toThrow('already has a confirmed result')
        expect(db.matches[0].notes).toBe(approved)
      })
      it('an agreed result waiting for approval, and one with only one side in', async () => {
        send('awaiting_approval', { home: { ...home, report: undefined }, away: home })
        await byCommissioner('t1', 2, 0)
        expect(notes()).toMatchObject({ confirmationStatus: 'confirmed', approvedSide: 'away' })
        Object.assign(db.matches[1], { notes: JSON.stringify({ bracketMatchId: 'round-1-match-2', submissions: { home: { ...home, winnerTeamId: 't2' } }, confirmationStatus: 'pending' }) })
        await LeagueService.reportPlayoffResult('L', 'round-1-match-2', 't2', { participant1: 2, participant2: 0 })
        expect(JSON.parse(db.matches[1].notes as string)).toMatchObject({ confirmationStatus: 'confirmed', approvedSide: 'home' })
      })
      it('a coach changing their result while the form saves is still refused', async () => {
        send('disputed', { home, away })
        db.beforeWrite = table => { if (table === 'matches') db.matches[0].updated_at = 'coach' }
        await expect(byCommissioner('t4', 1, 2)).rejects.toThrow('changed while you were saving')
        expect(notes().confirmationStatus).toBe('disputed')
      })
    })
    describe('a series the coaches report', () => {
      const won = (home: number, away: number) => ({
        games: [...Array(home).fill('home'), ...Array(away).fill('away')].map((winner, i) => ({ gameNumber: i + 1, winner, brought: { home: ['p1'], away: ['p2'] }, events: [] })),
        gameKOs: {}, warnings: [],
      })
      const send = (id: string, team: string, winner: string, report?: ReturnType<typeof won>, series?: [number, number]) =>
        LeagueService.submitMatchResult(id, team, { homeScore: 4, awayScore: 2, winnerTeamId: winner, series }, undefined, report)

      it('is refused until it is finished, then advances the winner', async () => {
        for (const [h, a] of [[1, 0], [3, 2], [1, 1]]) {
          for (const team of ['t1', 't4']) await expect(send('m0', team, 't1', won(h, a))).rejects.toThrow('playoff best of 3')
        }
        // The live scorer and the recorder have no report: they say the games won.
        await expect(send('m0', 't1', 't1', undefined, [1, 0])).rejects.toThrow('playoff best of 3')
        await expect(send('m0', 't1', 't1')).rejects.toThrow('playoff best of 3')
        await expect(LeagueService.updateMatchResult('m0', { homeScore: 4, awayScore: 2, winnerTeamId: 't1', series: [1, 0] })).rejects.toThrow('playoff best of 3')
        expect(db.matches[0]).toMatchObject({ status: 'scheduled', winner_team_id: null, notes: JSON.stringify({ bracketMatchId: semi }) })
        await send('m0', 't1', 't1', won(2, 1))
        expect((await send('m0', 't4', 't1', won(2, 1))).status).toBe('confirmed')
        await agreesOn('t1')
      })
      it('cannot be approved unfinished', async () => {
        const sent = (winnerTeamId: string, h: number, a: number) => ({ homeScore: 4, awayScore: 2, winnerTeamId, report: won(h, a) })
        db.matches[0].notes = JSON.stringify({ bracketMatchId: semi, confirmationStatus: 'disputed', submissions: { home: sent('t1', 1, 0), away: sent('t4', 1, 2) } })
        await expect(LeagueService.approveMatchResult('m0', 'home')).rejects.toThrow('playoff best of 3')
        expect(db.matches[0].status).toBe('scheduled')
        await LeagueService.approveMatchResult('m0', 'away')
        await agreesOn('t4')
      })
      it('completed too early anyway, it advances nobody and the commissioner can finish it on the bracket', async () => {
        const sent = { homeScore: 4, awayScore: 2, winnerTeamId: 't1', report: won(1, 0) }
        Object.assign(db.matches[0], { status: 'completed', winner_team_id: 't1', home_score: 4, away_score: 2, notes: JSON.stringify({ bracketMatchId: semi, confirmationStatus: 'confirmed', submissions: { home: sent, away: sent } }) })
        const t = await LeagueService.syncPlayoffs('L')
        expect(t.rounds[0].matches[0].status).toBe('pending')
        await byCommissioner('t4', 1, 2)
        await agreesOn('t4')
        // Admin shows and preloads these columns: the rejected 4-2 is gone.
        expect(db.matches[0]).toMatchObject({ home_score: 0, away_score: 0 })
        // KO rows saved from the early report are not this series'.
        const legacy = new Map([['m0', { t1: { p1: { k: 4, d: 0 } } }]])
        expect(scoutGames(db.matches as unknown as ScoutMatchRow[], 't1', legacy as never)).toEqual([])
      })
      it('leaves regular-season and knockout matches as they were', async () => {
        const plain = { league_id: 'L', status: 'scheduled', home_team_id: 't1', away_team_id: 't4', winner_team_id: null, battle_format: 'best_of_3', notes: null, updated_at: 'v1' }
        db.matches.push({ ...plain, id: 'season' })
        await send('season', 't1', 't1', won(1, 0))
        expect((await send('season', 't4', 't1', won(1, 0))).status).toBe('confirmed')
        db.leagues.push({ id: 'K', league_type: 'knockout', settings: { tournament: {} }, updated_at: 'v1' })
        db.matches.push({ ...plain, id: 'cup', league_id: 'K', notes: JSON.stringify({ bracketMatchId: semi }) })
        expect((await send('cup', 't1', 't1')).status).toBe('pending')
      })
    })
    it('keeps KO totals entered on their own when there is no report to reject', async () => {
      // Admin saved a draw: KO totals, no winner, so the pairing is still pending.
      Object.assign(db.matches[0], { status: 'completed', winner_team_id: null, home_score: 7, away_score: 5 })
      await byCommissioner('t1', 2, 1)
      await agreesOn('t1')
      expect(db.matches[0]).toMatchObject({ home_score: 7, away_score: 5 })
    })
    it('keeps the KO totals of an admin draw that already turned a report down', async () => {
      const sent = { homeScore: 4, awayScore: 2, winnerTeamId: 't1' }
      db.matches[0].notes = JSON.stringify({ bracketMatchId: semi, confirmationStatus: 'pending', submissions: { home: sent } })
      await LeagueService.writeDirectResult('m0', { homeScore: 7, awayScore: 5, winnerTeamId: null })
      expect(JSON.parse(db.matches[0].notes as string)).toMatchObject({ approvedSide: null, submissions: { home: sent } })
      await byCommissioner('t4', 1, 2)
      await agreesOn('t4')
      expect(db.matches[0]).toMatchObject({ home_score: 7, away_score: 5 })
    })
    it('clears KO totals when the coaches sent results and none matches', async () => {
      const sent = { homeScore: 4, awayScore: 2, winnerTeamId: 't1' }
      Object.assign(db.matches[0], { home_score: 4, away_score: 2, notes: JSON.stringify({ bracketMatchId: semi, confirmationStatus: 'disputed', submissions: { home: sent } }) })
      await byCommissioner('t4', 1, 2)
      await agreesOn('t4')
      expect(db.matches[0]).toMatchObject({ home_score: 0, away_score: 0 })
    })
    it('refuses an unfinished, overlong or contradictory series', async () => {
      await expect(byCommissioner('t1', 1, 0)).rejects.toThrow('not a finished best of 3')
      await expect(byCommissioner('t1', 3, 2)).rejects.toThrow('not a finished best of 3')
      await expect(byCommissioner('t4', 2, 0)).rejects.toThrow('does not match the score')
      expect(db.matches[0].status).toBe('scheduled')
    })
  })
})
