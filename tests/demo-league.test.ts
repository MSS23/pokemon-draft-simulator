/** Pallet Town demo league: legal rosters, results that agree with each other, and public links. */
import fs from 'node:fs'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import {
  DEMO_BRACKET, DEMO_GAMES, DEMO_LEADERS, DEMO_LEAGUE, DEMO_MATCHES, DEMO_SCHEDULE, DEMO_SECTIONS, DEMO_STANDINGS, DEMO_TEAMS,
  demoHref, demoMatchupCard, demoPlayoffCard, demoSection, demoStandingsCard,
} from '@/lib/demo-league'
import { gradeDraft } from '@/lib/draft-grades'
import { fetchPokemonForFormat } from '@/lib/pokemon-api'
import type { PrepData } from '@/lib/prep/types'
import type { Pokemon } from '@/types'

const read = (path: string) => JSON.parse(fs.readFileSync(`public${path}`, 'utf8'))
let pool: Map<string, Pokemon>
beforeAll(async () => {
  vi.stubGlobal('fetch', async (url: string) => ({ ok: true, json: async () => read(url) }))
  pool = new Map((await fetchPokemonForFormat(DEMO_LEAGUE.formatId)).map(p => [p.id, p]))
})
const picks = DEMO_TEAMS.flatMap(t => t.picks)

describe('rosters', () => {
  it('are legal, at list price, never shared and within budget', () => {
    for (const p of picks) expect(pool.get(p.pokemonId), p.name).toMatchObject({ name: p.name, cost: p.cost })
    expect(new Set(picks.map(p => p.pokemonId)).size).toBe(picks.length)
    for (const t of DEMO_TEAMS) {
      expect(t.picks).toHaveLength(DEMO_LEAGUE.rosterSize)
      expect(t.picks.reduce((n, p) => n + p.cost, 0), t.name).toBeLessThanOrEqual(DEMO_LEAGUE.budget)
    }
  })
  it('show a spread of draft grades, with reasons', () => {
    const prepData = read(`/data/prep_${read('/data/format-manifest.json').prepData.champions}.json`) as PrepData
    const { teams, steals } = gradeDraft(
      DEMO_TEAMS.map(t => ({ ...t, picks: t.picks.map(p => {
        const mon = pool.get(p.pokemonId)!
        return { ...p, id: p.pokemonId, types: mon.types.map(x => x.name), abilities: mon.abilities, speed: mon.stats.speed, bst: mon.stats.total }
      }) })),
      { pool: [...pool.values()].map(p => ({ id: p.id, bst: p.stats.total, cost: p.cost })), prepData, doubles: true, draftType: 'points' },
    )
    expect(new Set(teams.map(t => t.grade)).size).toBeGreaterThanOrEqual(3)
    expect(teams.every(t => t.reasons.length >= 3)).toBe(true)
    expect(steals.length).toBeGreaterThan(0)
  })
})

describe('season', () => {
  it('is a full round robin: every pair meets once, every team once a week', () => {
    expect(new Set(DEMO_MATCHES.map(m => [m.homeTeamId, m.awayTeamId].sort().join())).size).toBe(28)
    expect(DEMO_SCHEDULE).toHaveLength(DEMO_LEAGUE.weeks)
    for (const w of DEMO_SCHEDULE) expect(new Set(w.matches.flatMap(m => [m.homeTeamId, m.awayTeamId])).size).toBe(8)
  })
  it('has games, KOs and winners that agree', () => {
    for (const m of DEMO_MATCHES) {
      const won = (id: string) => DEMO_GAMES.filter(g => g.matchId === m.id && g.winnerTeamId === id).length
      expect([won(m.homeTeamId), won(m.awayTeamId)]).toEqual([m.homeGames, m.awayGames])
      expect(m.winnerTeamId).toBe(m.homeGames > m.awayGames ? m.homeTeamId : m.awayTeamId)
      expect(Math.max(m.homeGames, m.awayGames)).toBe(2)
    }
    const kos = DEMO_MATCHES.reduce((n, m) => n + m.homeScore + m.awayScore, 0)
    expect(DEMO_LEADERS.reduce((n, l) => n + l.kos, 0)).toBe(kos)
    expect(DEMO_LEADERS.reduce((n, l) => n + l.faints, 0)).toBe(kos)
  })
  it('sends the top four of the table to a finished bracket', () => {
    expect(DEMO_BRACKET.participants.map(p => p.id)).toEqual(DEMO_STANDINGS.slice(0, 4).map(s => s.row.teamId))
    expect(DEMO_BRACKET.status).toBe('completed')
    expect(DEMO_BRACKET.winner?.id).toBe(DEMO_STANDINGS[0].row.teamId)
  })
})

it('gives the home page three complete share cards', () => {
  const [matchup, standings, playoff] = [demoMatchupCard(), demoStandingsCard(), demoPlayoffCard()]
  expect(matchup.home.mons).toHaveLength(8)
  expect(standings.teams).toHaveLength(8)
  expect(standings.leaders).toHaveLength(3)
  expect(playoff.champion?.name).toBe(DEMO_BRACKET.winner?.name)
  expect(playoff.rounds.map(r => r.matches.length)).toEqual([2, 1])
})

describe('routes', () => {
  it('resolves its own links and rejects anything else', () => {
    for (const s of DEMO_SECTIONS) expect(demoSection(demoHref(s).split('/').slice(3))).toBe(s)
    expect(demoSection(undefined)).toBe('standings')
    expect([['nope'], ['prep', 'extra'], ['standings']].map(demoSection)).toEqual([null, null, null])
  })
})
