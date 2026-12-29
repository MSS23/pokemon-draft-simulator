/**
 * "Pallet Town", the read-only demo league at /demo/pallet-town (pure, no I/O, no database).
 *
 * Only the rosters and the series scores are written by hand. Standings, KO leaders, the bracket and
 * the share cards come from the same functions a real league uses, so the demo cannot drift from the app.
 */
import { createRng } from '@/lib/mock-draft/engine'
import { computeTeamRecords, rankStandings, seasonRecord, type RankedRow, type StandingsGame, type StandingsMatch } from '@/lib/league-standings'
import { bracketRounds, lockBracket, playoffCard, seedPlayoffs } from '@/lib/playoffs'
import type { MatchupCard, PlayoffCard, StandingsCard } from '@/lib/share-card'
import { reportMatchResult, type Tournament } from '@/lib/tournament-service'
import { getTeamColor } from '@/utils/team-colors'

export const DEMO_PATH = '/demo/pallet-town'
export const DEMO_SECTIONS = ['standings', 'schedule', 'teams', 'prep', 'bracket', 'recap'] as const
export type DemoSection = typeof DEMO_SECTIONS[number]

/** Section from the optional path segment: none = standings, unknown = null (404). */
export function demoSection(segments: string[] | undefined): DemoSection | null {
  if (!segments?.length) return 'standings'
  const [name, ...rest] = segments
  return rest.length === 0 && name !== 'standings' && (DEMO_SECTIONS as readonly string[]).includes(name) ? name as DemoSection : null
}
export const demoHref = (section: DemoSection): string => (section === 'standings' ? DEMO_PATH : `${DEMO_PATH}/${section}`)
export const demoPrepHref = (teamId: string, opponentId: string): string => `${demoHref('prep')}?team=${teamId}&opponent=${opponentId}`

export const DEMO_LEAGUE = {
  name: 'Pallet Town League',
  formatId: 'vgc-reg-md',
  formatName: 'Champions Reg M-D',
  budget: 200,
  rosterSize: 8,
  weeks: 7,
  tiebreak: 'record_game_diff_h2h',
} as const

export interface DemoPick { id: string; teamId: string; pokemonId: string; name: string; cost: number }
export interface DemoTeam { id: string; name: string; coach: string; picks: DemoPick[] }

// [Pokemon id, name, price]: legal in the format at its list price (checked by tests/demo-league.test.ts).
type Row = [string, string, number]
const ROSTERS: { id: string; name: string; coach: string; mons: Row[] }[] = [
  { id: 'pallet', name: 'Pallet Pioneers', coach: 'Robin', mons: [['445', 'Garchomp', 35], ['727', 'Incineroar', 25], ['812', 'Rillaboom', 25], ['983', 'Kingambit', 30], ['350', 'Milotic', 25], ['681', 'Aegislash-Shield', 25], ['36', 'Clefable', 20], ['279', 'Pelipper', 15]] },
  { id: 'cerulean', name: 'Cerulean Cascade', coach: 'Marin', mons: [['149', 'Dragonite', 35], ['1000', 'Gholdengo', 30], ['902', 'Basculegion-Male', 25], ['186', 'Politoed', 25], ['130', 'Gyarados', 25], ['3', 'Venusaur', 25], ['547', 'Whimsicott', 20], ['53', 'Persian', 15]] },
  { id: 'vermilion', name: 'Vermilion Volts', coach: 'Sam', mons: [['248', 'Tyranitar', 35], ['59', 'Arcanine', 30], ['530', 'Excadrill', 25], ['135', 'Jolteon', 25], ['1019', 'Hydrapple', 25], ['26', 'Raichu', 20], ['823', 'Corviknight', 20], ['510', 'Liepard', 15]] },
  { id: 'celadon', name: 'Celadon Gardens', coach: 'Ivy', mons: [['376', 'Metagross', 35], ['637', 'Volcarona', 30], ['1013', 'Sinistcha', 25], ['908', 'Meowscarada', 25], ['553', 'Krookodile', 25], ['38', 'Ninetales', 25], ['45', 'Vileplume', 20], ['184', 'Azumarill', 15]] },
  { id: 'saffron', name: 'Saffron Seers', coach: 'Noor', mons: [['381', 'Latios', 35], ['282', 'Gardevoir', 25], ['212', 'Scizor', 25], ['981', 'Farigiraf', 25], ['936', 'Armarouge', 25], ['199', 'Slowking', 20], ['560', 'Scrafty', 20], ['863', 'Perrserker', 15]] },
  { id: 'fuchsia', name: 'Fuchsia Shadows', coach: 'Kit', mons: [['887', 'Dragapult', 35], ['903', 'Sneasler', 25], ['861', 'Grimmsnarl', 25], ['94', 'Gengar', 25], ['970', 'Glimmora', 25], ['778', 'Mimikyu-Disguised', 20], ['748', 'Toxapex', 20], ['303', 'Mawile', 10]] },
  { id: 'cinnabar', name: 'Cinnabar Embers', coach: 'Dana', mons: [['485', 'Heatran', 35], ['6', 'Charizard', 25], ['937', 'Ceruledge', 25], ['257', 'Blaziken', 25], ['470', 'Leafeon', 25], ['324', 'Torkoal', 20], ['663', 'Talonflame', 20], ['115', 'Kangaskhan', 20]] },
  { id: 'viridian', name: 'Viridian Summit', coach: 'Jules', mons: [['373', 'Salamence', 35], ['635', 'Hydreigon', 35], ['784', 'Kommo-O', 35], ['979', 'Annihilape', 25], ['959', 'Tinkaton', 25], ['956', 'Espathra', 20], ['531', 'Audino', 15], ['25', 'Pikachu', 7]] },
]

