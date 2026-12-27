'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Binoculars, ExternalLink } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { EmptyState, HQCard, LoadingLine, MonChip, SectionHeader, StatusPill, TypeChip } from '@/components/team-hq/ui'
import { LeagueService } from '@/lib/league-service'
import { aggregateScouting, keyName, scoutGames, type ScoutReport } from '@/lib/scouting'

type Loaded = { report: ScoutReport; picks: Map<string, { name: string; pokemonId: string }> }

/**
 * Opponent scouting for the Matchup doc: who they brought, led with and
 * Terastallized, their K/D, and every past replay and VOD. Built only from
 * completed match reports (what was seen in play), never from their prep,
 * Build sets or team sheets.
 */
export function OpponentScouting({ leagueId, opponentTeamId, opponentName }: { leagueId: string; opponentTeamId: string; opponentName: string }) {
  const [data, setData] = useState<Loaded | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    setData(null)
    setFailed(false)
    LeagueService.getTeamScoutingData(opponentTeamId)
      .then(({ matches, legacy, picks }) => {
        if (active) setData({ report: aggregateScouting(scoutGames(matches, opponentTeamId, legacy)), picks })
      })
      .catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [opponentTeamId, attempt])

  const titleId = `scouting-${opponentTeamId}`
  const report = data?.report
  const name = (key: string) => keyName(key, data?.picks ?? new Map())
  const reports = report ? new Set(report.games.map(g => g.matchId)).size : 0

  return (
    <HQCard aria-labelledby={titleId}>
      <SectionHeader
        id={titleId}
        icon={Binoculars}
        title={`Scouting: ${opponentName}`}
        hint={report && report.gamesPlayed > 0 ? `${report.gamesPlayed} game${report.gamesPlayed === 1 ? '' : 's'} from ${reports} completed report${reports === 1 ? '' : 's'}` : 'From completed match reports'}
      />
      {failed ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <p>Could not load past match reports.</p>
          <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" onClick={() => setAttempt(n => n + 1)}>Retry</Button>
        </div>
      ) : !report ? (
        <LoadingLine text="Loading past match reports…" className="mt-3" />
      ) : report.gamesPlayed === 0 ? (
        <EmptyState className="mt-3" icon={Binoculars} text={`No completed match reports for ${opponentName} yet.`} hint="Scouting fills in from confirmed results with a replay, a video or a KO report." />
      ) : (
        <div className="mt-3 space-y-4">
          <ul className="divide-y" aria-label={`${opponentName} Pokémon seen in past games`}>
            {report.mons.map(m => {
              const pick = data?.picks.get(m.key)
              return (
                <li key={m.key} className="flex flex-col gap-1.5 py-2 sm:flex-row sm:items-center sm:gap-3">
                  <MonChip id={pick?.pokemonId ?? null} name={name(m.key)} className="self-start text-sm sm:w-48 sm:shrink-0" />
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="tabular-nums"><span className="font-semibold">Brought {m.broughtGames + m.seenGames}/{report.gamesPlayed}</span>{m.seenGames > 0 && <span className="text-muted-foreground"> ({m.seenGames} seen scoring or fainting)</span>}</span>
                    {report.leadGames > 0 && m.leads > 0 && <span className="tabular-nums text-muted-foreground">· Led {m.leads}/{report.leadGames}</span>}
                    <span className="tabular-nums text-muted-foreground">· KOs {m.direct + m.passive}{m.passive > 0 ? ` (${m.direct} direct, ${m.passive} passive)` : ''} · Fainted {m.faints}</span>
                    {m.tera.map((t, i) => (
                      <span key={i} className="inline-flex items-center gap-1"><TypeChip type={t.type} /><span className="text-muted-foreground">Tera, Week {t.week}</span></span>
                    ))}
                  </div>
                </li>
              )
            })}
          </ul>

          <div>
            <h4 className="text-xs font-semibold text-muted-foreground">Past games</h4>
            <ul className="mt-1 divide-y">
              {report.games.map(g => {
                const links = report.links.filter(l => l.matchId === g.matchId && l.gameNumber === g.gameNumber)
                return (
                  <li key={`${g.matchId}-${g.gameNumber}`} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-1.5 text-sm">
                    <Link href={`/league/${leagueId}/matchup/${g.matchId}`} className="inline-flex min-h-11 items-center font-medium underline-offset-2 hover:underline sm:min-h-0">
                      Week {g.weekNumber}{g.gameNumber ? ` · Game ${g.gameNumber}` : ''}
                    </Link>
                    {g.won !== null && <StatusPill tone="neutral">{g.won ? `${opponentName} won` : `${opponentName} lost`}</StatusPill>}
                    <span className="text-xs text-muted-foreground">{g.source === 'brought' ? 'Bring list' : 'Seen scoring or fainting'}</span>
                    <span className="ml-auto flex gap-1">
                      {links.map(l => (
                        <a key={l.url} href={l.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-xs font-medium text-primary underline-offset-2 hover:underline sm:min-h-8">
                          {l.kind === 'replay' ? 'Replay' : 'VOD'}<ExternalLink className="h-3 w-3" aria-hidden="true" /><span className="sr-only"> (opens in a new tab)</span>
                        </a>
                      ))}
                    </span>
                  </li>
                )
              })}
            </ul>
          </div>

          {report.inferredGames > 0 && (
            <p className="text-xs text-muted-foreground">Older reports have no bring list, so those games count only Pokémon seen scoring or fainting.</p>
          )}
          <p className="text-xs text-muted-foreground">Only what was seen in completed matches. {opponentName}&apos;s prep, Build sets and team sheets are never shown.</p>
        </div>
      )}
    </HQCard>
  )
}
