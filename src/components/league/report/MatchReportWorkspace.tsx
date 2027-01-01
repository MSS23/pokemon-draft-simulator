'use client'

import { useEffect, useRef, useState } from 'react'
import { ExternalLink, Loader2, Plus, Video } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { HQCard, SectionHeader } from '@/components/team-hq/ui'
import { cn } from '@/lib/utils'
import { readUnsent, saveUnsent } from '@/lib/unsent-input'
import { parseYouTubeUrl } from '@/lib/match-video'
import {
  assignSides, cycleCredit, parseShowdownLog,
  type KORules, type ParsedGame, type Side,
} from '@/lib/showdown-replay'
import { emptyGame, fromParsedGame, gameErrors, type ReportGame, type RosterMon, type TeamSide } from '@/lib/match-report'
import { gamesWon, isFinalSeries } from '@/lib/playoffs'
import { KOMatrix } from './KOMatrix'
import { ShowdownReview } from './ShowdownReview'
import type { VodBookState } from '@/components/prep/useVodBook'
import { VodPanel } from './VodPanel'

export type MatchPlatform = 'showdown' | 'switch' | 'both'

interface GameState {
  report: ReportGame
  parsed?: ParsedGame
  homeSide?: Side
  sidesConfident?: boolean
}

const MAX_GAMES = 5

/** Name of a match's unsent report in `unsent-input`. */
export const reportForm = (matchId: string) => `report:${matchId}`

/** The saved games, or null when they are damaged or name a Pokemon that has left these rosters. */
function readGames(raw: unknown, rosters: Record<TeamSide, RosterMon[]>): GameState[] | null {
  const games = (raw as { games?: GameState[] } | null)?.games
  if (!Array.isArray(games) || !games.length || games.length > MAX_GAMES) return null
  const known = new Set([...rosters.home, ...rosters.away].map(r => r.pickId))
  const fits = (key: unknown) => typeof key === 'string' && (key.startsWith('species:') || known.has(key))
  try {
    const usable = games.every(({ report: r, parsed }) => [...r.brought.home, ...r.brought.away].every(fits) && Array.isArray(r.warnings)
      && r.events.every(e => fits(e.victim) && (e.killer === undefined || fits(e.killer))) && Object.keys(r.quick ?? {}).every(fits)
      && (!parsed || (Array.isArray(parsed.warnings) && !!parsed.players)))
    return usable ? games : null
  } catch { return null }
}

/** Fetches a replay through /api/replay/parse (SSRF-checked server side) and parses it here. */
async function loadReplay(url: string, leagueId: string | undefined): Promise<{ log: string; replayUrl: string; id: string }> {
  const res = await fetch('/api/replay/parse', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, leagueId }),
  })
  const body = await res.json().catch(() => ({})) as { replay?: { log: string; replayUrl: string; id: string }; error?: string }
  if (!res.ok || !body.replay) throw new Error(body.error || 'Could not read that replay.')
  return body.replay
}

/**
 * One match report: a tab per game, each from a Showdown replay (parsed and
 * reviewed) or a YouTube VOD / no video (KO matrix). Layout: player left and
 * panel right from lg, stacked on phones.
 */
