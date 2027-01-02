'use client'

import { shownReplayUrl } from '@/lib/showdown-replay'
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { AlertTriangle, ArrowLeft, CheckCircle2, ExternalLink } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { LoadingScreen } from '@/components/ui/loading-states'
import { HQCard, SectionHeader, StatusPill } from '@/components/team-hq/ui'
import { VodPanel } from '@/components/league/report/VodPanel'
import { useVodBook } from '@/components/prep/useVodBook'
import { MatchReportWorkspace, type MatchPlatform } from '@/components/league/report/MatchReportWorkspace'
import { useAuth } from '@/contexts/AuthContext'
import { LeagueService, mapTeamRowFull } from '@/lib/league-service'
import { matchFacts, matchSeries } from '@/lib/league-schedule-view'
import { VsBanner } from '@/components/league/VsBanner'
import { buildTeamColorMap } from '@/utils/team-colors'
import { MatchKOService } from '@/lib/match-ko-service'
import { parseYouTubeUrl } from '@/lib/match-video'
import { vodKey } from '@/lib/prep/vod-bookmarks'
import { bestOf, bracketMatchId } from '@/lib/playoffs'
import { computeCanonicalScore, type GameResultInput } from '@/lib/match-score'
import { sentSeries } from '@/lib/scouting'
import { buildSubmittedReport, type ReportGame, type RosterMon, type SubmittedReport, type TeamSide } from '@/lib/match-report'
import { getPrepRules } from '@/lib/prep/format-rules'
import { friendlyError } from '@/lib/friendly-error'
import { notify } from '@/lib/notifications'
import { supabase } from '@/lib/supabase'
import { saveUnsent } from '@/lib/unsent-input'
import { reportForm } from '@/lib/unsent-report'
import { createLogger } from '@/lib/logger'
import type { ExtendedLeagueSettings, Match, Pick as DraftPick, Team } from '@/types'

const log = createLogger('MatchReport')

interface Submission {
  homeScore: number
  awayScore: number
  winnerTeamId: string | null
  submittedAt?: string
  warnings?: string[]
  report?: SubmittedReport
}

interface Loaded {
  leagueName: string
  teamIds: string[]
  /** The match as the banner reads it, saved games included. */
  match: Match
  matchLeagueId: string
  settings: ExtendedLeagueSettings
  formatId: string | null
  home: Team
  away: Team
  status: string
  /** Series length of a season playoff match; undefined for any other. */
  playoffBestOf?: number
  picks: DraftPick[]
  notes: { submissions?: Partial<Record<TeamSide, Submission>>; confirmationStatus?: string }
}

const parseNotes = (raw: string | null): Loaded['notes'] => {
  try { return raw ? JSON.parse(raw) : {} } catch { return {} }
}

/** Tells two submissions of one side apart; null = none sent. */
const sentAt = (sub: Submission | undefined): string | null => (sub ? sub.submittedAt ?? 'unknown' : null)

/** Per-game winners and KO tallies in the shape the score and stats code takes. */
function seriesFromReport(games: Pick<ReportGame, 'gameNumber' | 'winner'>[] | SubmittedReport['games'], homeId: string, awayId: string): GameResultInput[] {
  return games.map(g => ({ gameNumber: g.gameNumber, winnerTeamId: g.winner === 'home' ? homeId : g.winner === 'away' ? awayId : null }))
}

