'use client'

/**
 * Interactive match scoring — log KO events as they happen.
 *
 * Flow:
 *  1. User taps a Pokémon they own → that Pokémon is "the scorer".
 *  2. User taps an opponent Pokémon → KO event recorded (scorer → victim).
 *  3. Live tally updates from match_pokemon_kos (Supabase realtime).
 *  4. Either team owner clicks "Submit Final Score" → tallied counts are
 *     written via LeagueService.submitMatchResult (dual-confirmation flow).
 *
 * No raw score entry. The KO log is the source of truth.
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { ArrowLeft, Crosshair, Undo2, Check, Loader2, AlertTriangle } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { LeagueService, mapTeamRowFull } from '@/lib/league-service'
import { MatchKOService } from '@/lib/match-ko-service'
import { clearSent, readUnsent, saveUnsent } from '@/lib/unsent-input'
import { UserSessionService } from '@/lib/user-session'
import { useAuth } from '@/contexts/AuthContext'
import { useLeaveUnreadableLeague } from '@/hooks/useLeaveUnreadableLeague'
import { LoadingScreen } from '@/components/ui/loading-states'
import { notify } from '@/lib/notifications'
import { friendlyError } from '@/lib/friendly-error'
import { cn } from '@/lib/utils'
import { formatPokemonName, getPokemonSpriteUrl } from '@/utils/pokemon'
import { buildTeamColorMap, getTeamColor, type TeamColorSet } from '@/utils/team-colors'
import { VsBanner } from '@/components/league/VsBanner'
import { KoLine, type KOEvent } from '@/components/league/KoLine'
import type { League, Match, Team, Pick } from '@/types'
import { createLogger } from '@/lib/logger'

const log = createLogger('MatchScorePage')

/** Name of a match's chosen scorer in `unsent-input`: every KO is saved at once, so only the scorer waiting for a victim is unsent. */
const scorerForm = (matchId: string) => `scorer:${matchId}`

/** Over, or a coach has sent a result: an older choice no longer belongs to this match. */
function hasResult(status: string, notes: string | null): boolean {
  if (status === 'completed' || status === 'cancelled') return true
  try {
    const { submissions } = Object(JSON.parse(notes ?? 'null')) as { submissions?: { home?: unknown; away?: unknown } }
    return !!(submissions?.home || submissions?.away)
  } catch { return false }
}

