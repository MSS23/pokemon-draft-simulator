'use client'

import { useEffect, useState } from 'react'
import { requestNotificationPermission, getNotificationPermission } from '@/lib/push-notifications'
import { supabase } from '@/lib/supabase'
import type { Match } from '@/types'

export const CARRY_OVER_NOTE = 'An open fixture carries over without a loss.'

export function fixtureTime(date: string | null, now: number) {
  const start = Date.parse(date ?? '')
  if (!Number.isFinite(start)) return 'Time to be agreed'
  const left = Math.ceil((start - now) / 60000)
  const weekMarker = start % 86400000 === 0
  if (left <= 0) return weekMarker ? 'Week open · agree a time' : 'Still open · reschedule if needed'
  const days = Math.floor(left / 1440)
  return (weekMarker ? 'Week starts in ' : 'Starts in ') + (days ? days + 'd ' : '') + Math.floor(left % 1440 / 60) + 'h ' + left % 60 + 'm'
}

/** `carryNote={false}`: a list of matches says the carry-over rule once, above its rows. */
export function FixtureClock({ match, carryNote = true }: { match: Match; carryNote?: boolean }) {
  const [alerts, setAlerts] = useState(false)
  const [message, setMessage] = useState('')
  // Only shown after a client-side load, so the first render may read the clock: starting empty moved the page below it.
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 30000)
    return () => clearInterval(timer)
  }, [])
  const key = 'fixture-alert:' + match.id + ':' + match.scheduledDate
  useEffect(() => {
    try { setAlerts(localStorage.getItem(key) === 'on' && getNotificationPermission() === 'granted') }
    catch { setAlerts(false) }
  }, [key])
  useEffect(() => {
    if (!alerts || !match.scheduledDate || match.status !== 'scheduled' || !supabase) return
    const time = Date.parse(match.scheduledDate)
    const minutes = Math.ceil((time - now) / 60000)
    if (!(minutes > 0 && minutes <= 60) || time % 86400000 === 0) return
    const tag = key + (minutes <= 10 ? ':10' : ':60')
    let cancelled = false
    const client = supabase
    async function remind() {
      try {
        if (!client || localStorage.getItem(tag)) return
        const { data } = await client.from('matches').select('status, scheduled_date').eq('id',match.id).maybeSingle()
        if (cancelled || data?.status !== 'scheduled' || Date.parse(data.scheduled_date ?? '') !== time || time <= Date.now()) return
        const title = 'Week ' + match.weekNumber + ' match in ' + minutes + ' min'
        const options = { tag, body: new Date(time).toLocaleString() }
        const registration = await navigator.serviceWorker?.getRegistration()
        if (cancelled || localStorage.getItem(tag) || localStorage.getItem(key) !== 'on') return
        if (registration?.active && registration.showNotification) await registration.showNotification(title, options)
        else new Notification(title, options)
        localStorage.setItem(tag, 'sent')
      } catch { if (!cancelled) setMessage('Alert unavailable. Use calendar reminders instead.') }
    }
    void remind()
    return () => { cancelled = true }
  }, [alerts, key, now, match.id, match.scheduledDate, match.status, match.weekNumber])
  async function toggle() {
    try {
      if (!alerts && await requestNotificationPermission() !== 'granted') {
        setMessage('Notifications unavailable. Use calendar reminders instead.')
        return
      }
      localStorage.setItem(key, alerts ? 'off' : 'on')
      setAlerts(!alerts)
      setMessage('')
    } catch { setMessage('Could not save alerts on this device.') }
  }
  if (match.status !== 'scheduled') return null
  const start = Date.parse(match.scheduledDate ?? '')
  const timed = Number.isFinite(start) && start % 86400000 !== 0
  function calendar() {
    const utc = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g,'').split('.')[0] + 'Z'
    const url = location.origin + '/league/' + match.leagueId + '/matchup/' + match.id
    const lines = ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//DraftPokemon//Fixture//EN','BEGIN:VEVENT',
      'UID:' + match.id + '@draftpokemon.com','DTSTAMP:' + utc(Date.now()),'DTSTART:' + utc(start),
      'DURATION:PT1H','SUMMARY:DraftPokemon Week ' + match.weekNumber,'URL:' + url,
      ...[60,10].flatMap(n => ['BEGIN:VALARM','TRIGGER:-PT' + n + 'M','ACTION:DISPLAY','DESCRIPTION:Match in ' + n + ' minutes','END:VALARM']),
      'END:VEVENT','END:VCALENDAR','']
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([lines.join('\r\n')], { type:'text/calendar' }))
    a.download = 'draftpokemon-week-' + match.weekNumber + '.ics'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 5000)
  }
  return <div className="mt-2 space-y-1 text-sm">
    <p className="font-semibold tabular-nums">{fixtureTime(match.scheduledDate, now)}</p>
    {timed && start > now ? <>
      <div className="flex flex-wrap justify-center gap-2">
        <button className="min-h-11 rounded-lg border px-3 font-semibold" onClick={toggle} aria-pressed={alerts}>{alerts ? 'Disable alerts' : 'Enable alerts'}</button>
        <button className="min-h-11 rounded-lg border px-3 font-semibold" onClick={calendar}>Add to calendar</button>
      </div>
      <p className="text-xs">Alerts at 1 hour and 10 minutes while this page is open.</p>
      {message && <p role="status">{message}</p>}
      <p className="text-xs">Save to your calendar. Update the event if the time changes.</p>
    </> : carryNote && <p className="text-xs">{CARRY_OVER_NOTE}</p>}
  </div>
}
