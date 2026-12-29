import type { StandingsTiebreak } from '@/lib/league-standings'
import { waiverOrderRule, type PriorityRow } from '@/lib/waiver-rules'
import { cn } from '@/lib/utils'

/** When claims are processed and who goes first. */
export function WaiverOrder({ order, tiebreak, myTeamId, nextRun, timeZone }: { order: PriorityRow[]; tiebreak: StandingsTiebreak; myTeamId: string | null; nextRun: Date; timeZone: string }) {
  const mine = order.findIndex(r => r.teamId === myTeamId) + 1
  return (
    <section className="space-y-3 rounded-xl border bg-card p-4" aria-labelledby="waiver-order">
      <div>
        <h2 id="waiver-order" className="section-heading">Waiver order</h2>
        <p className="text-sm">
          Claims are processed{' '}
          <time dateTime={nextRun.toISOString()} className="font-semibold">
            {nextRun.toLocaleString(undefined, { timeZone, weekday: 'long', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
          </time>{' '}
          ({timeZone.replace(/_/g, ' ')}).{mine > 0 && <> You are <strong>number {mine}</strong> of {order.length}.</>}
        </p>
      </div>
      {order.length === 0 && <p role="alert" className="text-sm text-destructive">The order did not load. Reload to try again.</p>}
      <ol className="grid gap-x-4 sm:grid-cols-2 lg:grid-cols-3">
        {order.map((r, i) => (
          <li key={r.teamId} className={cn('flex min-w-0 items-baseline gap-2 border-t py-1.5 text-sm', r.teamId === myTeamId && 'font-semibold')}>
            <span className="w-5 shrink-0 text-right tabular-nums text-muted-foreground">{i + 1}</span>
            <span className="min-w-0 flex-1 break-words">{r.name}{r.teamId === myTeamId && ' (you)'}</span>
            <span className="shrink-0 tabular-nums text-muted-foreground">{r.wins}-{r.losses}{r.draws > 0 && `-${r.draws}`}</span>
          </li>
        ))}
      </ol>
      <p className="text-xs text-muted-foreground">
        {waiverOrderRule(tiebreak)} Every team&apos;s first claim is processed before any second claim.
      </p>
    </section>
  )
}
