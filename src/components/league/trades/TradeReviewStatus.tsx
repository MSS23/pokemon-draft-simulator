'use client'

import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { countdown, reviewState, type TradeReview } from '@/lib/trade-rules'
import type { TradeWithDetails } from '@/lib/trade-service'

/**
 * An accepted trade on its way to completion: waiting for the commissioner, or counting down its veto window.
 * When the window ends with this open, `onDue` asks the server to complete the trade; the server refuses what the cron
 * would refuse. A commissioner's tap is an approval, which may go past a roster lock or a deadline.
 */
export function TradeReviewStatus({ trade, review, canComplete, isCommissioner, onDue, onDecide }: {
  trade: TradeWithDetails
  review: TradeReview
  /** The viewer is in this trade or runs the league. */
  canComplete: boolean
  isCommissioner: boolean
  /** `auto`: nobody tapped. */
  onDue: (tradeId: string, auto?: boolean) => void
  onDecide: (tradeId: string, approved: boolean) => void
}) {
  const [now, setNow] = useState(Date.now)
  const asked = useRef(false)
  const state = reviewState(trade, review, now)
  const endsAt = state?.kind === 'window' ? state.endsAt : null

  useEffect(() => {
    if (endsAt === null) return
    const timer = setTimeout(() => setNow(Date.now()), Math.max(250, Math.min(endsAt - now, 60_000)))
    return () => clearTimeout(timer)
  }, [endsAt, now])

  // Only a window that ran out completes by itself. An old accepted trade in a league with no window waits for a tap.
  const windowEnded = state?.kind === 'due' && (!!trade.veto_ends_at || review.vetoHours > 0) && !trade.commissioner_approved
  useEffect(() => {
    if (!windowEnded || !canComplete || asked.current) return
    asked.current = true
    onDue(trade.id, true)
  }, [windowEnded, canComplete, onDue, trade.id])

  if (!state) return null
  return (
    <div className="space-y-2">
      <p className="text-sm" data-review-state={state.kind}>
        {state.kind === 'approval' && 'Waiting for the commissioner to approve.'}
        {state.kind === 'window' && <><strong className="tabular-nums">Completes in {countdown(state.endsAt - now)}</strong> unless the commissioner vetoes it.</>}
        {state.kind === 'due' && (windowEnded ? 'The veto window is over. This completes by itself in a few minutes, or when rosters unlock.' : 'Ready to complete.')}
      </p>
      <div className="flex flex-wrap gap-2">
        {state.kind === 'due' && canComplete && <Button className="min-h-11" onClick={() => isCommissioner ? onDecide(trade.id, true) : onDue(trade.id)}>Complete trade</Button>}
        {isCommissioner && state.kind !== 'due' && <Button className="min-h-11" onClick={() => onDecide(trade.id, true)}>{state.kind === 'window' ? 'Approve now' : 'Approve'}</Button>}
        {isCommissioner && state.kind !== 'due' && <Button variant="destructive" className="min-h-11" onClick={() => onDecide(trade.id, false)}>Veto</Button>}
      </div>
    </div>
  )
}
