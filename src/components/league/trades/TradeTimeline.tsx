'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { createLogger } from '@/lib/logger'
import { TradeService, type TradeWithDetails } from '@/lib/trade-service'
import { cn } from '@/lib/utils'
import { formatPokemonName } from '@/utils/pokemon'

const log = createLogger('TradeTimeline')

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })

/** How a trade ended, or where it stands. */
export function tradeOutcome(t: TradeWithDetails): { label: string; tone: string } {
  if (t.status === 'completed') return { label: 'Completed', tone: 'bg-green-600' }
  if (t.status === 'accepted') return { label: 'In review', tone: 'bg-yellow-600' }
  if (t.status === 'countered') return { label: 'Countered', tone: 'bg-blue-600' }
  if (t.status === 'cancelled') return { label: 'Cancelled', tone: 'bg-muted-foreground' }
  if (t.status === 'rejected') return { label: t.commissioner_approved === false ? 'Vetoed' : 'Declined', tone: 'bg-red-600' }
  return { label: 'Offered', tone: 'bg-muted-foreground' }
}

/** When a trade last moved: completed, else answered, else offered. */
const movedAt = (t: TradeWithDetails) => Date.parse(t.completed_at ?? t.responded_at ?? t.proposed_at)
const newestFirst = (trades: TradeWithDetails[]) => [...trades].sort((a, b) => movedAt(b) - movedAt(a))

/** Trades newest first: who sent what, how it ended and on which days. */
export function TradeTimeline({ trades, nameOf }: { trades: TradeWithDetails[]; nameOf: (pickId: string) => string | undefined }) {
  const mons = (ids: string[]) => ids.map(id => nameOf(id)).map(n => n ? formatPokemonName(n) : 'a dropped Pokémon').join(', ') || 'nothing'
  return (
    <ol className="space-y-4 border-l pl-4" aria-label="Trade history">
      {newestFirst(trades).map(t => {
        const { label, tone } = tradeOutcome(t)
        return (
          <li key={t.id} className="relative min-w-0 text-sm">
            <span className={cn('absolute -left-[1.3125rem] top-1.5 h-2.5 w-2.5 rounded-full', tone)} aria-hidden="true" />
            <p className="break-words font-medium">{t.teamAName ?? 'A team'} and {t.teamBName ?? 'a team'}</p>
            <p className="break-words">{t.teamAName ?? 'A team'} sends {mons(t.team_a_gives)}</p>
            <p className="break-words">{t.teamBName ?? 'A team'} sends {mons(t.team_b_gives)}</p>
            <p className="text-xs text-muted-foreground">
              <span className="font-semibold text-foreground">{label}</span>
              {' · '}{t.counter_to_id ? 'counter-offer ' : 'offered '}{day(t.proposed_at)}
              {t.responded_at && ` · answered ${day(t.responded_at)}`}
              {t.completed_at && ` · completed ${day(t.completed_at)}`}
            </p>
            {t.status !== 'completed' && t.commissioner_notes && <p className="break-words text-xs text-muted-foreground">{t.commissioner_notes}</p>}
          </li>
        )
      })}
    </ol>
  )
}

/** League hub card: the latest answered trades. Nothing is drawn when there are none or they cannot be read. */
export function LeagueTradeHistory({ leagueId, limit = 5 }: { leagueId: string; limit?: number }) {
  const [data, setData] = useState<{ trades: TradeWithDetails[]; names: Map<string, string> } | null>(null)
  useEffect(() => {
    let live = true
    const load = async () => {
      // The service sorts by offer date; the latest five are by when they were decided.
      const trades = newestFirst((await TradeService.getLeagueTrades(leagueId)).filter(t => t.status !== 'proposed')).slice(0, limit)
      const ids = trades.flatMap(t => [...t.team_a_gives, ...t.team_b_gives])
      const { data: picks } = supabase && ids.length
        ? await supabase.from('picks').select('id, pokemon_name').in('id', ids)
        : { data: [] }
      if (live) setData({ trades, names: new Map((picks ?? []).map(p => [p.id, p.pokemon_name])) })
    }
    load().catch(err => log.warn('Could not load trade history', err))
    return () => { live = false }
  }, [leagueId, limit])

  if (!data?.trades.length) return null
  return (
    <section className="rounded-xl border bg-card p-4">
      <h2 className="section-heading pb-3">Trade history</h2>
      <TradeTimeline trades={data.trades} nameOf={id => data.names.get(id)} />
      <Link href={`/league/${leagueId}/trades`} className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold text-primary">All trades</Link>
    </section>
  )
}