export const DEMO_TEAMS: DemoTeam[] = ROSTERS.map(({ id, name, coach, mons }) => ({
  id, name, coach,
  picks: mons.map(([pokemonId, mon, cost], i) => ({ id: `${id}-${i + 1}`, teamId: id, pokemonId, name: mon, cost })),
}))

/** The team a visitor looks at the league as. */
export const DEMO_MY_TEAM = 'pallet'
export const demoTeam = (id: string): DemoTeam => DEMO_TEAMS.find(t => t.id === id)!
export const demoTeamIndex = (id: string): number => DEMO_TEAMS.findIndex(t => t.id === id)
const colorOf = (id: string) => getTeamColor(demoTeamIndex(id)).hex

// One line per week: [home, away, games won by home, games won by away], teams by position above.
const SERIES: [number, number, number, number][][] = [
  [[0, 7, 2, 0], [1, 6, 2, 0], [2, 5, 1, 2], [3, 4, 2, 1]],
  [[0, 6, 2, 1], [7, 5, 0, 2], [1, 4, 2, 1], [2, 3, 2, 1]],
  [[0, 5, 1, 2], [6, 4, 0, 2], [7, 3, 1, 2], [1, 2, 2, 0]],
  [[0, 4, 2, 0], [5, 3, 1, 2], [6, 2, 1, 2], [7, 1, 0, 2]],
  [[0, 3, 2, 1], [4, 2, 2, 0], [5, 1, 1, 2], [6, 7, 0, 2]],
  [[0, 2, 2, 0], [3, 1, 2, 1], [4, 7, 2, 1], [5, 6, 2, 0]],
  [[0, 1, 2, 1], [2, 7, 1, 2], [3, 6, 2, 0], [4, 5, 2, 1]],
]

export interface DemoMatch extends StandingsMatch {
  status: 'completed'
  weekNumber: number
  homeScore: number
  awayScore: number
  homeGames: number
  awayGames: number
  notes: null
  homeTeam: { name: string }
  awayTeam: { name: string }
}
export interface DemoLeader { pick: DemoPick; kos: number; faints: number }

/** Four a side: the winner of a game takes 4 KOs, the loser 0 to 3, shared out by a fixed seed. */
function playSeason() {
  const rng = createRng(151)
  const tally = new Map(DEMO_TEAMS.flatMap(t => t.picks).map(pick => [pick.id, { pick, kos: 0, faints: 0 }]))
  const games: StandingsGame[] = []
  const matches = SERIES.flatMap((week, w) => week.map(([h, a, homeGames, awayGames], m): DemoMatch => {
    const [home, away] = [DEMO_TEAMS[h], DEMO_TEAMS[a]]
    const id = `w${w + 1}m${m + 1}`
    let [homeScore, awayScore] = [0, 0]
    // The deciding game is last, so the series winner always wins it.
    const homeWon = homeGames > awayGames
    const order = [...Array<boolean>(Math.min(homeGames, awayGames)).fill(!homeWon), ...Array<boolean>(Math.max(homeGames, awayGames)).fill(homeWon)]
    for (const won of order) {
      const loserKos = Math.floor(rng() * 4)
      const [homeKos, awayKos] = won ? [4, loserKos] : [loserKos, 4]
      homeScore += homeKos
      awayScore += awayKos
      games.push({ matchId: id, winnerTeamId: won ? home.id : away.id })
      for (const [team, kos, faints] of [[home, homeKos, awayKos], [away, awayKos, homeKos]] as const) {
        // Bring four, the higher-priced more often.
        const bring = [...team.picks].map((p, i) => ({ p, order: i * 0.12 + rng() })).sort((x, y) => x.order - y.order).slice(0, 4).map(x => x.p)
        for (let k = 0; k < kos; k++) tally.get(bring[Math.floor(rng() * rng() * 4)].id)!.kos++
        for (const p of bring.slice(4 - faints)) tally.get(p.id)!.faints++
      }
    }
    return {
      id, weekNumber: w + 1, status: 'completed', notes: null, homeGames, awayGames, homeScore, awayScore,
      homeTeamId: home.id, awayTeamId: away.id, homeTeam: { name: home.name }, awayTeam: { name: away.name },
      winnerTeamId: homeWon ? home.id : away.id,
    }
  }))
  const leaders = [...tally.values()].sort((x, y) => y.kos - x.kos || x.faints - y.faints || x.pick.name.localeCompare(y.pick.name))
  return { matches, games, leaders }
}

