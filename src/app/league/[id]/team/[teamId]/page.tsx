'use client'

/**
 * Team Detail Page with AI Analysis
 *
 * Comprehensive team view with:
 * - Roster with Pokemon stats
 * - Advanced team statistics
 * - AI-powered analysis
 * - Matchup predictions
 * - Form indicators
 */

import { useState, useEffect, useCallback, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { reportedSeries } from '@/lib/league-standings'
import { LeagueNav } from '@/components/league/LeagueNav'
import { NearScreen } from '@/components/league/NearScreen'
import { LoadingLine } from '@/components/team-hq/ui'
import { TeamBrings, type Fixture } from '@/components/league/TeamBrings'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { LeagueService, mapTeamRowFull } from '@/lib/league-service'
import { LeagueStatsService, teamForm } from '@/lib/league-stats-service'
import { MatchKOService } from '@/lib/match-ko-service'
import { LoadingScreen } from '@/components/ui/loading-states'
import { useAuth } from '@/contexts/AuthContext'
import { useViewerId } from '@/hooks/useViewerId'
// UserSessionService used for guest ID fallback
import { SlantedRoster } from '@/components/pokemon/SlantedTypePanel'
import { useRosterNotes } from '@/components/draft/hq/useRosterNotes'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { matchupNotesKey, sanitizeNotes } from '@/lib/prep/matchup-doc'
import { buildItems, matchMon } from '@/lib/prep/build-items'
import { pickPrice } from '@/lib/trade-rules'
import {
  ArrowLeft,
  TrendingUp,
  TrendingDown,
  Shield,
  Swords,
  Zap,
  Target,
  Activity,
  Brain,
  Lock,
  ClipboardPaste,
  Hammer,
  NotebookPen,
} from 'lucide-react'
import type { TeamFormIndicator } from '@/lib/league-stats-service'
import type { Pick, Team } from '@/types'
import { createLogger } from '@/lib/logger'
import { friendlyError } from '@/lib/friendly-error'
import dynamic from 'next/dynamic'
import { loadFailed } from '@/components/ui/load-failed'
import { PokePasteImport } from '@/components/league/PokePasteImport'
import { ownerSetsKey, usePrepState } from '@/components/prep/usePrepState'
import { TeraCaptainsCard } from '@/components/league/TeraCaptainsCard'
import { PokePasteExport } from '@/components/pokemon/PokePasteExport'
import { formatSpread, type PokemonSet } from '@/lib/pokepaste-parser'

const log = createLogger('LeagueTeamPage')

type ViewerRole = 'owner' | 'opponent' | 'spectator'

const TeamIdentityModal = dynamic(() => import('@/components/league/TeamIdentityModal').then(m => m.TeamIdentityModal, loadFailed), { ssr: false })
const SpreadConverter = dynamic(() => import('@/components/prep/build/SpreadConverter').then(m => m.SpreadConverter, loadFailed))

export default function TeamDetailPage() {
  const params = useParams()
  const router = useRouter()
  const leagueId = params.id as string
  const teamId = params.teamId as string
  const { user: authUser } = useAuth()
  const viewerId = useViewerId()

  const [team, setTeam] = useState<Team | null>(null)
  const [picks, setPicks] = useState<Pick[]>([])
  const [record, setRecord] = useState({ wins: 0, losses: 0, draws: 0 })
  const [statusByPick, setStatusByPick] = useState<Map<string | null, string>>(new Map())
  const [tab, setTab] = useState('roster')
  const [form, setForm] = useState<TeamFormIndicator | null>(null)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [analysis, setAnalysis] = useState<any>(null)
  const [pokemonKOStats, setPokemonKOStats] = useState<Map<string | null, { kills: number; deaths: number; matchesPlayed: number }>>(new Map())
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [isAnalyzing, setIsAnalyzing] = useState(false)
  const [league, setLeague] = useState<Awaited<ReturnType<typeof LeagueService.getLeague>>>(null)
  const viewerRole: ViewerRole = !authUser || !team ? 'spectator'
    : team.ownerId === authUser.id ? 'owner'
    : league?.teams.some(t => t.ownerId === authUser.id) ? 'opponent' : 'spectator'
  const [identityModalOpen, setIdentityModalOpen] = useState(false)

  // Owner only: saved where Matchup Prep reads pasted sets, so an import survives a reload and seeds Build.
  const [importedSets, setImportedSets] = usePrepState<PokemonSet[]>(
    ownerSetsKey(leagueId, teamId, viewerRole === 'owner' ? authUser?.id : null), [])

  const [fixtures, setFixtures] = useState<Fixture[]>([])
  // My next open match decides which of my builds the roster shows. All of this is my own private prep.
  const [nextMatch, setNextMatch] = useState<Fixture | null>(null)
  const isOwner = viewerRole === 'owner'
  // Only the owner's Stats tab shows these, so they are read when it opens.
  const { data: stats, isError: statsFailed, refetch: readStats } = useQuery({
    queryKey: ['team-stats', teamId], queryFn: () => LeagueStatsService.getAdvancedTeamStats(teamId), enabled: isOwner && tab === 'stats', staleTime: 0,
  })
  const prepStore = isOwner && authUser ? `prep:${leagueId}:${authUser.id}` : null
  const [rawBuild] = usePrepState<unknown>(prepStore && nextMatch && `${prepStore}:build:${teamId}:${nextMatch.opponentId}`, null)
  const [rawNotes] = usePrepState<unknown>(nextMatch && matchupNotesKey(prepStore, teamId, nextMatch.opponentId), null)
  const { notes: draftNotes } = useRosterNotes(isOwner && team ? `teamhq:${team.draftId}:${teamId}` : null)
  const [matchHistory, setMatchHistory] = useState<Array<{
    matchId: string
    weekNumber: number
    opponentId: string
    opponentName: string
    games: string | null
    myScore: number
    theirScore: number
    result: 'W' | 'L' | 'D'
  }>>([])

  const loadTeamData = useCallback(async () => {
    try {
      setIsLoading(true)
      setError(null)

      const { supabase } = await import('@/lib/supabase')
      if (!supabase) throw new Error('Supabase not available')

      const readPicks = async () => {
        const { data, error } = await supabase
          .from('picks')
          .select('*')
          .eq('team_id', teamId)
          .order('pick_order', { ascending: true })
        if (error) throw new Error('Could not load the roster.')
        return (data || []).map((p): Pick => ({
          id: p.id,
          draftId: p.draft_id,
          teamId: p.team_id,
          pokemonId: p.pokemon_id,
          pokemonName: p.pokemon_name,
          cost: p.cost,
          tierName: p.tier_name,
          pickOrder: p.pick_order,
          round: p.round,
          createdAt: p.created_at,
        }))
      }
      const picksRead = readPicks()
      const pickIds = picksRead.then(roster => roster.map(p => p.id))
      const readTeam = async (league: Promise<{ teams: Team[] } | null>) => {
        const listed = (await league)?.teams.find(t => t.id === teamId)
        if (listed) return listed
        // The league could not be read, or this team is from the other conference.
        const { data, error } = await supabase.from('teams').select('*').eq('id', teamId).single()
        if (error) throw error.code === 'PGRST116' ? new Error('Team not found') : error
        return mapTeamRowFull(data as Parameters<typeof mapTeamRowFull>[0])
      }
      const readRecord = async () => {
        // A team can have a row in more than one league: the latest one counts.
        const { data, error } = await supabase.from('standings').select('wins, losses, draws').eq('team_id', teamId)
          .order('updated_at', { ascending: false }).limit(1).maybeSingle()
        if (error) throw new Error('Could not load the team stats.')
        return { wins: data?.wins ?? 0, losses: data?.losses ?? 0, draws: data?.draws ?? 0 }
      }
      const readMatches = async () => {
        const { data, error } = await supabase
          .from('matches')
          .select('id, week_number, status, home_team_id, away_team_id, home_score, away_score, winner_team_id, notes')
          .or(`home_team_id.eq.${teamId},away_team_id.eq.${teamId}`)
          .eq('league_id', leagueId)
          .order('week_number', { ascending: false })
        if (error) throw new Error('Could not load the matches.')
        return data ?? []
      }

      // Header, tabs, opponent names and "Opponent": the page still works without it.
      const leagueRead = LeagueService.getLeague(leagueId).catch(err => { log.error('Failed to load the league header:', err); return null })
      // All at once. Only the league and the faint counts can fail without an error page.
      const rest = Promise.all([
        picksRead,
        readRecord(),
        pickIds.then(ids => MatchKOService.getPickStatuses(leagueId, ids)),
        pickIds.then(ids => MatchKOService.getDeathCounts(leagueId, ids)).catch(err => { log.warn('Failed to load faint counts:', err); return null }),
        readMatches(),
        leagueRead,
      ])
      void rest.catch(() => {}) // "no such team" has its say first
      const teamData = await readTeam(leagueRead)
      const [roster, standing, statuses, deathCounts, matchRows, leagueData] = await rest

      // A cross-conference opponent is not in this league's team list.
      const names = new Map((leagueData?.teams ?? []).map(t => [t.id, t.name]))
      const opponentOf = (m: typeof matchRows[number]) => (m.home_team_id === teamId ? m.away_team_id : m.home_team_id)
      const unnamed = [...new Set(matchRows.map(opponentOf))].filter(id => !names.has(id))
      if (unnamed.length > 0) {
        const { data: others, error } = await supabase.from('teams').select('id, name').in('id', unnamed)
        if (error) throw new Error('Could not load the matches.')
        for (const t of others ?? []) names.set(t.id, t.name)
      }
      const toFixture = (m: typeof matchRows[number]): Fixture => ({
        matchId: m.id, weekNumber: m.week_number, opponentId: opponentOf(m), opponentName: names.get(opponentOf(m)) || 'Unknown',
      })
      // Latest week first, so the last open one is next.
      const next = matchRows.filter(m => m.status === 'scheduled' || m.status === 'in_progress').at(-1)

      setTeam(teamData)
      setLeague(leagueData)
      setPicks(roster)
      setRecord(standing)
      setStatusByPick(new Map(statuses.map(s => [s.pickId, s.status])))
      // Without the faints no panel claims a count.
      setPokemonKOStats(new Map(deathCounts ? statuses.map(s => [s.pickId, { kills: s.totalKos, deaths: deathCounts.get(s.pickId ?? '') ?? 0, matchesPlayed: s.matchesPlayed }]) : []))
      setFixtures(matchRows.filter(m => m.status !== 'cancelled').map(toFixture))
      setNextMatch(next ? toFixture(next) : null)
      setMatchHistory([])

      // The History tab: nothing on the first screen waits for it.
      const completed = matchRows.filter(m => m.status === 'completed')
      setForm(teamForm(teamId, teamData.name, completed))
      LeagueService.addGameWins(completed.map(m => ({ id: m.id, notes: m.notes, status: m.status,
        homeTeamId: m.home_team_id, awayTeamId: m.away_team_id,
        winnerTeamId: m.winner_team_id, homeScore: m.home_score, awayScore: m.away_score })))
        .then(scored => setMatchHistory(completed.map((m, i) => {
          const isHome = m.home_team_id === teamId
          const series = reportedSeries(scored[i])
          const games = series ? (isHome ? series : [...series].reverse()).join('–') : null
          const myScore = (isHome ? m.home_score : m.away_score) ?? 0
          const theirScore = (isHome ? m.away_score : m.home_score) ?? 0
          const result = m.winner_team_id === null ? 'D' : m.winner_team_id === teamId ? 'W' : 'L'
          return { ...toFixture(m), games, myScore, theirScore, result }
        })))
        .catch(err => log.warn('Failed to load match history:', err))
    } catch (err) {
      log.error('Error loading team data:', err)
      setError(friendlyError(err, 'Failed to load team'))
    } finally {
      setIsLoading(false)
    }
  }, [teamId, leagueId])

  useEffect(() => {
    loadTeamData()
  }, [loadTeamData])

  // The server checks who may ask.
  const handleAnalyzeTeam = async () => {
    try {
      setIsAnalyzing(true)

      // Call API route with auth check
      const response = await fetch('/api/ai/analyze-team', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ teamId, leagueId })
      })

      if (!response.ok) {
        const error = await response.json()
        throw new Error(error.error || 'Failed to analyze team')
      }

      const analysisData = await response.json()
      setAnalysis(analysisData)
    } catch (err) {
      log.error('Error analyzing team:', err)
      toast.error(friendlyError(err, 'Failed to analyze team'))
    } finally {
      setIsAnalyzing(false)
    }
  }

  // Map imported sets to team Pokemon by name
  const importedSetsMap = useMemo(() => {
    const map = new Map<string, PokemonSet>()
    for (const set of importedSets) {
      map.set(set.name.toLowerCase(), set)
    }
    return map
  }, [importedSets])

  // Item and note of each of my Pokemon: the build for my next match first, then my pasted sets.
  const mine = useMemo(() => {
    const built = buildItems(rawBuild)
    const names = picks.map(p => ({ id: p.id, name: p.pokemonName.toLowerCase() }))
    const pasted = new Map(importedSets.map(set => [matchMon(set.name, names)?.id, set.item]))
    const matchNotes = sanitizeNotes(rawNotes).mons
    return new Map(picks.map(p => [p.id, {
      item: built.get(p.id) || pasted.get(p.id) || '',
      noted: !!(matchNotes[p.id]?.trim() || draftNotes[p.pokemonId]?.text?.trim()),
    }]))
  }, [rawBuild, rawNotes, draftNotes, importedSets, picks])

  if (isLoading) {
    return (
      <LoadingScreen
        title="Loading Team..."
        description="Fetching team data and statistics."
      />
    )
  }

  if (error || !team) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Card className="max-w-md">
          <CardHeader>
            <CardTitle><h1>Could not open this team</h1></CardTitle>
            <CardDescription>{error || 'Team not found'}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {error !== 'Team not found' && <Button onClick={() => void loadTeamData()} className="w-full">Try again</Button>}
            <Button variant="outline" onClick={() => router.push(`/league/${leagueId}`)} className="w-full">
              <ArrowLeft className="h-4 w-4 mr-2" />
              Back to League
            </Button>
          </CardContent>
        </Card>
      </div>
    )
  }

  const getFormColor = (formType: string) => {
    if (formType === 'hot') return 'text-red-700 dark:text-red-400'
    if (formType === 'cold') return 'text-blue-700 dark:text-blue-400'
    return 'text-muted-foreground'
  }

  // A free agent claimed mid-season has no status row yet and is alive.
  const inState = (state: string) => picks.filter(p => (statusByPick.get(p.id) ?? 'alive') === state).length
  const buildHref = `/league/${leagueId}/prep?tab=build&team=${teamId}${nextMatch ? `&opponent=${nextMatch.opponentId}` : ''}`
  const exportProps = {
    teamName: team.name,
    pokemon: picks.map(p => ({ name: p.pokemonName, pokemonId: p.pokemonId })),
    sets: importedSets.length > 0 ? importedSets : undefined,
  }
  // The one place for pastes on this page: copy, import, convert, and the saved sets.
  const pokepaste = (
    <Dialog>
      <DialogTrigger asChild><Button variant="outline"><ClipboardPaste aria-hidden className="mr-2 h-4 w-4" />Import / copy Pokepaste</Button></DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Import / copy Pokepaste</DialogTitle>
          <DialogDescription>Saved privately. Matchup Prep and Build use these sets.</DialogDescription>
        </DialogHeader>
        <div className="min-w-0 space-y-4">
          <PokePasteExport embedded {...exportProps} />
          <PokePasteImport embedded onImport={sets => setImportedSets(sets)} existingPokemonNames={picks.map(p => p.pokemonName)} />
          <SpreadConverter initial={{}} unit="ev" />
          {importedSets.length > 0 && (
            <div className="pt-4 border-t space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold">Imported Sets ({importedSets.length})</h3>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setImportedSets([])}
                  className="h-11 sm:h-7 text-xs text-muted-foreground"
                >
                  Clear
                </Button>
              </div>
              <div className="grid gap-2">
                {picks.map(pick => {
                  const set = importedSetsMap.get(pick.pokemonName.toLowerCase())
                  if (!set) return null
                  return (
                    <div key={pick.id} className="p-3 rounded-lg bg-muted/50 border text-xs">
                      <div className="flex items-center gap-2 mb-1.5 flex-wrap">
                        <span className="font-semibold text-sm">{pick.pokemonName}</span>
                        {set.item && (
                          <Badge variant="outline" className="text-[10px] h-4">
                            {set.item}
                          </Badge>
                        )}
                        {set.teraType && (
                          <Badge variant="secondary" className="text-[10px] h-4">
                            Tera: {set.teraType}
                          </Badge>
                        )}
                      </div>
                      <div className="text-muted-foreground space-y-0.5">
                        {set.ability && <div>Ability: {set.ability}</div>}
                        {Object.keys(set.evs).length > 0 && (
                          <div>{formatSpread(set)}</div>
                        )}
                        {set.nature && <div>{set.nature} Nature</div>}
                        {set.moves.length > 0 && (
                          <div className="flex flex-wrap gap-1 mt-1">
                            {set.moves.map((m, j) => (
                              <Badge key={j} variant="secondary" className="text-[10px] h-4">
                                {m}
                              </Badge>
                            ))}
                          </div>
                        )}
                      </div>
                      <SpreadConverter initial={set.evs} unit={set.statSystem ?? 'ev'}
                        onApply={(evs, unit) => setImportedSets(prev => prev.map(entry => entry === set
                          ? { ...entry, evs: evs as Record<string, number>, statSystem: unit === 'sp' ? 'sp' : undefined }
                          : entry))} />
                    </div>
                  )
                })}
                {/* Show unmatched imported sets */}
                {importedSets
                  .filter(set => !picks.some(p => p.pokemonName.toLowerCase() === set.name.toLowerCase()))
                  .map((set, i) => (
                    <div key={`unmatched-${i}`} className="p-3 rounded-lg bg-muted/30 border border-dashed text-xs opacity-70">
                      <div className="flex items-center gap-2 mb-1.5 flex-wrap">
                        <span className="font-semibold text-sm">{set.name}</span>
                        <Badge variant="outline" className="text-[10px] h-4 text-amber-700 border-amber-300 dark:text-amber-400 dark:border-amber-700">
                          Not on team
                        </Badge>
                        {set.item && (
                          <Badge variant="outline" className="text-[10px] h-4">
                            {set.item}
                          </Badge>
                        )}
                      </div>
                      <div className="text-muted-foreground space-y-0.5">
                        {set.ability && <div>Ability: {set.ability}</div>}
                        {set.moves.length > 0 && (
                          <div className="flex flex-wrap gap-1 mt-1">
                            {set.moves.map((m, j) => (
                              <Badge key={j} variant="secondary" className="text-[10px] h-4">
                                {m}
                              </Badge>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )

  return (
    <div className="min-h-screen bg-background pokemon-bg transition-colors duration-500">
      {league && (
        <LeagueNav settings={league.settings} draftId={league.draftId} leagueName={league.name} currentWeek={league.currentWeek} totalWeeks={league.totalWeeks}
          teamCount={league.teams.length} myTeamId={league.teams.find(t => !!viewerId && t.ownerId === viewerId)?.id} />
      )}
      {!league && <h1 className="sr-only">{team.name}</h1>}
      <div className="page-wide">
        {/* Header */}
        <div className="flex items-center gap-3 mb-6">
          {/* Team logo */}
          {team.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={team.logoUrl}
              alt={`${team.name} logo`}
              className="h-12 w-12 rounded-lg object-contain border border-border bg-muted/40 shrink-0"
              onError={(e) => { e.currentTarget.style.display = 'none' }}
            />
          ) : null}
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="page-title break-words sm:truncate">{team.name}</h2>
              {team.abbreviation && (
                <Badge variant="outline" className="font-mono text-xs">
                  {team.abbreviation}
                </Badge>
              )}
              {team.divisionName && (
                <Badge variant="secondary" className="text-xs">
                  {team.divisionName}
                </Badge>
              )}
            </div>
            <p className="text-sm text-muted-foreground truncate">
              {record.wins}-{record.losses}-{record.draws} &middot; {viewerRole === 'owner' ? 'Your team' : viewerRole === 'opponent' ? 'Opponent' : 'Spectator view'}
              {team.coachDisplayName && <> &middot; Coach: {team.coachDisplayName}</>}
              {team.discordHandle && <> &middot; @{team.discordHandle}</>}
            </p>
          </div>
          {viewerRole === 'owner' && (
            <Button
              variant="outline"
              size="sm"
              className="shrink-0"
              onClick={() => setIdentityModalOpen(true)}
            >
              Edit team
            </Button>
          )}
        </div>


        {/* Detailed Stats Tabs */}
        <Tabs value={tab} onValueChange={setTab} className="space-y-4">
          <TabsList className={`grid w-full h-auto max-sm:[&>button]:min-h-11 max-sm:[&>button]:px-1 ${viewerRole === 'owner' ? 'grid-cols-3' : 'grid-cols-2'}`}>
            <TabsTrigger value="roster">Roster</TabsTrigger>
            {viewerRole === 'owner' && (
              <TabsTrigger value="stats"><span className="hidden sm:inline">Advanced&nbsp;</span>Stats</TabsTrigger>
            )}
            <TabsTrigger value="history"><span className="hidden sm:inline">Match&nbsp;</span>History</TabsTrigger>
          </TabsList>

          {/* Roster Tab */}
          <TabsContent value="roster" className="space-y-4">
            <section aria-labelledby="roster-title" className="overflow-hidden rounded-xl border bg-card">
              <div className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="min-w-0">
                  <h3 id="roster-title" className="section-heading">{isOwner ? 'My roster' : 'Full roster'}</h3>
                  <p className="text-sm text-muted-foreground">
                    {inState('alive')} active • {inState('fainted')} fainted • {inState('dead')} dead
                  </p>
                </div>
                <div className="flex flex-wrap gap-2 [&_a]:min-h-11 [&_button]:min-h-11 max-sm:w-full max-sm:[&>*]:flex-1">
                  {isOwner ? <>
                    <Button asChild><Link href={buildHref}><Hammer aria-hidden className="mr-2 h-4 w-4" />Build my team</Link></Button>
                    {pokepaste}
                  </> : <PokePasteExport {...exportProps} />}
                </div>
              </div>
              {picks.length === 0 ? <p className="px-4 pb-4 text-sm text-muted-foreground">No Pokémon drafted yet.</p> : (
                <SlantedRoster label={`${team.name} roster`} mons={picks.map(pick => {
                  const ko = pokemonKOStats.get(pick.id)
                  const own = isOwner ? mine.get(pick.id) : undefined
                  return {
                    id: pick.id, pokemonId: pick.pokemonId, pokemonName: pick.pokemonName,
                    meta: <>
                      <p>{pickPrice(pick)}</p>
                      {own?.item && <p data-item className="[overflow-wrap:anywhere]"><span className="sr-only">Item: </span>{own.item}</p>}
                      {!!ko && (ko.kills > 0 || ko.deaths > 0) && <p>{ko.kills} {ko.kills === 1 ? 'KO' : 'KOs'} · {ko.deaths} {ko.deaths === 1 ? 'faint' : 'faints'}</p>}
                      <p className="text-xs font-medium">{pick.round > 0 ? `Round ${pick.round} · Pick #${pick.pickOrder}` : 'Added after the draft'}</p>
                      {own?.noted && <p data-private-note className="mt-1 inline-flex items-center gap-1 text-xs"><NotebookPen aria-hidden className="h-4 w-4" />Private note</p>}
                    </>,
                  }
                })} />
              )}
              {isOwner && picks.length > 0 && (
                <p className="flex items-start gap-1.5 p-4 text-xs text-muted-foreground">
                  <Lock aria-hidden className="mt-0.5 h-3 w-3 shrink-0" />
                  {nextMatch ? `Items come from your build for Week ${nextMatch.weekNumber} vs ${nextMatch.opponentName}, then your pasted sets.` : 'Items come from your pasted sets.'} Only you see items and notes.
                </p>
              )}
            </section>
            <NearScreen className="space-y-4">
              <TeraCaptainsCard draftId={team.draftId} teamId={teamId} picks={picks} isOwner={isOwner} />
              <TeamBrings fixtures={fixtures} picks={picks} teamId={teamId} leagueId={leagueId} userId={authUser?.id} />
            </NearScreen>
          </TabsContent>

          {/* Advanced Stats Tab */}
          <TabsContent value="stats" className="space-y-4">
        {/* AI Analysis Section - Owner only */}
        {viewerRole === 'owner' && (
        <Card className="mb-6">
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="flex items-center gap-2">
                <Brain className="h-5 w-5 text-purple-500" />
                AI Team Analysis
              </CardTitle>
              <Button
                onClick={handleAnalyzeTeam}
                disabled={isAnalyzing}
                size="sm"
              >
                {isAnalyzing ? (
                  <>
                    <Zap className="mr-2 h-4 w-4 animate-pulse" />
                    Analyzing...
                  </>
                ) : (
                  <>
                    <Brain className="mr-2 h-4 w-4" />
                    {analysis ? 'Re-analyze' : 'Analyze Team'}
                  </>
                )}
              </Button>
            </div>
            <CardDescription>
              Get AI-powered insights on your team&apos;s strengths, weaknesses, and recommendations
            </CardDescription>
          </CardHeader>
          {analysis && (
            <CardContent className="space-y-4">
              {/* Playstyle */}
              <div>
                <h3 className="font-semibold mb-2 flex items-center gap-2">
                  <Target className="h-4 w-4" />
                  Playstyle: <Badge>{analysis.playstyle}</Badge>
                </h3>
                <p className="text-sm text-muted-foreground">{analysis.recommendedStrategy}</p>
              </div>

              {/* Strengths */}
              {analysis.strengths.length > 0 && (
                <div>
                  <h3 className="font-semibold mb-2 flex items-center gap-2 text-green-700 dark:text-green-400">
                    <TrendingUp className="h-4 w-4" />
                    Strengths
                  </h3>
                  <ul className="space-y-1">
                    {analysis.strengths.map((strength: string, index: number) => (
                      <li key={index} className="text-sm flex items-start gap-2">
                        <span className="text-green-500 mt-1">✓</span>
                        <span>{strength}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Weaknesses */}
              {analysis.weaknesses.length > 0 && (
                <div>
                  <h3 className="font-semibold mb-2 flex items-center gap-2 text-red-700 dark:text-red-400">
                    <TrendingDown className="h-4 w-4" />
                    Weaknesses
                  </h3>
                  <ul className="space-y-1">
                    {analysis.weaknesses.map((weakness: string, index: number) => (
                      <li key={index} className="text-sm flex items-start gap-2">
                        <span className="text-red-500 mt-1">✗</span>
                        <span>{weakness}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Recommendations */}
              {analysis.recommendations.length > 0 && (
                <div>
                  <h3 className="font-semibold mb-2 flex items-center gap-2 text-blue-600 dark:text-blue-400">
                    <Zap className="h-4 w-4" />
                    Recommendations
                  </h3>
                  <ul className="space-y-1">
                    {analysis.recommendations.map((rec: string, index: number) => (
                      <li key={index} className="text-sm flex items-start gap-2">
                        <span className="text-blue-500 mt-1">→</span>
                        <span>{rec}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </CardContent>
          )}
        </Card>
        )}

        {/* Restricted content placeholder for non-owners */}
        {viewerRole !== 'owner' && (
          <Card className="mb-6 border-dashed">
            <CardContent className="py-8 text-center">
              <Lock className="h-8 w-8 mx-auto text-muted-foreground/50 mb-2" />
              <p className="text-sm text-muted-foreground">
                AI analysis and weakness data are private to the team owner.
              </p>
            </CardContent>
          </Card>
        )}


            {!stats ? (
              <div className="min-h-[28rem]">
                {statsFailed
                  ? <p role="alert" className="text-sm">The stats could not be loaded. <Button variant="outline" size="sm" className="ml-2 min-h-11" onClick={() => void readStats()}>Try again</Button></p>
                  : <LoadingLine text="Loading stats…" />}
              </div>
            ) : <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Swords className="h-5 w-5 text-red-500" />
                    Offensive Stats
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="flex justify-between">
                    <span className="text-sm text-muted-foreground">Total Points</span>
                    <span className="font-semibold">{stats.totalPointsFor}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-sm text-muted-foreground">Avg Points/Match</span>
                    <span className="font-semibold">{stats.avgPointsFor.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-sm text-muted-foreground">Total KOs</span>
                    <span className="font-semibold">{stats.totalKOsGiven}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-sm text-muted-foreground">Avg KOs/Match</span>
                    <span className="font-semibold">{stats.avgKOsGiven.toFixed(2)}</span>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Shield className="h-5 w-5 text-blue-500" />
                    Defensive Stats
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="flex justify-between">
                    <span className="text-sm text-muted-foreground">Total Points Against</span>
                    <span className="font-semibold">{stats.totalPointsAgainst}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-sm text-muted-foreground">Avg Points Against/Match</span>
                    <span className="font-semibold">{stats.avgPointsAgainst.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-sm text-muted-foreground">Point Differential</span>
                    <span className={`font-semibold ${stats.pointDifferential >= 0 ? 'text-green-700 dark:text-green-400' : 'text-red-700 dark:text-red-400'}`}>
                      {stats.pointDifferential > 0 ? '+' : ''}{stats.pointDifferential}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-sm text-muted-foreground">Avg Differential/Match</span>
                    <span className={`font-semibold ${stats.avgPointDifferential >= 0 ? 'text-green-700 dark:text-green-400' : 'text-red-700 dark:text-red-400'}`}>
                      {stats.avgPointDifferential > 0 ? '+' : ''}{stats.avgPointDifferential.toFixed(2)}
                    </span>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <TrendingUp className="h-5 w-5 text-purple-500" />
                    Performance Metrics
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="flex justify-between">
                    <span className="text-sm text-muted-foreground">Record</span>
                    <span className="font-semibold">{stats.wins}-{stats.losses}-{stats.draws}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-sm text-muted-foreground">Win Percentage</span>
                    <span className="font-semibold">
                      {stats.matchesPlayed > 0 ? ((stats.wins / stats.matchesPlayed) * 100).toFixed(1) : '0.0'}%
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-sm text-muted-foreground">Expected Win%</span>
                    <span className="font-semibold">{(stats.pythagoreanExpectation * 100).toFixed(1)}%</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-sm text-muted-foreground">Luck Factor</span>
                    <span className={`font-semibold ${
                      (stats.wins / Math.max(stats.matchesPlayed, 1)) > stats.pythagoreanExpectation ? 'text-green-500' : 'text-red-500'
                    }`}>
                      {stats.matchesPlayed > 0 ?
                        (((stats.wins / stats.matchesPlayed) - stats.pythagoreanExpectation) * 100).toFixed(1)
                        : '0.0'}%
                    </span>
                  </div>
                </CardContent>
              </Card>
            </div>}
          </TabsContent>

          {/* Match History Tab */}
          <TabsContent value="history" className="space-y-3">
        {/* Form Indicator */}
        {isOwner && form && form.form.length > 0 && (
          <Card className="mb-6">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Activity className="h-5 w-5" />
                Current Form
              </CardTitle>
            </CardHeader>
            <CardContent>
              {form.form.length === 0 ? (
                <p className="text-sm text-muted-foreground">No games played yet</p>
              ) : (
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex gap-2">
                  {form.form.map((result, index) => (
                    <Badge
                      key={index}
                      variant={result === 'W' ? 'default' : result === 'L' ? 'destructive' : 'secondary'}
                      className="text-lg px-3 py-1"
                    >
                      {result}
                    </Badge>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <span className={`text-2xl font-bold tracking-tight tabular-nums ${getFormColor(form.formType)}`}>
                    {form.formType === 'hot' ? '🔥' : form.formType === 'cold' ? '❄️' : '➖'}
                  </span>
                  <span className="text-sm text-muted-foreground">
                    {form.streak.displayText} streak
                  </span>
                </div>
              </div>
              )}
            </CardContent>
          </Card>
        )}


            {matchHistory.length === 0 ? (
              <Card>
                <CardContent className="py-8 text-center text-muted-foreground">
                  <p className="text-sm">No completed matches yet.</p>
                </CardContent>
              </Card>
            ) : (
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-base">Match Results ({matchHistory.length})</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="space-y-2">
                    {matchHistory.map(m => (
                      <button type="button"
                        key={m.matchId}
                        className="flex items-center justify-between w-full text-left gap-3 p-3 border rounded-lg hover:bg-muted/50 transition-colors cursor-pointer"
                        onClick={() => router.push(`/league/${leagueId}/matchup/${m.matchId}`)}
                      >
                        <div className="flex items-center gap-3">
                          <span className={`w-8 h-8 shrink-0 rounded-full flex items-center justify-center text-xs font-bold ${
                            m.result === 'W' ? 'bg-green-600 text-white' :
                            m.result === 'L' ? 'bg-red-500 text-white' :
                            'bg-muted text-muted-foreground'
                          }`}>{m.result}</span>
                          <div>
                            <div className="font-medium text-sm">vs {m.opponentName}</div>
                            <div className="text-xs text-muted-foreground">Week {m.weekNumber}</div>
                          </div>
                        </div>
                        <div className="shrink-0 text-right tabular-nums">
                          {m.games && <div className="font-bold">{m.games}</div>}
                          <div className="text-xs text-muted-foreground">{m.myScore}–{m.theirScore} KOs</div>
                        </div>
                      </button>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}
          </TabsContent>

        </Tabs>
      </div>

      {/* Team identity edit modal */}
      {identityModalOpen && (
        <TeamIdentityModal
          isOpen
          onClose={() => setIdentityModalOpen(false)}
          team={{
            id: team.id,
            name: team.name,
            logoUrl: team.logoUrl,
            abbreviation: team.abbreviation,
            coachDisplayName: team.coachDisplayName,
            discordHandle: team.discordHandle,
            divisionName: team.divisionName,
          }}
          onSaved={() => { router.refresh(); window.location.reload() }}
        />
      )}
    </div>
  )
}
