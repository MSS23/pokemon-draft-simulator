'use client'

import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { friendlyError } from '@/lib/friendly-error'
import { notify } from '@/lib/notifications'
import { readTradeReview, VETO_HOURS } from '@/lib/trade-rules'
import { WaiverService } from '@/lib/waiver-service'
import { isRunTime, nextWaiverRun, readWaiverRun, WEEKDAYS } from '@/lib/waiver-rules'
import type { ExtendedLeagueSettings } from '@/types'

type Save = (patch: Partial<ExtendedLeagueSettings>) => Promise<void>

const SELECT = 'min-h-11 w-full rounded-md border bg-background px-3 text-base sm:w-auto sm:text-sm'

function useSaver(save: Save) {
  const [saving, setSaving] = useState(false)
  return {
    saving,
    run: async (patch: Partial<ExtendedLeagueSettings>, done: string) => {
      setSaving(true)
      try {
        await save(patch)
        notify.success(done)
      } catch (err) {
        notify.error('Could not save', friendlyError(err, 'Reload and try again.'))
      } finally {
        setSaving(false)
      }
    },
  }
}

/** Whether the database can run veto windows and weekly waivers. Anything but 'ready' keeps them off. */
function useMovesReady() {
  const [state, setState] = useState<'checking' | 'ready' | 'missing' | 'unknown'>('checking')
  useEffect(() => {
    let live = true
    WaiverService.movesReady().then(ok => ok ? 'ready' as const : 'missing' as const, () => 'unknown' as const)
      .then(next => { if (live) setState(next) })
    return () => { live = false }
  }, [])
  return state
}

function NotReady({ id, state, what }: { id: string; state: ReturnType<typeof useMovesReady>; what: string }) {
  if (state === 'ready' || state === 'checking') return null
  return (
    <p id={id} role="status" className="text-sm text-amber-800 dark:text-amber-300">
      {state === 'missing'
        ? `${what} need a database update that is not installed yet (migration 066). You can turn them on after it is applied.`
        : `Could not check whether ${what.toLowerCase()} are available. Reload to try again.`}
    </p>
  )
}

/** Commissioner: what happens after both teams agree on a trade. */
export function TradeReviewSettings({ settings, save }: { settings: unknown; save: Save }) {
  const review = readTradeReview(settings)
  const { saving, run } = useSaver(save)
  const ready = useMovesReady()
  const value = review.requireApproval ? 'approval' : String(review.vetoHours)
  return (
    <Card>
      <CardHeader>
        <CardTitle>Trade review</CardTitle>
        <CardDescription>What happens after both teams agree.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        <Label htmlFor="trade-review" className="block text-sm">Accepted trades</Label>
        <select
          id="trade-review" className={SELECT} value={value} disabled={saving} aria-describedby="trade-review-ready"
          onChange={e => run(
            e.target.value === 'approval'
              ? { requireCommissionerApproval: true }
              : { requireCommissionerApproval: false, tradeVetoHours: Number(e.target.value) },
            'Trade review saved')}
        >
          {[...new Set<number>([...VETO_HOURS, review.vetoHours])].map(h => (
            <option key={h} value={h} disabled={h > 0 && ready !== 'ready'}>{h === 0 ? 'Go through at once' : `Go through after ${h} hours unless I veto`}</option>
          ))}
          <option value="approval">Wait until I approve</option>
        </select>
        <NotReady id="trade-review-ready" state={ready} what="Veto windows" />
        <p className="text-xs text-muted-foreground">A change applies to trades accepted from now on. Trades already in review keep the rule they were accepted under.</p>
      </CardContent>
    </Card>
  )
}

/** Commissioner: claims at once, or once a week with the worst record first. */
export function WaiverRunSettings({ leagueId, settings, timeZone, save }: { leagueId: string; settings: unknown; timeZone: string; save: Save }) {
  const run = readWaiverRun(settings)
  const [day, setDay] = useState(run.day)
  const [time, setTime] = useState(run.time)
  const [running, setRunning] = useState(false)
  const saver = useSaver(save)
  const ready = useMovesReady()
  const runNow = async () => {
    setRunning(true)
    try {
      const done = await WaiverService.runClaims(leagueId)
      notify.success('Claims processed', done === 1 ? '1 claim went through.' : `${done} claims went through.`)
    } catch (err) {
      notify.error('Claims not processed', friendlyError(err, 'Could not run the claims. Try again.'))
    } finally {
      setRunning(false)
    }
  }
  return (
    <div className="space-y-3 border-t pt-3">
      <Label htmlFor="waiver-mode" className="block text-sm">Claim order</Label>
      <select
        id="waiver-mode" className={SELECT} value={run.weekly ? 'inverse_standings' : 'fcfs'} disabled={saver.saving} aria-describedby="waiver-ready"
        onChange={e => saver.run({ waiverPriority: e.target.value as 'fcfs' | 'inverse_standings', waiverRunDay: day, waiverRunTime: isRunTime(time) ? time : run.time }, 'Claim order saved')}
      >
        <option value="fcfs">First come, first served, at once</option>
        <option value="inverse_standings" disabled={ready !== 'ready'}>Once a week, worst record first</option>
      </select>
      <NotReady id="waiver-ready" state={ready} what="Weekly claims" />
      {run.weekly && (
        <>
          {!(settings as ExtendedLeagueSettings | null)?.allowInSeasonWaivers && (
            <p role="alert" className="text-sm text-amber-800 dark:text-amber-300">
              In-season claims are off, so every weekly claim is refused once the first match has been played. Enable In-season claims above to keep the weekly run working.
            </p>
          )}
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <Label htmlFor="waiver-day" className="block text-sm">Day</Label>
              <select id="waiver-day" className={SELECT} value={day} onChange={e => setDay(Number(e.target.value))}>
                {WEEKDAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="waiver-time" className="block text-sm">Time ({timeZone.replace(/_/g, ' ')})</Label>
              <Input id="waiver-time" type="time" className="min-h-11" value={time} onChange={e => setTime(e.target.value)} />
            </div>
            <Button className="min-h-11" disabled={saver.saving || !isRunTime(time) || (day === run.day && time === run.time)} onClick={() => saver.run({ waiverRunDay: day, waiverRunTime: time }, 'Claim time saved')}>Save time</Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Next run: {nextWaiverRun(run, timeZone).toLocaleString(undefined, { timeZone, weekday: 'long', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}. It starts within about five minutes of that time.
          </p>
          <Button variant="outline" className="min-h-11" disabled={running || ready !== 'ready'} onClick={runNow}>{running ? 'Running...' : 'Run claims now'}</Button>
        </>
      )}
    </div>
  )
}