const season = playSeason()
export const DEMO_MATCHES: DemoMatch[] = season.matches
export const DEMO_GAMES: StandingsGame[] = season.games
export const DEMO_LEADERS: DemoLeader[] = season.leaders
export const DEMO_SCHEDULE = SERIES.map((_, w) => ({ weekNumber: w + 1, matches: DEMO_MATCHES.filter(m => m.weekNumber === w + 1) }))

export type DemoStanding = RankedRow<{ teamId: string; team: { name: string } }>
export const DEMO_STANDINGS: DemoStanding[] = rankStandings(
  DEMO_TEAMS.map(t => ({ teamId: t.id, team: { name: t.name } })), DEMO_MATCHES, DEMO_LEAGUE.tiebreak, DEMO_GAMES,
)

/** Top four, played out: the higher seed wins every series. */
function playPlayoffs(): Tournament {
  let bracket = lockBracket(seedPlayoffs(DEMO_LEAGUE.name, DEMO_STANDINGS.map(s => ({ id: s.row.teamId, name: s.row.team.name })), 4))
  const scores = [{ winner: 2, loser: 0 }, { winner: 2, loser: 1 }, { winner: 2, loser: 1 }]
  for (const { winner, loser } of scores) {
    const next = bracketRounds(bracket).flatMap(r => r.matches).find(m => m.status === 'pending' && m.participant1 && m.participant2)!
    const firstWins = next.participant1!.seed! < next.participant2!.seed!
    bracket = reportMatchResult(bracket, next.id, (firstWins ? next.participant1! : next.participant2!).id,
      firstWins ? { participant1: winner, participant2: loser } : { participant1: loser, participant2: winner })
  }
  return bracket
}
export const DEMO_BRACKET: Tournament = playPlayoffs()

const cardMon = (p: DemoPick) => ({ id: p.pokemonId, name: p.name })

/** Week 7: the demo team against last week's second place, with the records they met on. */
export function demoMatchupCard(): MatchupCard {
  const match = DEMO_MATCHES.find(m => m.weekNumber === DEMO_LEAGUE.weeks && m.homeTeamId === DEMO_MY_TEAM)!
  const before = computeTeamRecords(DEMO_TEAMS.map(t => t.id), DEMO_MATCHES.filter(m => m.weekNumber < match.weekNumber), DEMO_GAMES)
  const side = (id: string) => ({ name: demoTeam(id).name, record: seasonRecord(before.get(id)!), color: colorOf(id), mons: demoTeam(id).picks.map(cardMon) })
  return { kind: 'matchup', league: DEMO_LEAGUE.name, week: match.weekNumber, home: side(match.homeTeamId), away: side(match.awayTeamId) }
}

export function demoStandingsCard(): StandingsCard {
  return {
    kind: 'standings', league: DEMO_LEAGUE.name, week: DEMO_LEAGUE.weeks,
    teams: DEMO_STANDINGS.map(({ row, record }) => ({ name: row.team.name, record: seasonRecord(record), diff: record.koDiff, color: colorOf(row.teamId) })),
    leaders: DEMO_LEADERS.slice(0, 3).map(l => ({ ...cardMon(l.pick), team: demoTeam(l.pick.teamId).name, kos: l.kos, diff: l.kos - l.faints })),
  }
}

export const demoPlayoffCard = (): PlayoffCard => playoffCard(DEMO_LEAGUE.name, DEMO_BRACKET, null, colorOf)