export function MatchReportWorkspace({ names, rosters, bringSize, platform, leagueId, koRules, submitting, onSubmit, vods, playoffBestOf, unsent }: {
  names: Record<TeamSide, string>
  rosters: Record<TeamSide, RosterMon[]>
  bringSize: number
  platform: MatchPlatform
  leagueId?: string
  koRules?: Partial<KORules>
  submitting?: boolean
  onSubmit: (games: ReportGame[]) => void
  /** My private bookmarks on this match's videos; null when signed out. */
  vods?: VodBookState | null
  /** A season playoff match: only a finished series of this length can be sent. */
  playoffBestOf?: number
  /** Whose report this is and for which match: it is kept in this browser until it is sent. Another owner needs another `key`. */
  unsent?: { userId: string; matchId: string }
}) {
  const [restored, setRestored] = useState(() => unsent ? readGames(readUnsent(unsent.userId, reportForm(unsent.matchId)), rosters) : null)
  const [games, setGames] = useState<GameState[]>(restored ?? [{ report: emptyGame(1) }])
  const unsentUser = unsent?.userId, unsentMatch = unsent?.matchId
  const kept = useRef(games)
  useEffect(() => {
    if (!unsentUser || !unsentMatch || kept.current === games) return // as opened: nothing was entered
    kept.current = games
    saveUnsent(unsentUser, reportForm(unsentMatch), { games })
  }, [unsentUser, unsentMatch, games])
  const [active, setActive] = useState(0)
  const [replayInput, setReplayInput] = useState('')
  const [videoInput, setVideoInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [inputError, setInputError] = useState<string | null>(null)
  const [manual, setManual] = useState(!!restored) // a game with only a winner would stay folded away

  const current = games[active]
  const setCurrent = (next: GameState) => setGames(gs => gs.map((g, i) => (i === active ? next : g)))
  const rosterEntries = (team: TeamSide) => rosters[team].map(r => ({ id: r.pickId, name: r.name }))

  const toReport = (parsed: ParsedGame, homeSide: Side, base: ReportGame) => ({
    ...fromParsedGame(parsed, homeSide, rosters, base.gameNumber),
    ...(base.youtube ? { youtube: base.youtube } : {}),
  })

  const readReplay = async () => {
    setInputError(null)
    setBusy(true)
    try {
      const replay = await loadReplay(replayInput, leagueId)
      const first = parseShowdownLog(replay.log, { rules: koRules })
      const { homeSide, confident } = assignSides(first, { roster: rosterEntries('home') }, { roster: rosterEntries('away') })
      const awaySide: Side = homeSide === 'p1' ? 'p2' : 'p1'
      const parsed = {
        ...parseShowdownLog(replay.log, { rules: koRules, rosters: { [homeSide]: rosterEntries('home'), [awaySide]: rosterEntries('away') } }),
        replayId: replay.id,
        replayUrl: replay.replayUrl,
      }
      setCurrent({ parsed, homeSide, sidesConfident: confident, report: toReport(parsed, homeSide, current.report) })
      setReplayInput('')
    } catch (err) {
      setInputError(err instanceof Error ? err.message : 'Could not read that replay.')
    } finally {
      setBusy(false)
    }
  }

  const addVideo = () => {
    const video = parseYouTubeUrl(videoInput)
    if (!video) {
      setInputError('Paste a YouTube link (youtube.com/watch, youtu.be, shorts or live).')
      return
    }
    setInputError(null)
    setCurrent({ ...current, report: { ...current.report, youtube: video } })
    setVideoInput('')
  }

  const swapSides = () => {
    if (!current.parsed || !current.homeSide) return
    const homeSide: Side = current.homeSide === 'p1' ? 'p2' : 'p1'
    // Roster warnings depend on the sides, so rebuild them from the new mapping.
    const warnings = current.parsed.warnings.filter(w => !w.includes('drafted roster'))
    const parsed = { ...current.parsed, warnings }
    const report = toReport(parsed, homeSide, current.report)
    const offRoster = (team: TeamSide) => report.brought[team].filter(k => k.startsWith('species:'))
      .map(k => `${k.slice('species:'.length)} is not on ${names[team]}'s drafted roster. A commissioner should check it.`)
    report.warnings = [...warnings, ...offRoster('home'), ...offRoster('away')]
    setCurrent({ parsed, homeSide, sidesConfident: true, report })
  }

  const cycle = (i: number) => {
    if (!current.parsed || !current.homeSide) return
    const parsed = cycleCredit(current.parsed, i)
    setCurrent({ ...current, parsed, report: { ...toReport(parsed, current.homeSide, current.report), warnings: current.report.warnings } })
  }

  const clearGame = () => setCurrent({ report: emptyGame(current.report.gameNumber) })

  const addGame = () => {
    setGames(gs => [...gs, { report: emptyGame(gs.length + 1) }])
    setActive(games.length)
  }

  const removeLastGame = () => {
    if (games.length <= 1) return
    setGames(gs => gs.slice(0, -1).map((g, i) => ({ ...g, report: { ...g.report, gameNumber: i + 1 } })))
    setActive(a => Math.min(a, games.length - 2))
  }

  const startOver = () => {
    const fresh = [{ report: emptyGame(1) }]
    kept.current = fresh
    if (unsent) saveUnsent(unsent.userId, reportForm(unsent.matchId), null)
    setRestored(null)
    setGames(fresh)
    setActive(0)
    setManual(false)
  }

  const errors = games.flatMap(g => gameErrors(g.report, bringSize))
  const [homeWins, awayWins] = gamesWon(games.map(g => g.report))
  const unfinished = !!playoffBestOf && !isFinalSeries(playoffBestOf, homeWins, awayWins)
  const showdownFirst = platform !== 'switch'
  const hasData = ({ parsed, report: r }: GameState) => !!parsed || !!r.youtube || r.brought.home.length > 0 || r.brought.away.length > 0
  const hasGame = hasData(current)
  const entryOpen = !current.parsed && (hasGame || manual)

  const replayForm = (
    <form className="space-y-1.5" onSubmit={e => { e.preventDefault(); void readReplay() }}>
      <label htmlFor="replay-url" className="text-sm font-medium">Showdown replay link</label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input id="replay-url" inputMode="url" placeholder="https://replay.pokemonshowdown.com/…" value={replayInput} onChange={e => setReplayInput(e.target.value)} className="placeholder:text-sm" />
        <Button type="submit" disabled={busy || !replayInput.trim()} className="h-11 shrink-0 md:h-10">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : 'Read replay'}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">Private replays work: paste the full link ending in pw.</p>
    </form>
  )

  const videoForm = (
    <form className="space-y-1.5" onSubmit={e => { e.preventDefault(); addVideo() }}>
      <label htmlFor="vod-url" className="text-sm font-medium">YouTube video of the game</label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input id="vod-url" inputMode="url" placeholder="https://youtu.be/…?t=90" value={videoInput} onChange={e => setVideoInput(e.target.value)} className="placeholder:text-sm" />
        <Button type="submit" variant={showdownFirst ? 'outline' : 'default'} disabled={!videoInput.trim()} className="h-11 shrink-0 md:h-10">Add video</Button>
      </div>
      <p className="text-xs text-muted-foreground">Add a timestamp (?t=1m30s) to start where the game starts.</p>
    </form>
  )

  return (
    <div className="space-y-3">
      {restored && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted p-3 text-sm">
          <p>This is the report you did not send.</p>
          <Button size="sm" variant="outline" className="min-h-11 sm:min-h-8" onClick={startOver}>Start over</Button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Games">
        {games.map((g, i) => (
          <Button key={i} aria-pressed={i === active} size="sm" variant={i === active ? 'default' : 'outline'} className="min-h-11 sm:min-h-8" onClick={() => setActive(i)}>
            Game {i + 1}{g.report.winner ? ` · ${names[g.report.winner]}` : ''}
          </Button>
        ))}
        {games.length < (playoffBestOf ?? MAX_GAMES) && (
          <Button size="sm" variant="ghost" className="min-h-11 sm:min-h-8" onClick={addGame}><Plus className="mr-1 h-4 w-4" aria-hidden="true" />Add game</Button>
        )}
        {games.length > 1 && (
          <Button size="sm" variant="ghost" className="min-h-11 text-muted-foreground sm:min-h-8" onClick={removeLastGame}>Remove game {games.length}</Button>
        )}
      </div>

      <div className={cn('grid grid-cols-1 gap-4', (current.report.youtube || current.parsed) && 'lg:grid-cols-[55fr_45fr]')}>
        {(current.report.youtube || current.parsed) && (
          <div className="space-y-2 lg:sticky lg:top-[60px] lg:self-start">
            {current.report.youtube && <VodPanel key={current.report.youtube.videoId} video={current.report.youtube} vods={vods} playerOpen />}
            {current.parsed?.replayUrl && (
              <HQCard>
                <p className="text-sm font-semibold">{current.parsed.players.p1} vs {current.parsed.players.p2}</p>
                <p className="text-xs text-muted-foreground">{current.parsed.format} · {current.parsed.turns} turns{current.parsed.bestOf ? ` · Game ${current.parsed.bestOf.game} of ${current.parsed.bestOf.of}` : ''}</p>
                <a href={current.parsed.replayUrl} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex min-h-11 items-center gap-1 text-sm text-primary underline-offset-2 hover:underline sm:min-h-0">
                  Watch the replay <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              </HQCard>
            )}
            {!current.parsed && current.report.youtube && (
              <Button size="sm" variant="ghost" className="min-h-11 sm:min-h-8" onClick={() => setCurrent({ ...current, report: { ...current.report, youtube: undefined } })}>Remove video</Button>
            )}
          </div>
        )}

        <div className="min-w-0 space-y-3">
          {!current.parsed && !current.report.youtube && (
            <HQCard>
              <SectionHeader icon={Video} title={`Add game ${current.report.gameNumber}`} hint={platform === 'switch' ? 'Played on Switch? Add the video, or enter the KOs by hand.' : 'Played on Showdown? The replay fills everything in.'} />
              <div className="mt-3 space-y-4">
                {showdownFirst ? <>{replayForm}{platform === 'both' && videoForm}</> : <>{videoForm}{replayForm}</>}
                {!entryOpen && (
                  <Button variant="link" className="h-auto min-h-11 p-0 sm:min-h-0" onClick={() => setManual(true)}>No replay or video? Enter it by hand</Button>
                )}
              </div>
              {inputError && <p role="alert" className="mt-2 text-sm text-destructive">{inputError}</p>}
            </HQCard>
          )}

          {current.parsed && current.homeSide && (
            <>
              {!current.sidesConfident && (
                <p role="status" className="rounded-lg border border-amber-500/50 bg-amber-500/10 p-2 text-sm">
                  We couldn&apos;t tell which player is {names.home}. Check the names below and swap sides if needed.
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                {names.home} = {current.parsed.players[current.homeSide]} · {names.away} = {current.parsed.players[current.homeSide === 'p1' ? 'p2' : 'p1']}
              </p>
              <ShowdownReview game={current.report} names={names} rosters={rosters} bringSize={bringSize} onCycle={cycle} onSwapSides={swapSides} />
              <Button size="sm" variant="ghost" className="min-h-11 sm:min-h-8" onClick={clearGame}>Use a different replay</Button>
            </>
          )}

          {(entryOpen || (!current.parsed && current.report.youtube)) && (
            <KOMatrix game={current.report} names={names} rosters={rosters} bringSize={bringSize} onChange={report => setCurrent({ ...current, report })} />
          )}
        </div>
      </div>

      {/* On a phone it stays in view once there is something to send; before that it would cover the replay field. */}
      <HQCard className={cn(games.some(g => hasData(g) || g.report.winner) && 'sticky bottom-0 max-md:bottom-[var(--mobile-nav-height)] z-10 md:static')}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-sm font-semibold tabular-nums">Series: {names.home} {homeWins}–{awayWins} {names.away}</p>
            {unfinished && <p className="text-xs text-muted-foreground">Playoff best of {playoffBestOf}: send it once one team has won {Math.ceil(playoffBestOf / 2)}.</p>}
            {errors.length > 0 && <p className="text-xs text-muted-foreground">{errors[0]}{errors.length > 1 ? ` (+${errors.length - 1} more)` : ''}</p>}
          </div>
          <Button disabled={errors.length > 0 || submitting || unfinished || homeWins === awayWins} className="min-h-11 sm:min-h-9" onClick={() => { setRestored(null); onSubmit(games.map(g => g.report)) }}>
            {submitting ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            Submit result
          </Button>
        </div>
      </HQCard>
    </div>
  )
}
