'use client'
import { seasonRecord } from '@/lib/league-standings'
import { isMatchDue, matchFacts, matchSeries } from '@/lib/league-schedule-view'
import { VsBanner } from '@/components/league/VsBanner'
import { useLeagueRules } from '@/hooks/useLeagueRules'
import { FixtureClock } from '@/components/league/FixtureClock'
import { RescheduleProposals } from '@/components/league/RescheduleProposals'
import { matchVideo } from '@/lib/match-video'

import { useState, useCallback, useEffect, useMemo, useRef } from 'react'
import { useParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import dynamic from 'next/dynamic'
import { loadFailed } from '@/components/ui/load-failed'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { LeagueService, mapTeamRowFull } from '@/lib/league-service'
import { loadPublicFormatId } from '@/lib/league-format'
import { getPrepRules } from '@/lib/prep/format-rules'
import { pickPrice } from '@/lib/trade-rules'
import { MatchKOService } from '@/lib/match-ko-service'
import { PokemonStatusBadge } from '@/components/league/PokemonStatusBadge'
import { LoadingScreen } from '@/components/ui/loading-states'
import { ArrowLeft, Swords } from 'lucide-react'
import type { League, Match, Team, Pick, TeamPokemonStatus } from '@/types'
import { buildTeamColorMap, type TeamColorSet } from '@/utils/team-colors'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import { useLeaveUnreadableLeague } from '@/hooks/useLeaveUnreadableLeague'
import { MatchHistory } from '@/components/league/MatchHistory'
import { ScoutingHighlights } from '@/components/league/ScoutingHighlights'
import { SlantedRoster } from '@/components/pokemon/SlantedTypePanel'
import { NearScreen } from '@/components/league/NearScreen'
import { KoLine } from '@/components/league/KoLine'
import { createLogger } from '@/lib/logger'
import { notify } from '@/lib/notifications'

// Below the rosters, or behind a button: their code (the analysis alone brings the damage calc) never holds up the match.
const MatchupAnalysis = dynamic(() => import('@/components/league/MatchupAnalysis').then(m => m.MatchupAnalysis, loadFailed), { ssr: false, loading: () => <div className="min-h-screen" /> })
const SpectatorMatch = dynamic(() => import('@/components/league/SpectatorMatch').then(m => m.SpectatorMatch, loadFailed), { ssr: false })
const ShareCard = dynamic(() => import('@/components/league/ShareCard').then(m => m.ShareCard, loadFailed), { ssr: false, loading: () => <div className="min-h-96" /> })
const MatchRecorderModal = dynamic(() => import('@/components/league/MatchRecorderModal').then(m => m.MatchRecorderModal, loadFailed), { ssr: false })

const log = createLogger('MatchupPreview')

export default function MatchupPreviewPage() {
  const params = useParams()
  const router = useRouter()
  const leaveUnreadable = useLeaveUnreadableLeague()
  const leagueId = params.id as string
  const matchId = params.matchId as string
  const { user } = useAuth()

  const [league, setLeague] = useState<(League & { teams: Team[] }) | null>(null)
  const [match, setMatch] = useState<(Match & { homeTeam: Team; awayTeam: Team }) | null>(null)
  const [homePicks, setHomePicks] = useState<Pick[]>([])
  const [awayPicks, setAwayPicks] = useState<Pick[]>([])
  const [statuses, setStatuses] = useState<TeamPokemonStatus[]>([])
  /** The regulation's name; null while unknown or not readable. */
  const [format, setFormat] = useState<string | null>(null)
  const [showRecorder, setShowRecorder] = useState(false)
  const currentUserId = user?.id
  const [isCommissioner, setIsCommissioner] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  const [records, setRecords] = useState<Map<string, string>>(new Map())
  const [matchGames, setMatchGames] = useState<Awaited<ReturnType<typeof MatchKOService.getMatchGames>>>([])

  useEffect(() => {
    if (!user?.id || !league) return
    let live = true
    LeagueService.isLeagueCommissioner(leagueId, user.id, league)
      .then(result => { if (live) setIsCommissioner(result) })
      .catch(() => { if (live) setIsCommissioner(false) })
    return () => { live = false }
  }, [user?.id, leagueId, league])

  // Counts the results recorded here. The page reads everything again for one, and stays on screen meanwhile.
  const [recorded, setRecorded] = useState(0)
  const quiet = useRef(false)
  useEffect(() => {
    let live = true
    const refresh = quiet.current
    quiet.current = false
    const load = async () => {
      try {
        if (!refresh) setIsLoading(true)
        // All at once; the records are best-effort (a cross-conference opponent may have no standings row here).
        const first = supabase && {
          match: supabase.from('matches').select('*').eq('id', matchId).single().then(answer => answer),
          records: LeagueService.getStandings(leagueId, null).then(rows => new Map(rows.map(r => [r.teamId, seasonRecord(r)]))).catch(() => new Map<string, string>()),
        }
        const leagueData = await LeagueService.getLeague(leagueId)
        if (!live) return
        if (!leagueData) { leaveUnreadable(); return }
        setLeague(leagueData)

        if (!supabase || !first) throw new Error('Supabase not available')
        const { data: matchData, error: matchErr } = await first.match
        if (!live) return
        if (matchErr && matchErr.code !== 'PGRST116') throw matchErr
        if (!matchData) { leaveUnreadable(`/league/${leagueId}`); return }

        // Cross-conference opponents are not in this league's team list —
        // fall back to fetching the team row directly instead of redirecting.
        const resolveTeam = async (teamId: string) => {
          const found = leagueData.teams.find(t => t.id === teamId)
          if (found) return found
          const { data: row, error: teamError } = await supabase!.from('teams').select('*').eq('id', teamId).maybeSingle()
          if (teamError) throw new Error('Could not load this match. Try again.')
          return row ? mapTeamRowFull(row) : null
        }
        const [homeTeam, awayTeam, { data: picks, error: picksError }, formatId, seasonRecords, games] = await Promise.all([
          resolveTeam(matchData.home_team_id),
          resolveTeam(matchData.away_team_id),
          supabase
            .from('picks')
            .select('*')
            .in('team_id', [matchData.home_team_id, matchData.away_team_id])
            .order('pick_order', { ascending: true }),
          loadPublicFormatId(leagueData).catch(() => null),
          first.records,
          // Before the match is over there are none to show.
          matchData.status === 'completed' ? MatchKOService.getMatchGames(matchId) : [],
        ])
        if (!live) return
        if (picksError) throw picksError
        if (!homeTeam || !awayTeam) { leaveUnreadable(`/league/${leagueId}`); return }

        const [fullMatch] = await LeagueService.addGameWins([{
          id: matchData.id,
          leagueId: matchData.league_id,
          weekNumber: matchData.week_number,
          matchNumber: matchData.match_number || 1,
          homeTeamId: matchData.home_team_id,
          awayTeamId: matchData.away_team_id,
          scheduledDate: matchData.scheduled_date,
          status: matchData.status as Match['status'],
          homeScore: matchData.home_score || 0,
          awayScore: matchData.away_score || 0,
          winnerTeamId: matchData.winner_team_id,
          battleFormat: matchData.battle_format || 'best_of_3',
          youtubeUrl: matchVideo(matchData.youtube_url),
          notes: matchData.notes,
          createdAt: matchData.created_at,
          updatedAt: matchData.updated_at,
          completedAt: matchData.completed_at,
          homeTeam,
          awayTeam,
        }])
        if (!live) return
        setMatch(fullMatch)
        setRecords(seasonRecords)
        setMatchGames(games)
        setFormat(formatId && getPrepRules(formatId).label)

        const allPicks = (picks || []).map(p => ({
          id: p.id,
          draftId: p.draft_id,
          teamId: p.team_id,
          pokemonId: p.pokemon_id,
          pokemonName: p.pokemon_name,
          cost: p.cost || 0,
          tierName: p.tier_name,
          pickOrder: p.pick_order || 0,
          round: p.round || 1,
          createdAt: p.created_at,
        }))

        setHomePicks(allPicks.filter(p => p.teamId === homeTeam.id))
        setAwayPicks(allPicks.filter(p => p.teamId === awayTeam.id))

        // KOs and availability on the panels, best-effort: the rosters do not wait for them.
        setStatuses([])
        MatchKOService.getPickStatuses(leagueId, allPicks.map(p => p.id))
          .then(rows => { if (live) setStatuses(rows) }).catch(() => {})
      } catch (err) {
        log.error('Failed to load matchup:', err)
        if (live && refresh) notify.warning('Result saved', 'This page did not refresh. Reload it to see the result.')
      } finally {
        if (live) setIsLoading(false)
      }
    }

    void load()
    return () => { live = false }
  }, [leagueId, matchId, leaveUnreadable, recorded])

  const teamColorMap = useMemo(() => {
    if (!league) return new Map<string, TeamColorSet>()
    return buildTeamColorMap(league.teams.map(t => t.id))
  }, [league])

  const currentUserTeamId = useMemo(() => {
    if (!currentUserId || !match) return undefined
    if (match.homeTeam.ownerId === currentUserId) return match.homeTeamId
    if (match.awayTeam.ownerId === currentUserId) return match.awayTeamId
    return undefined
  }, [currentUserId, match])

  if (isLoading) return <LoadingScreen title="Loading Matchup..." description="Preparing matchup preview." />
  if (!league || !match) {
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center gap-3 p-6 text-center">
        <h1 className="font-sans font-medium tracking-normal">This matchup could not be loaded</h1>
        <p className="text-sm text-muted-foreground">It may have been removed, or the connection dropped.</p>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => window.location.reload()}>Try Again</Button>
          <Button size="sm" onClick={() => router.push(`/league/${leagueId}`)}>Back to League</Button>
        </div>
      </div>
    )
  }

  const series = matchSeries(match, matchGames)
  const mySide = currentUserTeamId === match.homeTeamId ? 'home' : currentUserTeamId === match.awayTeamId ? 'away' : null
  const winner = match.status !== 'completed' ? null : match.winnerTeamId === match.homeTeamId ? 'home' : match.winnerTeamId === match.awayTeamId ? 'away' : null
  const prepHref = `/league/${leagueId}/prep?team=${currentUserTeamId}&opponent=${mySide === 'home' ? match.awayTeamId : match.homeTeamId}`
  const matchPath = `/league/${leagueId}/matchup/${matchId}`
  const bannerSide = (team: Team) => ({
    name: team.name,
    color: teamColorMap.get(team.id)?.hex ?? '#3b82f6',
    detail: [team.coachDisplayName, records.get(team.id)].filter(Boolean).join(' · '),
  })
  const scheduleControls = (
    <RescheduleProposals
      match={match}
      userId={currentUserId ?? null}
      isCommissioner={isCommissioner}
      onChange={next => setMatch(prev => (prev ? { ...prev, scheduledDate: next.scheduledDate, notes: next.notes } : prev))}
    />
  )
  const cardTeam = (team: Team, picks: Pick[]) => ({
    team, picks, record: records.get(team.id) ?? '', color: teamColorMap.get(team.id)?.hex ?? '#f43f5e',
  })
  const canRecord = (match.status === 'scheduled' || match.status === 'in_progress') && (!!currentUserTeamId || isCommissioner)
  // Prep comes first until the match is due, then recording it does. The commissioner of a match has nothing to prep.
  const recordFirst = canRecord && (!mySide || isMatchDue(match, league.currentWeek || 1))
  const recordButton = (variant: 'default' | 'outline') => <Button asChild variant={variant}><Link href={matchPath + '/report'}>Record result</Link></Button>
  const prepButton = (variant: 'default' | 'outline') => <Button asChild variant={variant}><Link href={prepHref}>Prep this match</Link></Button>
  const teamPicks = [{ team: match.homeTeam, picks: homePicks }, { team: match.awayTeam, picks: awayPicks }]

  return (
    <div className="min-h-screen bg-background">
      <div className="page-wide">
        <Link href={`/league/${leagueId}`} className="mb-2 inline-flex min-h-11 items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground">
          <ArrowLeft aria-hidden className="h-4 w-4" />{league.name}
        </Link>
        <VsBanner
          as="h1"
          className="mb-4"
          eyebrow={`${match.status === 'completed' ? 'Match recap' : match.status === 'cancelled' ? 'Match' : 'Match preview'} · Week ${match.weekNumber}`}
          home={bannerSide(match.homeTeam)}
          away={bannerSide(match.awayTeam)}
          you={mySide}
          score={match.status === 'completed' ? series ?? [match.homeScore, match.awayScore] : null}
          scoreLabel={series ? 'Series' : 'KOs'}
          winner={winner}
          meta={[format, ...matchFacts(match)]}
          primary={recordFirst ? recordButton('default') : mySide && canRecord && prepButton('default')}
          actions={(canRecord || mySide || match.youtubeUrl || match.status === 'in_progress') && <>
            {mySide && (recordFirst || !canRecord) && prepButton('outline')}
            {canRecord && !recordFirst && recordButton('outline')}
            {canRecord ? <>
              <Button asChild variant="ghost"><Link href={matchPath + '/score'}>Score live</Link></Button>
              <Button variant="ghost" onClick={() => setShowRecorder(true)}>Record final</Button>
            </> : match.status === 'in_progress' && <Button asChild variant="outline"><Link href={matchPath + '/score'}>Watch live</Link></Button>}
            {mySide && <Button asChild variant="ghost"><Link href={prepHref + '&tab=games'}>Game notes</Link></Button>}
            {match.youtubeUrl && <Button asChild variant="outline"><a target="_blank" rel="noopener noreferrer" href={match.youtubeUrl}>Watch on YouTube</a></Button>}
          </>}
        >
          {match.status === 'completed' && (series || matchGames.length > 0) && (
            <p className="tabular-nums">
              {[series && `${match.homeScore}–${match.awayScore} KOs`, ...matchGames.map(g => `Game ${g.gameNumber}: ${g.homeTeamScore}–${g.awayTeamScore}`)].filter(Boolean).join(' · ')}
            </p>
          )}
        </VsBanner>

        <div className="mb-4 text-center">
          {mySide && <FixtureClock match={match} />}
          {scheduleControls}
        </div>

        <div className="space-y-5">
          {teamPicks.map(({ team, picks }) => (
            <section key={team.id} data-match-roster aria-labelledby={`roster-${team.id}`} className="overflow-hidden rounded-xl border border-l-4 bg-card" style={{ borderLeftColor: teamColorMap.get(team.id)?.hex }}>
              <div className="p-4">
                <h2 id={`roster-${team.id}`} className="break-words font-display text-lg font-extrabold leading-tight tracking-tight sm:text-xl">
                  {team.name}{team.id === currentUserTeamId && <span className="font-sans text-sm font-medium text-muted-foreground"> (you)</span>}
                </h2>
                <p className="text-sm text-muted-foreground tabular-nums">{[team.coachDisplayName, records.get(team.id), `${picks.length} Pokémon`].filter(Boolean).join(' · ')}</p>
              </div>
              {picks.length > 0 && <SlantedRoster label={`${team.name} roster`} mons={picks.map(pick => {
                const status = statuses.find(s => s.pickId === pick.id)
                return {
                  id: pick.id, pokemonId: pick.pokemonId, pokemonName: pick.pokemonName,
                  meta: <>
                    <p>{pickPrice(pick)}</p>
                    {!!status?.totalKos && <p>{status.totalKos} {status.totalKos === 1 ? 'KO' : 'KOs'}</p>}
                    {status && status.status !== 'alive' && <PokemonStatusBadge status={status.status} size="sm" className="mt-1" />}
                  </>,
                }
              })} />}
            </section>
          ))}

          <MatchHistory match={match} />
          <ScoutingHighlights leagueId={leagueId} teams={[match.homeTeam, match.awayTeam]} beforeWeek={match.status === 'completed' ? match.weekNumber : undefined} prepHref={mySide && prepHref} myTeamId={currentUserTeamId} />

          {mySide ? <>
            <p className="rounded-xl border bg-card p-4 text-sm">
              Base stats, speed tiers, damage calculator and type charts for this match are in <Link href={prepHref} className="font-semibold text-primary underline-offset-2 hover:underline">Matchup Prep</Link>.
            </p>
            <NearScreen className="min-h-44"><KOBreakdownCard
              key={recorded}
              matchId={matchId}
              homeTeamId={match.homeTeamId}
              awayTeamId={match.awayTeamId}
              homeTeamName={match.homeTeam.name}
              awayTeamName={match.awayTeam.name}
              onScoreLive={() => router.push(`/league/${leagueId}/matchup/${matchId}/score`)}
              canScore={canRecord}
            /></NearScreen>
          </> : <>
            <SpectatorMatch key={match.id} match={match} settings={league.settings} />
            <MatchupAnalysis home={{ team: match.homeTeam, picks: homePicks }} away={{ team: match.awayTeam, picks: awayPicks }} />
          </>}

          <NearScreen className="min-h-96">
            <MatchupCard league={league} week={match.weekNumber} home={cardTeam(match.homeTeam, homePicks)} away={cardTeam(match.awayTeam, awayPicks)} />
          </NearScreen>
        </div>
      </div>

      {/* Match Recorder Modal */}
      {canRecord && showRecorder && (
        <MatchRecorderModal
          isOpen={showRecorder}
          onClose={() => setShowRecorder(false)}
          match={match}
          homeTeamPicks={homePicks}
          awayTeamPicks={awayPicks}
          currentUserTeamId={currentUserTeamId}
          isCommissioner={isCommissioner}
          onSuccess={() => {
            setShowRecorder(false)
            quiet.current = true
            setRecorded(n => n + 1)
          }}
        />
      )}
    </div>
  )
}

