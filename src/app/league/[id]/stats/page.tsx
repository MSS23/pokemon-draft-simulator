'use client'

import { useState, useEffect, useMemo } from 'react'
import { useParams } from 'next/navigation'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
// Badge import removed - using PokemonStatusBadge instead
import { LeagueService } from '@/lib/league-service'
import { LeagueStatsService, type LeaguePokemonStat } from '@/lib/league-stats-service'
import { PokemonStatusBadge } from '@/components/league/PokemonStatusBadge'
import { LoadingScreen } from '@/components/ui/loading-states'
import { ArrowUpDown, Trophy, Skull, Target, Crown } from 'lucide-react'
import { formatPokemonName } from '@/utils/pokemon'
import { LeagueLoadError } from '@/components/league/LeagueLoadError'
import { LeagueNav } from '@/components/league/LeagueNav'
import type { League, Team } from '@/types'
import { buildTeamColorMap } from '@/utils/team-colors'
import { PokemonSprite } from '@/components/ui/pokemon-sprite'
import { createLogger } from '@/lib/logger'
import { useAuth } from '@/contexts/AuthContext'
import { useLeaveUnreadableLeague } from '@/hooks/useLeaveUnreadableLeague'
import { UserSessionService } from '@/lib/user-session'

const log = createLogger('StatsPage')

type SortKey = 'pokemonName' | 'teamName' | 'cost' | 'matchesPlayed' | 'matchesWon' | 'matchesLost' | 'totalKOs' | 'totalDeaths' | 'kdRatio' | 'winRate'
type FilterMode = 'all' | 'alive' | 'dead'