export default function MatchScorePage() {
  const params = useParams()
  const router = useRouter()
  const leaveUnreadable = useLeaveUnreadableLeague()
  const { user } = useAuth()
  const leagueId = params.id as string
  const matchId = params.matchId as string

  const [league, setLeague] = useState<(League & { teams: Team[] }) | null>(null)
  const [match, setMatch] = useState<(Match & { homeTeam: Team; awayTeam: Team }) | null>(null)
  const [picks, setPicks] = useState<Pick[]>([])
  const [events, setEvents] = useState<KOEvent[]>([])
  const [activeScorerPickId, setActiveScorerPickId] = useState<string | null>(null)
  const [restored, setRestored] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [currentUserId, setCurrentUserId] = useState<string | null>(null)
  const [isCommissioner, setIsCommissioner] = useState(false)

  // Load
  useEffect(() => {
    let mounted = true
    const load = async () => {
      try {
        let userId = user?.id
        if (!userId) {
          try {
            const session = await UserSessionService.getOrCreateSession()
            userId = session.userId
          } catch { /* guest */ }
        }
        if (mounted) setCurrentUserId(userId ?? null)

        const leagueData = await LeagueService.getLeague(leagueId)
        if (!leagueData) { leaveUnreadable(); return }
        if (mounted) setLeague(leagueData)
        const commissionerRead = userId ? LeagueService.isLeagueCommissioner(leagueId, userId, leagueData).catch(() => false) : Promise.resolve(false)
        void commissionerRead.then(v => { if (mounted) setIsCommissioner(v) })

        if (!supabase) throw new Error('Supabase not available')

        const { data: m, error: mErr } = await supabase
          .from('matches')
          .select('*')
          .eq('id', matchId)
          .single()
        if (mErr && mErr.code !== 'PGRST116') throw new Error('Could not load this match. Try again.')
        if (!m) { leaveUnreadable(`/league/${leagueId}`); return }

        // Cross-conference opponents are not in this league's team list —
        // fetch the team row directly instead of redirecting.
        const resolveTeam = async (teamId: string) => {
          const found = leagueData.teams.find(t => t.id === teamId)
          if (found) return found
          const { data: row, error: teamError } = await supabase!.from('teams').select('*').eq('id', teamId).maybeSingle()
          if (teamError) throw new Error('Could not load this match. Try again.')
          return row ? mapTeamRowFull(row) : null
        }
        const [home, away] = await Promise.all([
          resolveTeam(m.home_team_id),
          resolveTeam(m.away_team_id),
        ])
        if (!home || !away) { leaveUnreadable(`/league/${leagueId}`); return }

        if (mounted) {
          setMatch({
            id: m.id,
            leagueId: m.league_id,
            weekNumber: m.week_number,
            matchNumber: m.match_number || 1,
            homeTeamId: m.home_team_id,
            awayTeamId: m.away_team_id,
            scheduledDate: m.scheduled_date,
            status: m.status as Match['status'],
            homeScore: m.home_score || 0,
            awayScore: m.away_score || 0,
            winnerTeamId: m.winner_team_id,
            battleFormat: m.battle_format || 'best_of_3',
            notes: m.notes,
            createdAt: m.created_at,
            updatedAt: m.updated_at,
            completedAt: m.completed_at,
            homeTeam: home,
            awayTeam: away,
          })
        }

        const { data: pickRows, error: picksError } = await supabase
          .from('picks')
          .select('*')
          .in('team_id', [home.id, away.id])
          .order('pick_order', { ascending: true })

        if (picksError) throw new Error('Could not load this match. Try again.')

        const allPicks: Pick[] = (pickRows ?? []).map(p => ({
          id: p.id,
          draftId: p.draft_id,
          teamId: p.team_id,
          pokemonId: p.pokemon_id,
          pokemonName: p.pokemon_name,
          cost: p.cost || 0,
          pickOrder: p.pick_order || 0,
          round: p.round || 1,
          createdAt: p.created_at,
        }))
        if (mounted) setPicks(allPicks)

        const ev = await MatchKOService.listMatchKOEvents(matchId)
        if (mounted) setEvents(ev)

        const form = scorerForm(matchId)
        if (hasResult(m.status, m.notes)) saveUnsent(user?.id, form, null)
        else {
          const saved = (readUnsent(user?.id, form) as { scorer?: unknown } | null)?.scorer
          const scorer = allPicks.find(p => p.id === saved)
          const mine = [home, away].find(t => t.ownerId === user?.id)?.id
          // Only a Pokemon this viewer may still score with: it can have been traded or dropped since.
          const allowed = !!scorer && (scorer.teamId === mine || await commissionerRead)
          if (mounted && allowed) { setActiveScorerPickId(scorer.id); setRestored(true) }
        }
      } catch (e) {
        log.error('Load failed:', e)
        if (mounted) setError(friendlyError(e, 'Failed to load match'))
      } finally {
        if (mounted) setIsLoading(false)
      }
    }
    load()
    return () => { mounted = false }
  }, [leagueId, matchId, router, user?.id, leaveUnreadable])

  // Realtime subscription to KO events for this match
  useEffect(() => {
    if (!supabase || !matchId) return
    const channel = supabase
      // private: true — gated by realtime.messages RLS (migration 029):
      // league team owners + commissioner only.
      .channel(`match-kos:${matchId}`, { config: { private: true } })
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'match_pokemon_kos', filter: `match_id=eq.${matchId}` },
        async () => {
          try {
            const ev = await MatchKOService.listMatchKOEvents(matchId)
            setEvents(ev)
          } catch (e) { log.warn('Refresh failed:', e) }
        }
      )
      .subscribe()
    return () => { void supabase!.removeChannel(channel) }
  }, [matchId])

  const homePicks = useMemo(
    () => match ? picks.filter(p => p.teamId === match.homeTeamId) : [],
    [picks, match]
  )
  const awayPicks = useMemo(
    () => match ? picks.filter(p => p.teamId === match.awayTeamId) : [],
    [picks, match]
  )

  const score = useMemo(() => {
    if (!match) return { home: 0, away: 0 }
    let home = 0, away = 0
    for (const ev of events) {
      if (ev.scorerTeamId === match.homeTeamId) home += ev.koCount
      else if (ev.scorerTeamId === match.awayTeamId) away += ev.koCount
    }
    return { home, away }
  }, [events, match])

  const userTeamId = useMemo(() => {
    if (!currentUserId || !match) return null
    if (match.homeTeam.ownerId === currentUserId) return match.homeTeamId
    if (match.awayTeam.ownerId === currentUserId) return match.awayTeamId
    return null
  }, [currentUserId, match])

  const canEdit = !!userTeamId || isCommissioner

  /** Counts the choices, so a KO that is saved late clears only the choice it was made with. */
  const choice = useRef(0)
  const savingKO = useRef(false)

  /** The choice outlives a reload, for this account and match only. Null once the KO is saved or the coach starts over. */
  const chooseScorer = (pickId: string | null) => {
    choice.current += 1
    setActiveScorerPickId(pickId)
    setRestored(false)
    saveUnsent(user?.id, scorerForm(matchId), pickId ? { scorer: pickId } : null)
  }

  // KO logging: pick-then-pick. The scorer's team must be the user's team
  // (or commissioner — they can log either side).
  async function handlePickClick(pick: Pick) {
    if (!match || !canEdit) return
    if (match.status === 'completed') {
      notify.warning('Match completed', 'Reopen via commissioner override to edit')
      return
    }

    // No active scorer yet → set this pick as scorer (must be on user's team)
    if (!activeScorerPickId) {
      const isMyTeam = pick.teamId === userTeamId
      if (!isMyTeam && !isCommissioner) {
        notify.warning('Pick a Pokémon on your team first', 'Tap one of your Pokémon to set the scorer')
        return
      }
      chooseScorer(pick.id)
      return
    }

    // Tapping the same scorer cancels selection
    if (activeScorerPickId === pick.id) {
      chooseScorer(null)
      return
    }

    const scorer = picks.find(p => p.id === activeScorerPickId)
    if (!scorer) { chooseScorer(null); return }

    // Victim must be opposite team
    if (scorer.teamId === pick.teamId) {
      notify.warning('Same team', 'Tap an opponent Pokémon as the victim')
      return
    }

    if (savingKO.current) {
      notify.info('Still saving the last KO', 'Tap the opponent again in a moment')
      return
    }
    savingKO.current = true
    const sent = choice.current
    try {
      await MatchKOService.recordScoredKO({
        matchId,
        scorerPickId: scorer.id,
        scorerTeamId: scorer.teamId,
        victimPickId: pick.id,
        victimTeamId: pick.teamId,
        recordedBy: currentUserId,
      })
      // Another scorer chosen while this was saving, here or in another tab, stays.
      if (choice.current === sent) {
        setActiveScorerPickId(null)
        setRestored(false)
        clearSent(user?.id, scorerForm(matchId), { scorer: scorer.id })
      }
    } catch (e) {
      log.error('Record KO failed:', e)
      notify.error('Failed to record KO', friendlyError(e, 'Try again'))
      return
    } finally {
      savingKO.current = false
    }
    try {
      // Optimistically refresh — realtime will reconcile too
      setEvents(await MatchKOService.listMatchKOEvents(matchId))
    } catch (e) {
      // The KO is saved: "failed" would make the coach log it twice.
      log.warn('Refresh failed:', e)
      notify.warning('KO saved', 'The KO log did not refresh. Reload the page to see it.')
    }
  }

  async function handleUndo(eventId: string) {
    try {
      await MatchKOService.deleteScoredKO(eventId)
      const ev = await MatchKOService.listMatchKOEvents(matchId)
      setEvents(ev)
    } catch (e) {
      notify.error('Undo failed', friendlyError(e, 'Try again'))
    }
  }

  async function handleSubmitFinal() {
    if (!match) return
    setSubmitting(true)
    try {
      const winnerId =
        score.home > score.away ? match.homeTeamId :
        score.away > score.home ? match.awayTeamId :
        null
      const series: [number, number] = [score.home > score.away ? 1 : 0, score.away > score.home ? 1 : 0]

      // The live scorer scores a single game — persist it as game 1 so the
      // match keeps per-game detail like modal-recorded matches do.
      const saveGameRow = () => MatchKOService.saveGameResults([{
        match_id: matchId,
        game_number: 1,
        winner_team_id: winnerId,
        home_team_score: score.home,
        away_team_score: score.away,
      }])

      // A commissioner who owns neither team records the result directly
      // (the dual-confirmation flow needs a submitting side).
      if (!userTeamId) {
        if (!isCommissioner) return
        await LeagueService.updateMatchResult(matchId, {
          homeScore: score.home,
          awayScore: score.away,
          winnerTeamId: winnerId,
          series,
          status: 'completed',
        })
        chooseScorer(null)
        await saveGameRow()
        notify.success('Match recorded', 'Result saved and standings updated')
        router.push(`/league/${leagueId}/matchup/${matchId}`)
        return
      }

      const res = await LeagueService.submitMatchResult(matchId, userTeamId, {
        homeScore: score.home,
        awayScore: score.away,
        winnerTeamId: winnerId,
        series,
      })
      chooseScorer(null)

      if (res.status === 'confirmed') {
        await saveGameRow()
        notify.success('Match confirmed!', 'Both teams agree — standings updated')
        router.push(`/league/${leagueId}/matchup/${matchId}`)
      } else if (res.status === 'pending') {
        notify.success('Submitted', 'Waiting for opponent to confirm the score')
      } else {
        notify.warning('Disputed', 'Scores conflict — commissioner will resolve')
      }
    } catch (e) {
      notify.error('Submit failed', friendlyError(e, 'Try again'))
    } finally {
      setSubmitting(false)
    }
  }

  if (isLoading) return <LoadingScreen title="Loading match..." description="Preparing the scoring board" />
  if (error) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-6">
        <Card className="max-w-md">
          <CardContent className="pt-6">
            <div className="flex items-center gap-2 mb-2">
              <AlertTriangle className="h-5 w-5 text-destructive" />
              <h1 className="section-heading">Couldn&apos;t load match</h1>
            </div>
            <p className="text-sm text-muted-foreground mb-4">{error}</p>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => window.location.reload()}>Try again</Button>
              <Button variant="outline" onClick={() => router.push(`/league/${leagueId}`)}>Back to league</Button>
            </div>
          </CardContent>
        </Card>
      </div>
    )
  }
  if (!match || !league) return null

  // A match can be finalized by the commissioner without a KO log.
  const finished = match.status === 'completed'
  const displayed = finished ? { home: match.homeScore, away: match.awayScore } : score
  const colors = buildTeamColorMap(league.teams.map(t => t.id))
  const colorOf = (teamId: string) => colors.get(teamId) ?? getTeamColor(0)
  const bannerSide = (team: Team) => ({ name: team.name, color: colorOf(team.id).hex })
  const [myKOs, oppKOs] = userTeamId === match.homeTeamId ? [score.home, score.away] : [score.away, score.home]

  return (
    <div className="min-h-screen bg-background">
      <div className="page-wide">
        <Link href={`/league/${leagueId}/matchup/${matchId}`} className="mb-2 inline-flex min-h-11 items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground">
          <ArrowLeft aria-hidden className="h-4 w-4" />Match preview
        </Link>
        <VsBanner
          as="h1"
          className="mb-4"
          eyebrow={`${finished ? 'Final score' : 'Live score'} · Week ${match.weekNumber}`}
          home={bannerSide(match.homeTeam)}
          away={bannerSide(match.awayTeam)}
          you={userTeamId === match.homeTeamId ? 'home' : userTeamId === match.awayTeamId ? 'away' : null}
          score={[displayed.home, displayed.away]}
          scoreLabel="KOs"
          winner={!finished ? null : match.winnerTeamId === match.homeTeamId ? 'home' : match.winnerTeamId === match.awayTeamId ? 'away' : null}
          meta={[league.name, finished ? 'Final' : canEdit ? "Tap the scorer, then the opponent it KO'd" : 'Scores update live']}
          primary={canEdit && !finished && (
            <Button
              onClick={handleSubmitFinal}
              disabled={submitting || events.length === 0}
            >
              {submitting ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Check className="h-4 w-4 mr-2" />}
              Submit Final Score
            </Button>
          )}
          actions={canEdit && !finished && activeScorerPickId && (
            <div className="flex items-center gap-2 text-sm text-foreground px-3 rounded-md border">
              <Crosshair className="h-3.5 w-3.5 text-primary animate-pulse" />
              <span className="min-w-0">
                Now tap the opponent Pokémon they KO&apos;d
              </span>
              <Button variant="ghost" size="sm" className="px-2" onClick={() => chooseScorer(null)}>
                Cancel
              </Button>
            </div>
          )}
        />

        {restored && (
          <div role="status" className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted p-3 text-sm">
            <p>You had chosen {formatPokemonName(picks.find(p => p.id === activeScorerPickId)?.pokemonName ?? '')} as the scorer. Tap the opponent it KO&apos;d.</p>
            <Button size="sm" variant="outline" className="min-h-11 sm:min-h-8" onClick={() => chooseScorer(null)}>Start over</Button>
          </div>
        )}

        {/* Roster columns */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
          <RosterColumn
            label="Home"
            team={match.homeTeam}
            picks={homePicks}
            color={colorOf(match.homeTeamId)}
            events={events}
            activeScorerPickId={activeScorerPickId}
            onPickClick={handlePickClick}
            disabled={!canEdit || match.status === 'completed'}
          />
          <RosterColumn
            label="Away"
            team={match.awayTeam}
            picks={awayPicks}
            color={colorOf(match.awayTeamId)}
            events={events}
            activeScorerPickId={activeScorerPickId}
            onPickClick={handlePickClick}
            disabled={!canEdit || match.status === 'completed'}
          />
        </div>

        {/* KO log */}
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between mb-2">
              <h2 className="text-sm font-bold uppercase tracking-[0.18em] text-foreground/80">KO Log</h2>
              <span className="text-xs text-muted-foreground">
                {events.length} {events.length === 1 ? 'event' : 'events'}
                {canEdit && userTeamId && (
                  <> · You: {myKOs} · Opponent: {oppKOs}</>
                )}
              </span>
            </div>
            {events.length === 0 ? (
              <div className="text-sm text-muted-foreground text-center py-6">
                {finished || !canEdit ? 'No KOs were logged.' : 'No KOs yet. Tap a Pokémon on your team to start.'}
              </div>
            ) : (
              <ul className="space-y-1.5">
                {events.map((ev, idx) => {
                  const canUndo = !finished && canEdit && (ev.recordedBy === currentUserId || isCommissioner)
                  return (
                    <li
                      key={ev.id}
                      className="flex items-center gap-2 px-2.5 py-1.5 rounded-md border border-border/60 bg-background hover:bg-muted/30"
                    >
                      <span className="font-mono text-[10px] text-muted-foreground w-6 shrink-0">
                        {idx + 1}.
                      </span>
                      <KoLine event={ev} scorerClassName={ev.scorerTeamId ? colorOf(ev.scorerTeamId).text : undefined} />
                      {canUndo && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-11 sm:h-7 px-2 text-xs"
                          onClick={() => handleUndo(ev.id)}
                          aria-label="Undo this KO"
                        >
                          <Undo2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

function RosterColumn({
  label, team, picks, color, events, activeScorerPickId, onPickClick, disabled,
}: {
  label: string
  team: Team
  picks: Pick[]
  color: TeamColorSet
  events: KOEvent[]
  activeScorerPickId: string | null
  onPickClick: (p: Pick) => void
  disabled: boolean
}) {
  // KOs scored by each pick (offense) and times each pick was KO'd (defense)
  const offense = useMemo(() => {
    const m = new Map<string, number>()
    events.forEach(e => {
      if (e.scorerPickId) m.set(e.scorerPickId, (m.get(e.scorerPickId) ?? 0) + e.koCount)
    })
    return m
  }, [events])
  const defense = useMemo(() => {
    const m = new Map<string, number>()
    events.forEach(e => { if (e.victimPickId) m.set(e.victimPickId, (m.get(e.victimPickId) ?? 0) + e.koCount) })
    return m
  }, [events])

  return (
    <div
      className="rounded-xl border-2 p-3"
      style={{
        borderColor: `${color.hex}59`,
        background: `linear-gradient(180deg, ${color.hex}0d 0%, transparent 100%)`,
      }}
    >
      <div className="flex items-center justify-between gap-1 mb-2">
        <div className="min-w-0">
          <div className={cn('text-[10px] uppercase tracking-[0.22em] font-bold', color.text)}>
            {label}
          </div>
          <div className="font-bold text-sm truncate">{team.name}</div>
        </div>
        <Badge variant="outline" className={cn('text-[10px]', color.text)} style={{ borderColor: color.hex }}>
          {picks.length} mons
        </Badge>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
        {picks.map(p => {
          const scored = offense.get(p.id) ?? 0
          const fainted = defense.get(p.id) ?? 0
          const isActive = activeScorerPickId === p.id
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => onPickClick(p)}
              disabled={disabled}
              className={cn(
                'group relative flex flex-col items-center justify-center gap-1 rounded-lg border-2 p-2 transition-all',
                'min-h-[88px] cursor-pointer text-left',
                'disabled:cursor-not-allowed disabled:opacity-60',
                isActive
                  ? 'border-primary bg-primary/10 ring-2 ring-primary shadow-md scale-[1.03]'
                  : 'border-border/70 hover:border-border hover:bg-muted/40 active:scale-[0.98]'
              )}
              aria-pressed={isActive}
            >
              <Image
                src={getPokemonSpriteUrl(p.pokemonId)}
                alt=""
                width={56}
                height={56}
                unoptimized
                className="h-12 w-12 object-contain"
              />
              <div className="text-xs font-semibold text-center leading-tight break-words w-full">
                {formatPokemonName(p.pokemonName)}
              </div>
              <div className="flex items-center gap-1.5">
                {scored > 0 && (
                  <span
                    className={cn('text-[10px] font-bold px-1.5 py-0.5 rounded', color.badge)}
                    title={`${scored} KOs scored`}
                  >
                    {scored} KO
                  </span>
                )}
                {fainted > 0 && (
                  <span
                    className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-red-500/15 text-red-700 dark:text-red-400"
                    title={`Fainted ${fainted} times`}
                  >
                    -{fainted}<span className="sr-only"> fainted</span>
                  </span>
                )}
              </div>
              {isActive && (
                <span className="absolute -top-1.5 -right-1.5 h-4 w-4 rounded-full bg-primary flex items-center justify-center">
                  <Crosshair className="h-2.5 w-2.5 text-primary-foreground" />
                </span>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}