type CardTeam = { team: Team; picks: Pick[]; record: string; color: string }

/** The picture to share. It alone needs the Tera Captains. */
function MatchupCard({ league, week, home, away }: { league: League; week: number; home: CardTeam; away: CardTeam }) {
  const { rules } = useLeagueRules(league.draftId)
  const side = ({ team, picks, record, color }: CardTeam) => {
    const captains = rules.teraCaptainDeclarations[team.id]?.pickIds ?? []
    return { name: team.name, record, color, mons: picks.map(p => ({ id: p.pokemonId, name: p.pokemonName, captain: captains.includes(p.id) })) }
  }
  return (
    <ShareCard title="Matchup card" summary="A picture of this week's matchup, to post anywhere."
      card={{ kind: 'matchup', league: league.name, week, home: side(home), away: side(away) }} />
  )
}

// ────────────────────────────────────────────────────────────────────────────
// KO breakdown card — read-only turn-by-turn log of attributed KO events.
// Reads from match_pokemon_kos via MatchKOService.listMatchKOEvents and
// subscribes to realtime changes so spectators see scoring live.
// ────────────────────────────────────────────────────────────────────────────
function KOBreakdownCard({
  matchId,
  homeTeamId,
  awayTeamId,
  homeTeamName,
  awayTeamName,
  onScoreLive,
  canScore,
}: {
  matchId: string
  homeTeamId: string
  awayTeamId: string
  homeTeamName: string
  awayTeamName: string
  onScoreLive: () => void
  canScore: boolean
}) {
  const [events, setEvents] = useState<Awaited<ReturnType<typeof MatchKOService.listMatchKOEvents>> | null>(null)
  const [failed, setFailed] = useState(false)
  const reads = useRef(0)

  const load = useCallback(async () => {
    const read = ++reads.current
    try {
      const rows = await MatchKOService.listMatchKOEvents(matchId)
      if (read !== reads.current) return // a later read answers for this one
      setEvents(rows)
      setFailed(false)
    } catch {
      if (read === reads.current) setFailed(true)
    }
  }, [matchId])
  useEffect(() => { void load() }, [load])

  useEffect(() => {
    if (!supabase) return
    const ch = supabase
      // private: true — gated by realtime.messages RLS (migration 029):
      // league team owners + commissioner only.
      .channel(`match-kos-detail:${matchId}`, { config: { private: true } })
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'match_pokemon_kos', filter: `match_id=eq.${matchId}` },
        () => void load()
      )
      .subscribe()
    return () => { void supabase!.removeChannel(ch) }
  }, [matchId, load])

  const tally = useMemo(() => {
    let h = 0, a = 0
    for (const e of events ?? []) {
      if (e.scorerTeamId === homeTeamId) h += e.koCount
      else if (e.scorerTeamId === awayTeamId) a += e.koCount
    }
    return { home: h, away: a }
  }, [events, homeTeamId, awayTeamId])

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <div>
          <CardTitle className="text-base">KO Breakdown</CardTitle>
          <p className="text-xs text-muted-foreground">
            {events ? <>Live tally: {homeTeamName} {tally.home} — {tally.away} {awayTeamName}</> : <>{homeTeamName} vs {awayTeamName}</>}
          </p>
        </div>
        {canScore && (
          <Button size="sm" variant="outline" className="min-h-11" onClick={onScoreLive}>
            <Swords className="h-3.5 w-3.5 mr-2" />
            Open scoring
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {failed && (
          <div role="alert" className="flex flex-wrap items-center justify-center gap-3 py-3 text-sm">
            {events ? 'The latest KOs did not load.' : 'The KOs of this match did not load.'}
            <Button size="sm" variant="outline" className="min-h-11" onClick={() => void load()}>Try again</Button>
          </div>
        )}
        {!events ? (
          !failed && <p className="text-sm text-muted-foreground text-center py-6">Loading KOs…</p>
        ) : events.length === 0 ? (
          !failed && <p className="text-sm text-muted-foreground text-center py-6">
            No KOs logged yet.{' '}
            {canScore && <span>Open scoring to start tracking the match.</span>}
          </p>
        ) : (
          <ol className="space-y-1.5">
            {events.map((ev, idx) => {
              const isHome = ev.scorerTeamId === homeTeamId
              return (
                <li
                  key={ev.id}
                  className="flex items-center gap-2 text-sm py-1 border-b border-border/40 last:border-0"
                >
                  <span className="font-mono text-[10px] text-muted-foreground w-6 shrink-0">
                    {idx + 1}.
                  </span>
                  <KoLine event={ev} scorerClassName={isHome ? 'text-blue-600 dark:text-blue-400' : 'text-rose-700 dark:text-rose-400'} />
                  {ev.turnNumber !== null && (
                    <Badge variant="outline" className="text-[10px] shrink-0">
                      T{ev.turnNumber}
                    </Badge>
                  )}
                </li>
              )
            })}
          </ol>
        )}
      </CardContent>
    </Card>
  )
}