export default function MatchReportPage() {
  const params = useParams()
  const leagueId = params.id as string
  const matchId = params.matchId as string
  const { user } = useAuth()
  const [data, setData] = useState<Loaded | null>(null)
  // My private video bookmarks. The key carries the account, so a switch starts from that account's own, and
  // the match's league, not the address's: a cross-conference match opens under either conference.
  const bookmarkKey = vodKey(user?.id, data?.matchLeagueId, matchId)
  const vodBook = useVodBook(bookmarkKey)
  const vods = bookmarkKey ? vodBook : null
  const [loadError, setLoadError] = useState<string | null>(null)
  const [isCommissioner, setIsCommissioner] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [approving, setApproving] = useState<TeamSide | null>(null)

  const load = useCallback(async () => {
    setLoadError(null)
    try {
      if (!supabase) throw new Error('Supabase not available')
      const league = await LeagueService.getLeague(leagueId)
      if (!league) { setLoadError('League not found.'); return }
      const { data: m, error } = await supabase.from('matches').select('*').eq('id', matchId).single()
      if (error && error.code !== 'PGRST116') throw error
      if (!m) { setLoadError('Match not found.'); return }
      const team = async (id: string) => league.teams.find(t => t.id === id)
        ?? await supabase!.from('teams').select('*').eq('id', id).maybeSingle().then(r => {
          if (r.error) throw r.error
          return r.data ? mapTeamRowFull(r.data) : null
        })
      const [home, away] = await Promise.all([team(m.home_team_id), team(m.away_team_id)])
      if (!home || !away) { setLoadError('Match not found.'); return }
      const { data: pickRows, error: picksError } = await supabase.from('picks').select('*').in('team_id', [home.id, away.id]).order('pick_order', { ascending: true })
      if (picksError) throw picksError
      const picks: DraftPick[] = (pickRows ?? []).map(p => ({
        id: p.id, draftId: p.draft_id, teamId: p.team_id, pokemonId: p.pokemon_id, pokemonName: p.pokemon_name,
        cost: p.cost || 0, pickOrder: p.pick_order || 0, round: p.round || 1, createdAt: p.created_at,
      }))
      // Format decides the default bring size; a read error falls back to the default format.
      const { data: draft } = league.draftId
        ? await supabase.from('drafts').select('settings, ruleset').eq('id', league.draftId).maybeSingle()
        : { data: null }
      const formatId = (draft?.settings as { formatId?: string } | null)?.formatId || draft?.ruleset || null
      const playoff = !!bracketMatchId(m.notes) && !!(await LeagueService.getPlayoffState(m.league_id))
      const [match] = await LeagueService.addGameWins<Match>([{
        id: m.id, leagueId: m.league_id, weekNumber: m.week_number, matchNumber: m.match_number, homeTeamId: m.home_team_id, awayTeamId: m.away_team_id,
        scheduledDate: m.scheduled_date, status: m.status, homeScore: m.home_score, awayScore: m.away_score, winnerTeamId: m.winner_team_id,
        battleFormat: m.battle_format, notes: m.notes, completedAt: m.completed_at, createdAt: m.created_at, updatedAt: m.updated_at,
      }])
      setData({
        match, teamIds: league.teams.map(t => t.id),
        playoffBestOf: playoff ? bestOf({ battleFormat: m.battle_format }) : undefined,
        leagueName: league.name,
        matchLeagueId: m.league_id,
        settings: (league.settings ?? {}) as ExtendedLeagueSettings,
        formatId,
        home, away, status: m.status, picks, notes: parseNotes(m.notes),
      })
    } catch (err) {
      log.error('Failed to load match report:', err)
      setLoadError(friendlyError(err, 'Could not load this match.'))
    }
  }, [leagueId, matchId])

  useEffect(() => { void load() }, [load])

  useEffect(() => {
    if (!user?.id) { setIsCommissioner(false); return }
    LeagueService.isLeagueCommissioner(leagueId, user.id).then(setIsCommissioner).catch(() => setIsCommissioner(false))
  }, [leagueId, user?.id])

  // Finished, by whoever: there is nothing left to send.
  const finished = data?.status === 'completed' || data?.status === 'cancelled'
  useEffect(() => { if (finished) saveUnsent(user?.id, reportForm(matchId), null) }, [finished, user?.id, matchId])

  if (loadError) {
    return (
      <div className="page-reading text-center">
        <h1 className="font-sans text-sm tracking-normal text-muted-foreground">{loadError}</h1>
        <Button variant="outline" className="mt-3 min-h-11" onClick={() => void load()}>Retry</Button>
      </div>
    )
  }
  if (!data) return <LoadingScreen title="Loading match" />

  const { home, away, settings, picks, notes } = data
  const names: Record<TeamSide, string> = { home: home.name, away: away.name }
  const roster = (teamId: string): RosterMon[] => picks.filter(p => p.teamId === teamId).map(p => ({ pickId: p.id, pokemonId: p.pokemonId, name: p.pokemonName }))
  const rosters: Record<TeamSide, RosterMon[]> = { home: roster(home.id), away: roster(away.id) }
  const bringSize = settings.bringSize ?? (getPrepRules(data.formatId).doubles ? 4 : 6)
  const platform: MatchPlatform = settings.matchPlatform ?? 'both'
  const mySide: TeamSide | null = user?.id === home.ownerId ? 'home' : user?.id === away.ownerId ? 'away' : null
  const subs = notes.submissions ?? {}
  const confirmation = notes.confirmationStatus ?? 'none'
  const done = data.status === 'completed' || data.status === 'cancelled'
  const videos = [...new Map([subs.home, subs.away].flatMap(s => s?.report?.games ?? []).flatMap(g => {
    const video = parseYouTubeUrl(g.youtube?.url)
    return video ? [[video.videoId, { video, game: g.gameNumber }] as const] : []
  })).values()]
  const canSubmit = !done && (!!mySide || isCommissioner)

  const recordStats = async (games: GameResultInput[], gameKOs: SubmittedReport['gameKOs'], winnerTeamId: string | null) => {
    try {
      await MatchKOService.recordMatchStats({ matchId, homeTeamId: home.id, awayTeamId: away.id, games, gameKOs, picks, winnerTeamId })
    } catch (err) {
      // The result itself is saved; per-Pokemon stats are best effort.
      log.error('recordMatchStats failed:', err)
      notify.warning('Result saved', 'Per-Pokémon K/D could not be saved. The commissioner can re-enter it.')
    }
  }

  const side = mySide ?? 'home'
  /** Another device or tab has sent this side's result since the page was loaded: show it, never replace it unseen. */
  const showNewer = async () => {
    notify.warning('Not sent: there is a newer result', 'It was sent for your side since you opened this page. Check it above. Send yours again only if it should replace it.')
    await load()
  }
  const submit = async (games: ReportGame[], onSent: () => void) => {
    setSubmitting(true)
    try {
      // Before migration 069 this is the only check; from then on confirm_match_side decides, under its lock.
      const { data: now, error: nowError } = await supabase!.from('matches').select('notes').eq('id', matchId).single()
      if (nowError) throw nowError
      if (sentAt(parseNotes(now.notes).submissions?.[side]) !== sentAt(subs[side])) {
        await showNewer()
        return
      }
      const report = buildSubmittedReport(games, rosters)
      const series = seriesFromReport(games, home.id, away.id)
      const hasRosters = picks.length > 0
      const score = computeCanonicalScore(series, report.gameKOs, home.id, away.id, hasRosters)
      const homeWins = series.filter(g => g.winnerTeamId === home.id).length
      const awayWins = series.filter(g => g.winnerTeamId === away.id).length
      const winnerTeamId = homeWins > awayWins ? home.id : awayWins > homeWins ? away.id : null
      const warnings = games.flatMap(g => g.warnings.map(w => `Game ${g.gameNumber}: ${w}`))
      const replayUrls = Object.fromEntries(games.filter(g => g.replayUrl).map(g => [String(g.gameNumber), g.replayUrl!]))
      const { status } = await LeagueService.submitMatchResult(
        matchId,
        side === 'home' ? home.id : away.id,
        { homeScore: score.home, awayScore: score.away, winnerTeamId },
        replayUrls,
        { games: report.games, gameKOs: report.gameKOs, warnings },
        sentAt(subs[side]),
      )
      onSent()
      if (status === 'confirmed') {
        await recordStats(series, report.gameKOs, winnerTeamId)
        notify.success('Result confirmed', 'Standings are updated.')
      } else if (status === 'awaiting_approval') {
        notify.info('Sent to the commissioner', 'Both coaches agree. The commissioner approves it next.')
      } else if (status === 'disputed') {
        notify.warning('Results differ', 'Your result does not match your opponent\'s. The commissioner will decide.')
      } else {
        notify.success('Result submitted', 'Waiting for your opponent to confirm.')
      }
      await load()
    } catch (err) {
      if ((err as { code?: string }).code === 'PT409') return await showNewer()
      notify.error('Could not submit', friendlyError(err, 'Could not submit the result.'))
    } finally {
      setSubmitting(false)
    }
  }

  const approve = async (side: TeamSide) => {
    const sub = subs[side]
    if (!sub) return
    setApproving(side)
    try {
      await LeagueService.approveMatchResult(matchId, side)
      if (sub.report) await recordStats(seriesFromReport(sub.report.games, home.id, away.id), sub.report.gameKOs, sub.winnerTeamId)
      notify.success('Result approved', 'Standings are updated.')
      await load()
    } catch (err) {
      notify.error('Could not approve', friendlyError(err, 'Could not approve the result.'))
    } finally {
      setApproving(null)
    }
  }

  const statusPill = {
    none: <StatusPill tone="neutral">No result yet</StatusPill>,
    pending: <StatusPill tone="warn">Waiting for the other coach</StatusPill>,
    disputed: <StatusPill tone="bad">Disputed</StatusPill>,
    awaiting_approval: <StatusPill tone="warn">Waiting for the commissioner</StatusPill>,
    confirmed: <StatusPill tone="good">Confirmed</StatusPill>,
  }[done ? 'confirmed' : confirmation] ?? null

  const { match } = data
  const series = matchSeries(match, [])
  const colors = buildTeamColorMap(data.teamIds)
  const bannerSide = (side: TeamSide) => ({
    name: names[side],
    color: colors.get(data[side].id)?.hex ?? '#3b82f6',
    detail: data[side].coachDisplayName,
  })

  return (
    <div className="page-wide space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link href={`/league/${leagueId}/matchup/${matchId}`} className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground">
          <ArrowLeft aria-hidden className="h-4 w-4" />Match preview
        </Link>
        {statusPill}
      </div>
      <VsBanner
        as="h1"
        eyebrow={`Report result · Week ${match.weekNumber}`}
        home={bannerSide('home')}
        away={bannerSide('away')}
        you={mySide}
        score={match.status === 'completed' ? series ?? [match.homeScore, match.awayScore] : null}
        scoreLabel={series ? 'Series' : 'KOs'}
        winner={match.status !== 'completed' ? null : match.winnerTeamId === home.id ? 'home' : match.winnerTeamId === away.id ? 'away' : null}
        meta={[data.leagueName, ...matchFacts(match)]}
      />

      {(subs.home || subs.away) && (
        <HQCard>
          <SectionHeader title="Submitted results" hint={!done && (confirmation === 'awaiting_approval' || confirmation === 'disputed') ? 'The commissioner approves one side to finish the match.' : undefined} />
          <div className="mt-2 grid gap-3 md:grid-cols-2">
            {(['home', 'away'] as const).map(side => {
              const sub = subs[side]
              const series = sentSeries(sub)
              return (
                <div key={side} className="rounded-lg border p-3 text-sm">
                  <p className="font-semibold">{names[side]}</p>
                  {!sub ? <p className="text-muted-foreground">Not submitted yet.</p> : (
                    <>
                      <p className="tabular-nums">
                        {Array.isArray(series) && `Series ${series.join('–')} · `}KOs {home.name} {sub.homeScore}–{sub.awayScore} {away.name} · {sub.winnerTeamId === home.id ? home.name : sub.winnerTeamId === away.id ? away.name : 'no winner'} won
                      </p>
                      {sub.report?.games.map(g => (
                        <p key={g.gameNumber} className="text-xs text-muted-foreground">
                          Game {g.gameNumber}: {g.winner ? names[g.winner] : 'no winner'}
                          {shownReplayUrl(g.replayUrl) && <> · <a className="inline-flex items-center gap-0.5 text-primary hover:underline" href={shownReplayUrl(g.replayUrl)} target="_blank" rel="noopener noreferrer">replay<ExternalLink className="h-3 w-3" aria-hidden="true" /></a></>}
                          {g.youtube && <> · <a className="inline-flex items-center gap-0.5 text-primary hover:underline" href={g.youtube.url} target="_blank" rel="noopener noreferrer">video<ExternalLink className="h-3 w-3" aria-hidden="true" /></a></>}
                        </p>
                      ))}
                      {!!sub.warnings?.length && (
                        <ul className="mt-1 space-y-0.5 text-xs">
                          {sub.warnings.map(w => <li key={w} className="flex gap-1"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-600" aria-hidden="true" />{w}</li>)}
                        </ul>
                      )}
                      {isCommissioner && !done && (confirmation === 'awaiting_approval' || confirmation === 'disputed') && (sub.winnerTeamId || !bracketMatchId(data.match.notes)) && (
                        <Button size="sm" className="mt-2 min-h-11 sm:min-h-8" disabled={approving !== null} onClick={() => void approve(side)}>
                          <CheckCircle2 className="mr-1.5 h-4 w-4" aria-hidden="true" />Approve {names[side]}&apos;s result
                        </Button>
                      )}
                    </>
                  )}
                </div>
              )
            })}
          </div>
        </HQCard>
      )}

      {videos.length > 0 && (
        <HQCard>
          <SectionHeader title="Match videos" />
          <div className="mt-2 grid gap-4 md:grid-cols-2">
            {videos.map(({ video, game }) => (
              <div key={`${bookmarkKey}-${video.videoId}`} className="min-w-0 space-y-1">
                <p className="text-xs font-semibold text-muted-foreground">Game {game}</p>
                <VodPanel video={video} vods={vods} playerOpen={done} />
              </div>
            ))}
          </div>
        </HQCard>
      )}

      {done ? (
        <HQCard>
          <p className="text-sm">This match is {data.status}. <Link className="text-primary hover:underline" href={`/league/${leagueId}/matchup/${matchId}`}>See the recap</Link>.</p>
        </HQCard>
      ) : !canSubmit ? (
        <HQCard>
          {user
            ? <p className="text-sm text-muted-foreground">Only the two coaches and the commissioner can report this match.</p>
            : <p className="text-sm"><Link className="inline-flex min-h-11 items-center text-primary underline underline-offset-2" href={`/sign-in?redirect_url=${encodeURIComponent(`/league/${leagueId}/matchup/${matchId}/report`)}`}>Sign in to report this match</Link></p>}
        </HQCard>
      ) : (
        <>
        <h2 className="sr-only">Games</h2>
        <MatchReportWorkspace
          key={`${user?.id}:${matchId}`}
          unsent={user ? { userId: user.id, matchId, base: sentAt(subs[side]) } : undefined}
          vods={vods}
          names={names}
          rosters={rosters}
          bringSize={bringSize}
          platform={platform}
          leagueId={leagueId}
          koRules={settings.koRules}
          submitting={submitting}
          playoffBestOf={data.playoffBestOf}
          onSubmit={(games, onSent) => void submit(games, onSent)}
        />
        </>
      )}
    </div>
  )
}
