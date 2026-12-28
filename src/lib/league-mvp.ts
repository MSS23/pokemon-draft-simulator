/**
 * League MVP table (pure): every Pokemon's numbers over the league's completed matches, on the same
 * normalised game records as opponent scouting (src/lib/scouting.ts).
 *
 * - KOs = direct + passive; Deaths = times fainted; diff = KOs - Deaths.
 * - Games = games it was brought to or, without a bring list, seen scoring or fainting in.
 * - Bring % counts only games whose report has a bring list; null when the team has none.
 * - A result with no per-game report is one whole-series record: its KOs count, as one game.
 * - One row per Pokemon and team, so a traded Pokemon keeps its numbers with each coach.
 */
import { isPlayoffMatch } from '@/lib/league-standings'
import { isMegaName, isMegaStone } from '@/lib/mock-draft/bot-strategy'
import { aggregateScouting, scoutGames, type LegacyTotals, type ScoutMatchRow } from '@/lib/scouting'
import { formatPokemonName } from '@/utils/pokemon'

export interface MvpPick { name: string; pokemonId: string }
export interface MvpTeam { id: string; name: string }
export interface MvpSource { matches: ScoutMatchRow[]; legacy: LegacyTotals; picks: Map<string, MvpPick> }

export interface MvpRow {
  key: string
  pickId: string
  pokemonId: string
  /** Catalogue name; show it through formatPokemonName. */
  name: string
  teamId: string
  teamName: string
  kos: number
  passive: number
  deaths: number
  diff: number
  games: number
  /** Whole percent, or null when no report of this team has a bring list. */
  bringPct: number | null
  /** Drafted as a Mega, or a replay showed its Mega Stone. */
  mega: boolean
  captain: boolean
}

export type MvpSort = 'kos' | 'diff' | 'bring' | 'games'
export type MvpFilter = 'all' | 'mega' | 'captain'
export const MVP_SORTS: { value: MvpSort; label: string }[] = [
  { value: 'kos', label: 'KOs' }, { value: 'diff', label: 'K/D difference' },
  { value: 'bring', label: 'Bring %' }, { value: 'games', label: 'Games played' },
]
export const MVP_FILTERS: { value: MvpFilter; label: string }[] = [
  { value: 'all', label: 'All Pokémon' }, { value: 'mega', label: 'Megas' }, { value: 'captain', label: 'Tera Captains' },
]

/** One row per Pokemon that appeared in a completed match. `captains` = each team's own Tera Captain declaration. */
export function mvpRows({ matches, legacy, picks }: MvpSource, teams: readonly MvpTeam[], captains: Readonly<Record<string, { pickIds: string[] }>> = {}): MvpRow[] {
  return teams.flatMap(team => {
    const report = aggregateScouting(scoutGames(matches, team.id, legacy))
    const listed = report.games.filter(g => g.source === 'brought').length
    return report.mons.flatMap((m): MvpRow[] => {
      const pick = picks.get(m.key)
      if (!pick || (!m.games && !m.direct && !m.passive && !m.faints)) return []
      const kos = m.direct + m.passive
      return [{
        key: `${team.id}|${m.key}`, pickId: m.key, pokemonId: pick.pokemonId, name: pick.name, teamId: team.id, teamName: team.name,
        kos, passive: m.passive, deaths: m.faints, diff: kos - m.faints, games: m.games,
        bringPct: listed ? Math.round((m.broughtGames / listed) * 100) : null,
        mega: isMegaName(pick.name) || m.revealed.items.some(i => isMegaStone(i.value)),
        captain: captains[team.id]?.pickIds.includes(m.key) ?? false,
      }]
    })
  })
}

/** Most KOs in playoff matches only (ties as in rankMvp); null when no playoff report has a KO. */
export function playoffMvp(source: MvpSource, teams: readonly MvpTeam[]): MvpRow | null {
  const best = rankMvp(mvpRows({ ...source, matches: source.matches.filter(m => isPlayoffMatch(m.notes)) }, teams), 'kos')[0]
  return best?.kos ? best : null
}

const VALUE: Record<MvpSort, (r: MvpRow) => number> = {
  kos: r => r.kos, diff: r => r.diff, bring: r => r.bringPct ?? -1, games: r => r.games,
}

/** Filtered and sorted, best first. Ties: KOs, then difference, then fewer deaths, then name. */
export function rankMvp(rows: readonly MvpRow[], sort: MvpSort, filter: MvpFilter = 'all'): MvpRow[] {
  const by = VALUE[sort]
  return rows
    .filter(r => filter === 'all' || r[filter])
    .sort((a, b) => by(b) - by(a) || b.kos - a.kos || b.diff - a.diff || a.deaths - b.deaths
      || formatPokemonName(a.name).localeCompare(formatPokemonName(b.name)) || a.key.localeCompare(b.key))
}