export default function StatsPage() {
  const params = useParams()
  const leaveUnreadable = useLeaveUnreadableLeague()
  const leagueId = params.id as string

  const [league, setLeague] = useState<(League & { teams: Team[] }) | null>(null)
  const [stats, setStats] = useState<LeaguePokemonStat[]>([])
  const [sortKey, setSortKey] = useState<SortKey>('totalKOs')
  const [sortAsc, setSortAsc] = useState(false)
  const [filter, setFilter] = useState<FilterMode>('all')
  const [teamFilter, setTeamFilter] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [userTeamId, setUserTeamId] = useState<string | null>(null)

  const { user } = useAuth()

  // Identify user's team
  useEffect(() => {
    const identify = async () => {
      let userId = user?.id
      if (!userId) {
        try {
          const session = await UserSessionService.getOrCreateSession()
          userId = session.userId
        } catch { return }
      }
      if (!userId || !league) return
      const myTeam = league.teams.find(t => t.ownerId === userId)
      setUserTeamId(myTeam?.id || null)
    }
    void identify()
  }, [user?.id, league])

  const loadData = async () => {
    setError(null)
    setIsLoading(true)
    try {
      const [leagueData, statsData] = await Promise.all([
        LeagueService.getLeague(leagueId),
        LeagueStatsService.getLeaguePokemonStats(leagueId),
      ])

      if (!leagueData) { leaveUnreadable(); return }
      setLeague(leagueData)
      setStats(statsData)
    } catch (err) {
      log.error('Failed to load stats:', err)
      setError('Failed to load stats')
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    loadData()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leagueId])

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortAsc(!sortAsc)
    } else {
      setSortKey(key)
      setSortAsc(false)
    }
  }

  const teamColorMap = useMemo(() => {
    if (!league) return new Map()
    return buildTeamColorMap(league.teams.map(t => t.id))
  }, [league])

  const filteredStats = useMemo(() => {
    let filtered = stats

    if (filter === 'alive') filtered = filtered.filter(s => s.status === 'alive')
    else if (filter === 'dead') filtered = filtered.filter(s => s.status === 'dead')

    if (teamFilter) filtered = filtered.filter(s => s.teamId === teamFilter)

    return [...filtered].sort((a, b) => {
      const aVal = a[sortKey]
      const bVal = b[sortKey]
      if (typeof aVal === 'string' && typeof bVal === 'string') {
        return sortAsc ? aVal.localeCompare(bVal) : bVal.localeCompare(aVal)
      }
      return sortAsc ? (aVal as number) - (bVal as number) : (bVal as number) - (aVal as number)
    })
  }, [stats, sortKey, sortAsc, filter, teamFilter])

  // MVP calculations
  const mvpKO = useMemo(() => {
    if (stats.length === 0) return null
    return stats.reduce((best, s) => s.totalKOs > best.totalKOs ? s : best, stats[0])
  }, [stats])

  const mvpWinRate = useMemo(() => {
    const eligible = stats.filter(s => s.matchesPlayed >= 3)
    if (eligible.length === 0) return null
    return eligible.reduce((best, s) => s.winRate > best.winRate ? s : best, eligible[0])
  }, [stats])

  if (isLoading) return <LoadingScreen title="Loading Stats..." description="Crunching season numbers." />
  if (error) return <><h1 className="sr-only">Stats</h1><LeagueLoadError leagueId={leagueId} message={error} retry={loadData} /></>
  if (!league) return null

  const SortHeader = ({ label, field, className = '' }: { label: string; field: SortKey; className?: string }) => (
    <button
      className={`flex items-center gap-1 max-sm:min-h-11 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors ${className}`}
      onClick={() => handleSort(field)}
    >
      {label}
      {sortKey === field && (
        <ArrowUpDown className="h-3 w-3" />
      )}
    </button>
  )

  return (
    <div className="min-h-screen bg-background">
      <LeagueNav
        settings={league?.settings}
        leagueName={league.name}
        currentWeek={league.currentWeek}
        totalWeeks={league.totalWeeks}
        teamCount={league.teams?.length}
        myTeamId={userTeamId}
      />
      <div className="page-wide">
        <h2 className="section-heading">Season leaders</h2>
        <p className="my-3 text-sm text-muted-foreground">Kills are credited knockouts. Faints count every time a Pokémon went down.
          {league.settings && 'seriesTotals' in league.settings && ' Includes imported series. Recording KOs for a series replaces its sheet totals. Appearance and win rates use app records only.'}
        </p>
        <div className="grid gap-3 mb-4 sm:grid-cols-3">
          {(['totalKOs','totalDeaths','kdRatio'] as const).map((key,i) => {
            const top = [...stats].filter(p => p[key] > 0).sort((a,b) => b[key]-a[key])
            const ties = top.filter(p => p[key] === top[0]?.[key])
            return <button key={key} onClick={() => { setFilter('all'); setTeamFilter(null); setSortKey(key); setSortAsc(false) }} className="text-left rounded-xl border p-4 bg-card hover:border-primary">
              <span className="block text-sm text-muted-foreground">{['Most kills','Most faints','Best K/D'][i]} →</span>
              <strong className="block text-xl tabular-nums">{top.length ? (i === 2 ? top[0][key].toFixed(2) : top[0][key]) : '—'}</strong>
              <span className="text-sm">{ties.length ? ties.slice(0,2).map(t => formatPokemonName(t.pokemonName)).join(' · ') + (ties.length > 2 ? ' +' + (ties.length-2) : '') : 'No entries yet'}</span>
            </button>
          })}
        </div>
        <p className="mb-4 text-xs text-muted-foreground">K/D divides kills by faints, using one as the minimum divisor.</p>
        {/* MVP Highlights */}
        {(mvpKO || mvpWinRate) && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-6">
            {mvpWinRate && mvpWinRate.winRate > 0 && (
              <Card className="border-green-500/50 dark:border-green-500/30">
                <CardContent className="pt-4 flex items-center gap-3">
                  <PokemonSprite
                    pokemonId={mvpWinRate.pokemonId}
                    pokemonName={mvpWinRate.pokemonName}
                    className="w-12 h-12 object-contain"
                    lazy={false}
                  />
                  <div className="flex-1 min-w-0 break-words">
                    <div className="flex items-center gap-2">
                      <Trophy className="h-4 w-4 text-green-500" />
                      <span className="text-xs font-medium text-green-700 dark:text-green-400">Best Win Rate</span>
                    </div>
                    <div className="font-bold">{formatPokemonName(mvpWinRate.pokemonName)}</div>
                    <div className="text-xs text-muted-foreground">
                      {mvpWinRate.teamName} &middot; {(mvpWinRate.winRate * 100).toFixed(0)}% ({mvpWinRate.matchesWon}W-{mvpWinRate.matchesLost}L)
                    </div>
                    <p className="text-[10px] text-muted-foreground mt-0.5">(min. 3 matches)</p>
                  </div>
                </CardContent>
              </Card>
            )}
          </div>
        )}

        {/* Filters */}
        <div className="flex flex-wrap gap-2 mb-4">
          <div className="flex gap-1 max-sm:w-full">
            {(['all', 'alive', 'dead'] as FilterMode[]).map(f => (
              <Button
                key={f}
                variant={filter === f ? 'default' : 'outline'}
                size="sm"
                aria-pressed={filter === f}
                className="max-sm:min-h-11 max-sm:flex-1"
                onClick={() => setFilter(f)}
              >
                {f === 'all' ? 'All' : f === 'alive' ? 'Alive' : 'Dead'}
              </Button>
            ))}
          </div>
          <select
            className="sm:hidden w-full min-w-0 h-11 rounded-md border border-input bg-background px-3 text-base"
            aria-label="Filter by team"
            value={teamFilter ?? ''}
            onChange={event => setTeamFilter(event.target.value || null)}
          >
            <option value="">All Teams</option>
            {league.teams.map(team => <option key={team.id} value={team.id}>{team.name}</option>)}
          </select>
          <div className="hidden sm:flex gap-1 flex-wrap">
            <Button
              variant={teamFilter === null ? 'default' : 'outline'}
              size="sm"
              onClick={() => setTeamFilter(null)}
            >
              All Teams
            </Button>
            {league.teams.map(team => {
              const colors = teamColorMap.get(team.id)
              return (
                <Button
                  key={team.id}
                  variant={teamFilter === team.id ? 'default' : 'outline'}
                  size="sm"
                  onClick={() => setTeamFilter(team.id)}
                  className={teamFilter !== team.id ? colors?.bg : ''}
                >
                  {team.name}
                </Button>
              )
            })}
          </div>
        </div>

        {/* Stats Table */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base flex items-center gap-2">
              <Target className="h-4 w-4" />
              Pokemon Stats ({filteredStats.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="max-sm:px-2">
            <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Season statistics">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/50">
                    <th className="text-left py-2 pr-2 max-sm:sticky max-sm:left-0 max-sm:bg-muted">
                      <SortHeader label="Pokemon" field="pokemonName" />
                    </th>
                    <th className="text-left py-2 px-2 hidden sm:table-cell">
                      <SortHeader label="Team" field="teamName" />
                    </th>
                    <th className="text-right py-2 px-2">
                      <SortHeader label="Cost" field="cost" className="justify-end" />
                    </th>
                    <th className="text-right py-2 px-2 hidden md:table-cell">
                      <SortHeader label="GP" field="matchesPlayed" className="justify-end" />
                    </th>
                    <th className="text-right py-2 px-2 hidden md:table-cell">
                      <SortHeader label="W" field="matchesWon" className="justify-end" />
                    </th>
                    <th className="text-right py-2 px-2 hidden md:table-cell">
                      <SortHeader label="L" field="matchesLost" className="justify-end" />
                    </th>
                    <th className="text-right py-2 px-2">
                      <SortHeader label="KOs" field="totalKOs" className="justify-end" />
                    </th>
                    <th className="text-right py-2 px-2">
                      <SortHeader label="Deaths" field="totalDeaths" className="justify-end" />
                    </th>
                    <th className="text-right py-2 px-2 hidden sm:table-cell">
                      <SortHeader label="KD" field="kdRatio" className="justify-end" />
                    </th>
                    <th className="text-right py-2 px-2">
                      <SortHeader label="Win%" field="winRate" className="justify-end" />
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filteredStats.map((stat) => {
                    const colors = teamColorMap.get(stat.teamId)
                    const isMvpKO = mvpKO?.totalKOs === stat.totalKOs && stat.totalKOs > 0
                    const isMvpWR = mvpWinRate?.pickId === stat.pickId && stat.winRate > 0

                    return (
                      <tr key={stat.pickId} className={`border-b last:border-0 hover:bg-muted/50 ${stat.status === 'dead' ? 'opacity-60' : ''}`}>
                        <td className="py-2 pr-2 max-sm:sticky max-sm:left-0 max-sm:bg-card">
                          <div className="flex items-center gap-2 max-sm:grid max-sm:grid-cols-[2rem_1fr] max-sm:w-36 max-sm:[overflow-wrap:anywhere]">
                            <PokemonSprite
                              pokemonId={stat.pokemonId}
                              pokemonName={stat.pokemonName}
                              className="w-8 h-8 object-contain shrink-0"
                            />
                            <div>
                              <div className="font-medium flex items-center gap-1">
                                {formatPokemonName(stat.pokemonName)}
                                {isMvpKO && <Crown className="h-3 w-3 text-yellow-500" />}
                                {isMvpWR && <Trophy className="h-3 w-3 text-green-500" />}
                              </div>
                              <div className="sm:hidden text-xs text-muted-foreground">{stat.teamName}</div>
                            </div>
                            <div className="max-sm:col-span-2">{stat.dropped
                              ? <span className="text-xs text-muted-foreground">No longer on this team</span>
                              : <PokemonStatusBadge status={stat.status} size="sm" />}</div>
                          </div>
                        </td>
                        <td className="py-2 px-2 hidden sm:table-cell">
                          <span className={`text-xs px-1.5 py-0.5 rounded ${colors?.badge || ''}`}>
                            {stat.teamName}
                          </span>
                        </td>
                        <td className="py-2 px-2 text-right tabular-nums">{stat.cost.toLocaleString()}</td>
                        <td className="py-2 px-2 text-right tabular-nums hidden md:table-cell">{stat.matchesPlayed}</td>
                        <td className="py-2 px-2 text-right tabular-nums hidden md:table-cell">{stat.matchesWon}</td>
                        <td className="py-2 px-2 text-right tabular-nums hidden md:table-cell">{stat.matchesLost}</td>
                        <td className="py-2 px-2 text-right tabular-nums font-medium">{stat.totalKOs}</td>
                        <td className="py-2 px-2 text-right tabular-nums">
                          {stat.totalDeaths}
                          {stat.status === 'dead' && <Skull className="inline h-3 w-3 ml-1 text-red-500" />}
                        </td>
                        <td className="py-2 px-2 text-right tabular-nums hidden sm:table-cell">
                          {stat.kdRatio.toFixed(1)}
                        </td>
                        <td className="py-2 px-2 text-right tabular-nums">
                          {stat.matchesPlayed >= 3 ? `${(stat.winRate * 100).toFixed(0)}%` : stat.matchesPlayed > 0 ? 'N/A' : '-'}
                        </td>
                      </tr>
                    )
                  })}
                  {filteredStats.length === 0 && (
                    <tr>
                      <td colSpan={10} className="text-center py-8 text-muted-foreground">
                        No Pokemon stats available yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
