'use client'

import { useId, useMemo, useState } from 'react'
import { CalendarClock, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { LeagueService } from '@/lib/league-service'
import { notify } from '@/lib/notifications'
import {
  MAX_PROPOSED_TIMES, openProposal, readReschedule, RescheduleUnavailableError, rescheduleOptions,
  type RescheduleAction, type RescheduleContext,
} from '@/lib/match-reschedule'

/** ISO timestamp -> value for a datetime-local input (local time, minutes precision). */
export function toDatetimeLocal(iso: string | null): string {
  const d = iso ? new Date(iso) : new Date()
  if (isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** A match time in the viewer's zone, with the zone named. */
export const matchTimeLabel = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })

type Side = { id: string; name: string; ownerId: string | null }

/**
 * Two-sided rescheduling on the matchup page: a coach proposes up to 3 times,
 * the other coach accepts one, the commissioner sets the time directly. The
 * reschedule_match RPC enforces every rule; this only shows what will succeed.
 */
export function RescheduleProposals({ match, userId, isCommissioner, onChange }: {
  match: { id: string; status: string; scheduledDate: string | null; notes: string | null; homeTeam: Side; awayTeam: Side }
  userId: string | null
  isCommissioner: boolean
  onChange: (next: { scheduledDate: string | null; notes: string }) => void
}) {
  const uid = useId()
  const [mode, setMode] = useState<'idle' | 'propose' | 'set'>('idle')
  const [times, setTimes] = useState<string[]>(['', '', ''])
  const [setTime, setSetTime] = useState('')
  const [busy, setBusy] = useState(false)
  const [unavailable, setUnavailable] = useState(false)

  const notes = useMemo(() => LeagueService.parseMatchNotes(match.notes), [match.notes])
  const state = useMemo(() => readReschedule(notes), [notes])
  const ctx: RescheduleContext = {
    userId,
    homeTeamId: match.homeTeam.id,
    awayTeamId: match.awayTeam.id,
    homeOwnerId: match.homeTeam.ownerId,
    awayOwnerId: match.awayTeam.ownerId,
    commissionerId: isCommissioner ? userId : null,
    matchStatus: match.status,
    now: Date.now(),
  }
  const opts = rescheduleOptions(state, ctx)
  const open = openProposal(state)
  const teamName = (teamId: string) => (teamId === match.homeTeam.id ? match.homeTeam.name : match.awayTeam.name)
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone

  // Only the two coaches and the commissioner see proposals.
  if (!opts.canPropose && !opts.canSet) return null

  const run = async (action: RescheduleAction, done: (scheduledDate: string | null) => void) => {
    setBusy(true)
    try {
      const res = await LeagueService.rescheduleAction(match.id, action)
      onChange({ scheduledDate: res.scheduledDate, notes: JSON.stringify({ ...notes, ...res.notes }) })
      setMode('idle')
      done(res.scheduledDate)
    } catch (err) {
      if (err instanceof RescheduleUnavailableError) {
        setUnavailable(true)
        setMode('idle')
      }
      notify.error('Reschedule failed', err instanceof Error ? err.message : 'Try again')
    } finally {
      setBusy(false)
    }
  }

  const propose = () => {
    const picked = times.filter(Boolean).map(t => new Date(t).toISOString())
    void run({ kind: 'propose', times: picked }, () => {
      const other = teamName(ctx.userId === match.homeTeam.ownerId ? match.awayTeam.id : match.homeTeam.id)
      notify.success('Times proposed', `Waiting for ${other} to pick one.`)
      setTimes(['', '', ''])
    })
  }

  const accept = (time: string) => {
    if (!open) return
    void run({ kind: 'accept', proposalId: open.id, time }, at => notify.success('Match rescheduled', at ? matchTimeLabel(at) : undefined))
  }

  const commit = () => {
    const iso = setTime ? new Date(setTime).toISOString() : null
    void run({ kind: 'set', time: iso }, at => notify.success('Match time set', at ? matchTimeLabel(at) : 'No date set'))
  }

  const proposedCount = times.filter(Boolean).length
  const btn = 'min-h-11 sm:min-h-8'

  return (
    <div className="mx-auto mt-2 w-full max-w-sm space-y-2 text-left text-xs">
      {open && (
        <div className="rounded-lg border bg-muted/40 p-2" aria-live="polite">
          <p className="font-medium">{teamName(open.byTeamId)} proposed {open.times.length === 1 ? 'a new time' : 'new times'}</p>
          <ul className="mt-1 space-y-1">
            {open.times.map(t => (
              <li key={t} className="flex flex-wrap items-center justify-between gap-2">
                <time dateTime={t} className="tabular-nums">{matchTimeLabel(t)}</time>
                {opts.canAccept && (
                  <Button size="sm" className={btn} disabled={busy} onClick={() => accept(t)}>Accept</Button>
                )}
              </li>
            ))}
          </ul>
          {opts.waitingOnOther && <p className="mt-1 text-muted-foreground">Waiting for {teamName(open.byTeamId === match.homeTeam.id ? match.awayTeam.id : match.homeTeam.id)} to pick one.</p>}
        </div>
      )}

      {mode === 'idle' && (
        <div className="flex flex-wrap justify-center gap-1">
          {opts.canPropose && !unavailable && (
            <Button variant="ghost" size="sm" className={btn} onClick={() => setMode('propose')}>
              <CalendarClock className="mr-1 h-3.5 w-3.5" aria-hidden="true" />{open ? 'Propose other times' : 'Propose new times'}
            </Button>
          )}
          {opts.canSet && (
            <Button variant="ghost" size="sm" className={btn} onClick={() => { setSetTime(toDatetimeLocal(match.scheduledDate)); setMode('set') }}>
              <CalendarClock className="mr-1 h-3.5 w-3.5" aria-hidden="true" />Set time
            </Button>
          )}
        </div>
      )}

      {unavailable && opts.canPropose && !opts.canSet && (
        <p className="text-muted-foreground">Proposing times is not live yet. Ask the commissioner to set the time.</p>
      )}

      {mode === 'propose' && (
        <fieldset className="space-y-2 rounded-lg border p-2">
          <legend className="px-1 font-medium">Propose up to {MAX_PROPOSED_TIMES} times</legend>
          {times.map((value, i) => (
            <div key={i}>
              <label htmlFor={`${uid}-time-${i + 1}`} className="mb-0.5 block text-muted-foreground">Option {i + 1}{i === 0 ? '' : ' (optional)'}</label>
              <Input
                id={`${uid}-time-${i + 1}`}
                name={`reschedule-time-${i + 1}`}
                type="datetime-local"
                value={value}
                onChange={e => setTimes(prev => prev.map((v, j) => (j === i ? e.target.value : v)))}
                className="h-11 w-full text-base sm:h-8 sm:text-xs"
              />
            </div>
          ))}
          <p className="text-muted-foreground">Times in your time zone ({zone.replace(/_/g, ' ')}). The other coach sees them in theirs.</p>
          <div className="flex flex-wrap gap-1">
            <Button size="sm" className={btn} disabled={busy || proposedCount === 0} onClick={propose}>
              {busy && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" aria-hidden="true" />}Send proposal
            </Button>
            <Button size="sm" variant="ghost" className={btn} onClick={() => setMode('idle')}>Cancel</Button>
          </div>
        </fieldset>
      )}

      {mode === 'set' && (
        <div className="space-y-2 rounded-lg border p-2">
          <label htmlFor={`${uid}-set`} className="block font-medium">Match time (commissioner)</label>
          <Input
            id={`${uid}-set`}
            name="reschedule-set-time"
            type="datetime-local"
            value={setTime}
            onChange={e => setSetTime(e.target.value)}
            className="h-11 w-full text-base sm:h-8 sm:text-xs"
          />
          <p className="text-muted-foreground">Your time zone ({zone.replace(/_/g, ' ')}). Open proposals close.</p>
          <div className="flex flex-wrap gap-1">
            <Button size="sm" className={btn} disabled={busy || !setTime} onClick={commit}>
              {busy && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" aria-hidden="true" />}Set time
            </Button>
            <Button size="sm" variant="ghost" className={btn} onClick={() => setMode('idle')}>Cancel</Button>
          </div>
        </div>
      )}
    </div>
  )
}
