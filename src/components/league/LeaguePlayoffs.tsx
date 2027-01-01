'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Lock, Trophy } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { PokemonSprite } from '@/components/ui/pokemon-sprite'
import { playoffMvp, type MvpTeam } from '@/lib/league-mvp'
import { LeagueService } from '@/lib/league-service'
import { notify } from '@/lib/notifications'
import { friendlyError } from '@/lib/friendly-error'
import { bestOf, foldResults, needsSync, playoffCard, rowsByBracketMatch, type PlayoffRow } from '@/lib/playoffs'
import type { Tournament } from '@/lib/tournament-service'
import { formatPokemonName } from '@/utils/pokemon'
import { leagueMvpQuery } from './league-mvp-query'
import { PlayoffBracket, type SeriesScore } from './PlayoffBracket'
import { ShareCard } from './ShareCard'

export interface LeaguePlayoffsProps {
  leagueId: string
  leagueName: string
  tournament: Tournament
  /** The league's matches; the playoff ones carry a bracketMatchId in their notes. */
  matches: PlayoffRow[]
  teams: MvpTeam[]
  colorOf: (teamId: string) => string
  isCommissioner: boolean
  /** The viewer's own team; Prep links open from its side. */
  myTeamId?: string | null
  /** The saved bracket changed; `matchesChanged` when league matches may have too. */
  onChange: (tournament: Tournament, matchesChanged: boolean) => void
  /** Opens the seeding dialog again (unlocked brackets only). */
  onReseed: () => void
}

/** The season's playoffs on the league page: seeding and lock, bracket, champion and share card. */
export function LeaguePlayoffs({ leagueId, leagueName, tournament, matches, teams, colorOf, isCommissioner, myTeamId, onChange, onReseed }: LeaguePlayoffsProps) {
  const [busy, setBusy] = useState(false)
  // Results coaches reported show for everyone at once; a commissioner's visit then saves them.
  const shown = useMemo(() => foldResults(tournament, matches), [tournament, matches])
  const rows = useMemo(() => rowsByBracketMatch(matches), [matches])
  const unlocked = shown.status === 'setup'

  const queryClient = useQueryClient()
  const changed = useCallback((t: Tournament, matchesChanged: boolean) => {
    onChange(t, matchesChanged)
    // Best performers and the playoffs MVP read the match reports a result can approve.
    if (matchesChanged) void queryClient.invalidateQueries({ queryKey: ['league-mvp'] })
  }, [onChange, queryClient])

  const run = useCallback(async (action: () => Promise<Tournament>, failed: string, matchesChanged: boolean) => {
    setBusy(true)
    try {
      changed(await action(), matchesChanged)
    } catch (err) {
      notify.error(failed, friendlyError(err, 'Please try again.'))
    } finally {
      setBusy(false)
    }
  }, [changed])

  // Once per visit, so a write that keeps failing cannot loop.
  const synced = useRef(false)
  useEffect(() => {
    if (!isCommissioner || synced.current || !needsSync(tournament, matches)) return
    synced.current = true
    LeagueService.syncPlayoffs(leagueId).then(t => changed(t, true)).catch(() => {})
  }, [changed, isCommissioner, leagueId, matches, tournament])

  const { data, isError, fetchStatus, isPending } = useQuery({ ...leagueMvpQuery(leagueId), enabled: !!shown.winner })
  // Never crown, or export a card, from totals that are being replaced: they may miss the final. Offline counts as loading.
  const loadingMvp = !!shown.winner && (isPending || fetchStatus !== 'idle')
  const mvp = useMemo(() => (data && !loadingMvp && !isError ? playoffMvp(data, teams) : null), [data, isError, loadingMvp, teams])
  const card = useMemo(
    () => playoffCard(leagueName, shown, mvp && { id: mvp.pokemonId, name: mvp.name, team: mvp.teamName, kos: mvp.kos }, colorOf),
    [leagueName, shown, mvp, colorOf])

  const fixtureFor = useCallback((id: string) => {
    const row = rows.get(id)
    if (!row) return undefined
    const [mine, theirs] = row.awayTeamId === myTeamId ? [row.awayTeamId, row.homeTeamId] : [row.homeTeamId, row.awayTeamId]
    return {
      prep: `/league/${leagueId}/prep?team=${mine}&opponent=${theirs}`,
      report: `/league/${leagueId}/matchup/${row.id}/report`,
      bestOf: bestOf(row),
    }
  }, [rows, leagueId, myTeamId])

  return (
    <div className="space-y-3">
      {shown.winner && (
        <section aria-label="Season Champion" data-champion className="flex flex-col gap-4 rounded-xl border border-yellow-600/40 bg-yellow-500/10 p-4 sm:flex-row sm:items-center">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <Trophy className="h-10 w-10 shrink-0 text-yellow-700 dark:text-yellow-400" aria-hidden />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-yellow-800 dark:text-yellow-300">Season Champion</p>
              <h2 className="break-words text-xl font-bold tracking-tight sm:text-2xl">{shown.winner.name}</h2>
            </div>
          </div>
          {mvp ? (
            <div className="flex min-w-0 items-center gap-3">
              <PokemonSprite pokemonId={mvp.pokemonId} pokemonName={mvp.name} className="h-14 w-14 shrink-0 object-contain" />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-yellow-800 dark:text-yellow-300">Playoffs MVP</p>
                <p className="break-words font-semibold">{formatPokemonName(mvp.name)}</p>
                <p className="break-words text-xs text-muted-foreground">{mvp.teamName} · {mvp.kos} KO{mvp.kos === 1 ? '' : 's'}</p>
              </div>
            </div>
          ) : !loadingMvp && (
            <p className="text-xs text-muted-foreground">{isError ? 'Match reports could not load, so no playoffs MVP is shown.' : 'No playoffs MVP: no playoff match report has KOs.'}</p>
          )}
        </section>
      )}
      <PlayoffBracket tournament={shown} busy={busy} fixtureFor={fixtureFor}
        onSwapSeeds={isCommissioner ? (a, b) => void run(() => LeagueService.swapPlayoffSeeds(leagueId, a, b), 'Seeds not swapped', false) : undefined}
        onReportResult={isCommissioner ? (id: string, winner: string, score: SeriesScore) => void run(() => LeagueService.reportPlayoffResult(leagueId, id, winner, score), 'Result not saved', true) : undefined} />
      {unlocked && (isCommissioner ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button className="h-11 max-sm:flex-1" disabled={busy} onClick={() => void run(() => LeagueService.lockPlayoffs(leagueId), 'Bracket not locked', true)}>
            <Lock className="mr-1.5 h-4 w-4" aria-hidden />Lock bracket
          </Button>
          <Button variant="outline" className="h-11 max-sm:flex-1" disabled={busy} onClick={onReseed}>Seed again</Button>
          <p className="text-xs text-muted-foreground">Locking fixes the seeds for good and creates the first matches.</p>
        </div>
      ) : <p className="text-xs text-muted-foreground">Seeds can still change until the commissioner locks the bracket.</p>)}
      {!unlocked && <ShareCard card={card} loading={loadingMvp} title={shown.winner ? 'Season champion card' : 'Playoff bracket card'} summary="A picture of the playoffs, to post anywhere." />}
    </div>
  )
}
