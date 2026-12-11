'use client'

/**
 * DraftBoard — visual round-by-round grid of every pick.
 *
 * Rows = rounds (snake direction arrow per round), cols = teams in draft
 * order. Sticky team header row and round column; horizontal scroll with
 * snap on phones. Cells show sprite + name + cost; the live cell pulses, the
 * viewer's upcoming cells are outlined, skipped turns are marked, and
 * make-up rows (wishlist_then_skip drafts) are appended after the regular
 * rounds. Picks are placed by their turn (picks.pick_order), so a skipped
 * turn leaves its own cell empty instead of shifting later picks left.
 */

import { useMemo } from 'react'
import { ArrowLeft, ArrowRight } from 'lucide-react'
import { Pokemon } from '@/types'
import { getTeamColor } from '@/lib/team-colors'
import { cn } from '@/lib/utils'
import { formatPokemonName } from '@/utils/pokemon'
import { RoomSprite } from '@/components/draft/room/RoomSprite'
import { buildBoard, type RoomTeam } from '@/components/draft/room/room-logic'

interface DraftBoardProps {
  teams: Array<Pick<RoomTeam, 'id' | 'name' | 'draftOrder' | 'picks' | 'pickCosts' | 'pickTurns'> & { budgetRemaining?: number }>
  pokemon: Pokemon[]
  currentTurn: number
  maxRounds: number
  userTeamId?: string | null
  draftStatus: 'waiting' | 'drafting' | 'completed' | 'paused'
  /** wishlist_then_skip drafts: owed-pick queue (fetchMakeupQueue). */
  makeupQueue?: string[] | null
  /** Turns picked in the last ~8 s (useJustPicked). */
  justPicked?: ReadonlySet<number>
  /** 'auction': picks are purchases, placed under the winning team by roster index. */
  format?: 'snake' | 'auction'
  className?: string
}

const EMPTY_SET: ReadonlySet<number> = new Set()

