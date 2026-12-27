'use client'

import Link from 'next/link'
import { ExternalLink } from 'lucide-react'
import { CollapsibleBlock, MonChip, StatusPill, TypeChip } from '@/components/team-hq/ui'
import type { ScoutNote } from '@/lib/prep/scouting-book'
import { observedSet, type ScoutGame, type ScoutWeek } from '@/lib/scouting'
import { SourceMark } from './ScoutRosterRow'

export interface HistoryNote { name: string; pokemonId: string; week: ScoutNote['weeks'][string] }

const LINK = 'inline-flex min-h-11 items-center gap-1 rounded-md text-xs font-medium text-primary underline-offset-2 hover:underline sm:min-h-8'

function Outside({ href, label }: { href: string; label: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={LINK}>
      {label}<ExternalLink className="h-3 w-3" aria-hidden /><span className="sr-only"> (opens in a new tab)</span>
    </a>
  )
}

function Game({ game, monOf }: { game: ScoutGame; monOf: (key: string) => { name: string; pokemonId: string | null } }) {
  return (
    <section data-scout-game className="space-y-1.5">
      <h5 className="flex flex-wrap items-center gap-2 text-xs font-semibold">
        {game.gameNumber ? `Game ${game.gameNumber}` : 'Whole series'}
        {game.won !== null && <StatusPill tone="neutral">{game.won ? 'Won' : 'Lost'}</StatusPill>}
        <span className="font-normal text-muted-foreground">{game.source === 'brought' ? 'Bring list' : 'Seen scoring or fainting'}</span>
      </h5>
      <ul className="space-y-1.5">
        {game.mons.map(key => {
          const { name, pokemonId } = monOf(key)
          const stats = game.stats[key]
          const shown = observedSet([game], key)
          const set = [...shown.items, ...shown.abilities].map(o => o.value).concat(shown.moves.map(o => o.value).join(', ')).filter(Boolean).join(' · ')
          return (
            <li key={key} className="flex min-w-0 flex-col gap-1 sm:flex-row sm:items-start sm:gap-2">
              <span className="flex flex-wrap items-center gap-1.5 sm:w-72 sm:shrink-0">
                <MonChip id={pokemonId} name={name} />
                {game.leads.includes(key) && <StatusPill tone="neutral">Lead</StatusPill>}
                {shown.tera.map(t => <span key={t.value} className="inline-flex items-center gap-1 text-xs text-muted-foreground">Tera <TypeChip type={t.value.toLowerCase()} /></span>)}
              </span>
              <span className="min-w-0 break-words text-xs sm:pt-1">
                <span className="tabular-nums text-muted-foreground">KOs {(stats?.direct ?? 0) + (stats?.passive ?? 0)} · Deaths {stats?.faints ?? 0}</span>
                {set && <> · {set}</>}
              </span>
            </li>
          )
        })}
      </ul>
      {!game.revealed && <p className="text-xs text-muted-foreground">Moves/items not recorded for this report.</p>}
      {(game.replayUrl || game.vodUrl) && (
        <p className="flex flex-wrap gap-x-4">
          {game.replayUrl && <Outside href={game.replayUrl} label="Replay" />}
          {game.vodUrl && <Outside href={game.vodUrl} label="Video" />}
        </p>
      )}
    </section>
  )
}

/** The opponent's completed matches, latest week first: who they faced, the score and what they brought. */
export function ScoutHistory({ weeks, leagueId, teamName, monOf, notes }: {
  weeks: ScoutWeek[]
  leagueId: string
  teamName: (id: string) => string
  monOf: (key: string) => { name: string; pokemonId: string | null }
  /** My notes by week number. */
  notes: Record<number, HistoryNote[]>
}) {
  return (
    <ul className="divide-y">
      {weeks.map((w, i) => {
        const mine = notes[w.weekNumber] ?? []
        const result = w.result === 'won' ? 'Won' : w.result === 'lost' ? 'Lost' : ''
        return (
          <li key={w.matchId} data-scout-week={w.weekNumber} className="py-1">
            <CollapsibleBlock
              title={`Week ${w.weekNumber} vs ${teamName(w.opponentTeamId) || 'another team'}`}
              badge={(result || w.score) && (
                <StatusPill tone={w.result === 'won' ? 'good' : w.result === 'lost' ? 'bad' : 'neutral'} className="tabular-nums">
                  {[result, w.score?.join('-')].filter(Boolean).join(' ')}
                </StatusPill>
              )}
              defaultOpen={i === 0}
              headingLevel="h5"
              bodyClassName="space-y-3 pb-3"
            >
              {w.games.map(g => <Game key={g.gameNumber} game={g} monOf={monOf} />)}
              {!w.games.length && <p className="text-xs text-muted-foreground">No match report for this week. Moves/items not recorded.</p>}
              {mine.length > 0 && (
                <ul aria-label="Your notes" className="space-y-1 text-xs">
                  {mine.map(n => (
                    <li key={n.name} className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <SourceMark source="notes" /><MonChip id={n.pokemonId} name={n.name} tag={n.week.brought ? 'brought' : undefined} />
                      {n.week.note && <span className="min-w-0 break-words">{n.week.note}</span>}
                    </li>
                  ))}
                </ul>
              )}
              <Link href={`/league/${leagueId}/matchup/${w.matchId}`} className={LINK}>Open Week {w.weekNumber} match</Link>
            </CollapsibleBlock>
          </li>
        )
      })}
    </ul>
  )
}