export function DraftBoard({
  teams,
  pokemon,
  currentTurn,
  maxRounds,
  userTeamId,
  draftStatus,
  makeupQueue,
  justPicked = EMPTY_SET,
  format = 'snake',
  className,
}: DraftBoardProps) {
  const sorted = useMemo(() => [...teams].sort((a, b) => a.draftOrder - b.draftOrder), [teams])
  const rows = useMemo(
    () => buildBoard({
      teams: sorted.map(t => ({ ...t, budgetRemaining: t.budgetRemaining ?? 0 })),
      maxPicks: Math.max(maxRounds, 1),
      currentTurn,
      makeupQueue,
      viewerTeamId: userTeamId,
      live: draftStatus === 'drafting' || draftStatus === 'paused',
      snake: format !== 'auction',
    }),
    [sorted, maxRounds, currentTurn, makeupQueue, userTeamId, draftStatus, format]
  )
  const pokeMap = useMemo(() => new Map(pokemon.map(p => [p.id, p])), [pokemon])

  if (sorted.length === 0) return null

  return (
    <div className={cn('w-full', className)}>
      <div className="flex items-center justify-between mb-3 px-1">
        <h3 className="text-sm font-black uppercase tracking-[0.2em] text-foreground/80">Draft Board</h3>
        <div className="text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
          {maxRounds} {maxRounds === 1 ? 'Round' : 'Rounds'} · {sorted.length} Teams
        </div>
      </div>

      <div className="overflow-auto max-h-[75vh] rounded-xl border border-border bg-card/60 shadow-inner snap-x snap-mandatory md:snap-none">
        <table className="border-separate border-spacing-0 text-xs">
          <thead>
            <tr>
              <th scope="col" className="sticky left-0 top-0 z-30 bg-muted px-2 py-2 text-left text-[10px] uppercase tracking-[0.18em] text-muted-foreground font-bold border-b border-r border-border">
                Rd
              </th>
              {sorted.map(team => {
                const c = getTeamColor(team)
                return (
                  <th
                    key={team.id}
                    scope="col"
                    className="sticky top-0 z-20 bg-muted px-2 py-2 text-left whitespace-nowrap border-b border-l border-border"
                    style={{ boxShadow: `inset 0 -3px 0 0 ${c.base}` }}
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="inline-flex h-5 w-5 items-center justify-center rounded text-[10px] font-black" style={{ background: c.base, color: c.fg }}>
                        {team.draftOrder}
                      </span>
                      <span className={cn('font-semibold truncate max-w-[110px]', team.id === userTeamId && 'underline underline-offset-4 decoration-dotted')}>
                        {team.name}
                      </span>
                    </div>
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map(row => (
              <tr key={row.key} className={cn(row.makeup && 'bg-amber-50/40 dark:bg-amber-950/10')}>
                <th scope="row" className={cn(
                  'sticky left-0 z-10 px-2 py-1 text-left whitespace-nowrap border-t border-r border-border font-mono text-[11px]',
                  row.makeup ? 'bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-200' : 'bg-muted text-muted-foreground'
                )}>
                  <span className="inline-flex items-center gap-1">
                    {row.label}
                    {row.direction === 'forward' && <ArrowRight className="h-3 w-3" aria-label="left to right" />}
                    {row.direction === 'reverse' && <ArrowLeft className="h-3 w-3" aria-label="right to left" />}
                  </span>
                </th>
                {row.cells.map((cell, i) => {
                  const team = sorted[i]
                  const c = getTeamColor(team)
                  if (!cell) {
                    return <td key={team.id} className="border-t border-l border-border bg-muted/10" aria-hidden="true" />
                  }
                  const p = cell.pokemonId ? pokeMap.get(cell.pokemonId) : undefined
                  const fresh = cell.state === 'picked' && justPicked.has(cell.turn)
                  return (
                    <td
                      key={team.id}
                      data-testid={`cell-${cell.turn}`}
                      data-state={cell.state}
                      data-just-picked={fresh ? 'true' : undefined}
                      className={cn(
                        'snap-start border-t border-l border-border align-middle transition-[box-shadow,background-color] duration-700',
                        cell.state === 'current' && 'bg-primary/10 ring-2 ring-inset ring-primary/70 motion-safe:animate-pulse',
                        cell.state === 'skipped' && 'bg-muted/40',
                        cell.state === 'upcoming' && 'bg-muted/10',
                        cell.isViewerUpcoming && cell.state === 'upcoming' && 'outline outline-2 -outline-offset-2 outline-dashed outline-primary/60',
                        fresh && 'ring-2 ring-inset ring-amber-400 bg-amber-100/70 dark:bg-amber-900/30'
                      )}
                      style={cell.state === 'picked' && !fresh ? { background: `rgb(${c.rgb} / 0.08)` } : undefined}
                    >
                      {cell.state === 'picked' && cell.pokemonId ? (
                        <div className="flex items-center gap-1.5 px-1.5 py-1 min-w-[120px]">
                          <RoomSprite pokemonId={cell.pokemonId} name={p?.name} size={28} />
                          <div className="min-w-0 leading-tight">
                            <div className="font-semibold line-clamp-2 break-words text-[11px] max-w-[84px]" title={p ? formatPokemonName(p.name) : undefined}>{p ? formatPokemonName(p.name) : cell.pokemonId}</div>
                            <div className="font-mono text-[9px] text-muted-foreground">
                              {/* Auctions have no turn numbers (turn 0). */}
                              {[cell.turn > 0 ? `#${cell.turn}` : null, cell.cost != null ? `${cell.cost} pts` : null].filter(Boolean).join(' · ')}
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center justify-center min-h-[42px] min-w-[120px] px-1.5 font-mono text-[10px]">
                          {cell.state === 'current' ? (
                            <span className="text-primary font-bold">NOW</span>
                          ) : cell.state === 'skipped' ? (
                            <span className="text-muted-foreground line-through" title="Turn skipped">#{cell.turn} skipped</span>
                          ) : (
                            <span className={cn('text-muted-foreground', cell.isViewerUpcoming && 'text-primary font-semibold')}>{cell.turn > 0 ? `#${cell.turn}` : '—'}</span>
                          )}
                        </div>
                      )}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

export default DraftBoard
