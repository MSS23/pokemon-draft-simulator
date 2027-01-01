'use client'

import { useCallback, useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { HQCard, SectionHeader, StatusPill } from '@/components/team-hq/ui'
import { notify } from '@/lib/notifications'

const EVENTS = [
  ['lobbyJoin', 'A team joins the lobby'],
  ['onTheClock', 'On the clock (mentions the coach)'],
  ['pickMade', 'Each pick'],
  ['draftResults', 'Draft results (posted once, from the results page)'],
  ['trade', 'Trades'],
  ['freeAgency', 'Free agency'],
  ['matchResult', 'Match results'],
] as const
type EventKey = typeof EVENTS[number][0]

interface View {
  draftWebhook: string | null
  leagueWebhook: string | null
  coachDiscordIds: Record<string, string>
  quietHours: { start: string; end: string; timeZone: string } | null
  events: Partial<Record<EventKey, boolean>>
  lastStatus: string | null
  lastError: string | null
  lastSentAt: string | null
}

async function call<T>(draftId: string, method: 'GET' | 'PUT' | 'POST', body?: object): Promise<T> {
  const res = await fetch(`/api/draft/${draftId}/discord`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  const json = await res.json().catch(() => ({})) as T & { error?: string }
  if (!res.ok) throw new Error(json.error || 'Something went wrong.')
  return json
}

/**
 * Discord webhooks for one draft and its league. Saved URLs never come back
 * from the server: the panel shows the masked form and an empty box replaces it.
 */
export function DiscordSettingsPanel({ draftId, teams }: { draftId: string; teams: { id: string; name: string }[] }) {
  const [view, setView] = useState<View | null>(null)
  const [leagues, setLeagues] = useState<{ id: string; currentWeek: number }[]>([])
  const [unavailable, setUnavailable] = useState<string | null>(null)
  const [draftUrl, setDraftUrl] = useState('')
  const [leagueUrl, setLeagueUrl] = useState('')
  const [ids, setIds] = useState<Record<string, string>>({})
  const [quiet, setQuiet] = useState({ on: false, start: '23:00', end: '08:00', timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone })
  const [events, setEvents] = useState<Partial<Record<EventKey, boolean>>>({})
  const [busy, setBusy] = useState<string | null>(null)

  const apply = (v: View) => {
    setView(v)
    setIds(v.coachDiscordIds)
    setEvents(v.events)
    if (v.quietHours) setQuiet({ on: true, ...v.quietHours })
  }

  const load = useCallback(async () => {
    try {
      const res = await call<{ settings: View; leagues: { id: string; currentWeek: number }[] }>(draftId, 'GET')
      apply(res.settings)
      setLeagues(res.leagues)
      setUnavailable(null)
    } catch (err) {
      setUnavailable(err instanceof Error ? err.message : 'Discord settings are not available.')
    }
  }, [draftId])

  useEffect(() => { void load() }, [load])

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key)
    try { await fn() } catch (err) { notify.error('Discord', err instanceof Error ? err.message : 'Something went wrong.') } finally { setBusy(null) }
  }

  const save = (patch: object, label: string) => run(label, async () => {
    const res = await call<{ settings: View }>(draftId, 'PUT', patch)
    apply(res.settings)
    setDraftUrl('')
    setLeagueUrl('')
    notify.success('Saved', label)
  })

  const action = (key: string, body: object, done: string) => run(key, async () => {
    await call(draftId, 'POST', body)
    notify.success('Sent', done)
    await load()
  })

  if (unavailable) return <HQCard><p className="text-sm text-muted-foreground">{unavailable}</p></HQCard>
  if (!view) return <HQCard><p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Loading Discord settings…</p></HQCard>

  const webhookRow = (label: string, id: string, masked: string | null, value: string, setValue: (v: string) => void, field: 'draftWebhook' | 'leagueWebhook', channel: 'draft' | 'league') => (
    <div className="space-y-1.5">
      <label htmlFor={id} className="text-sm font-medium">{label}</label>
      {masked && <p className="font-mono text-xs text-muted-foreground">Saved: {masked}</p>}
      <div className="flex flex-wrap gap-2">
        <Input id={id} type="password" autoComplete="off" inputMode="url" placeholder={masked ? 'Paste a new webhook to replace it' : 'https://discord.com/api/webhooks/…'} value={value} onChange={e => setValue(e.target.value)} className="min-h-11 w-full min-w-0 sm:min-h-9 sm:w-auto sm:flex-1" />
        <Button className="min-h-11 sm:min-h-9" disabled={!value.trim() || busy !== null} onClick={() => void save({ [field]: value }, `${label} saved.`)}>Save</Button>
        {masked && <Button variant="outline" className="min-h-11 sm:min-h-9" disabled={busy !== null} onClick={() => void action(`test-${channel}`, { action: 'test', channel }, 'Test message sent.')}>Send test</Button>}
        {masked && <Button variant="ghost" className="min-h-11 sm:min-h-9" disabled={busy !== null} onClick={() => void save({ [field]: '' }, `${label} removed.`)}>Remove</Button>}
      </div>
    </div>
  )

  return (
    <div className="space-y-3">
      <HQCard>
        <SectionHeader title="Channels" hint="In Discord: Server Settings → Integrations → Webhooks → New Webhook → Copy Webhook URL." />
        <div className="mt-3 space-y-4">
          {webhookRow('Draft channel', 'draft-webhook', view.draftWebhook, draftUrl, setDraftUrl, 'draftWebhook', 'draft')}
          {webhookRow('League channel (optional)', 'league-webhook', view.leagueWebhook, leagueUrl, setLeagueUrl, 'leagueWebhook', 'league')}
          <p className="text-xs text-muted-foreground">Trades, free agency, results, matchups and standings go to the league channel, or the draft channel when there is none.</p>
          <p className="text-sm" role="status">
            Last delivery:{' '}
            {view.lastSentAt ? (
              <>
                <StatusPill tone={view.lastStatus?.startsWith('ok') ? 'good' : 'bad'}>{view.lastStatus?.startsWith('ok') ? 'Delivered' : 'Failed'}</StatusPill>{' '}
                <span className="text-muted-foreground">{new Date(view.lastSentAt).toLocaleString()}{view.lastError ? ` · ${view.lastError}` : ''}</span>
              </>
            ) : <span className="text-muted-foreground">nothing sent yet</span>}
          </p>
        </div>
      </HQCard>

      <HQCard>
        <SectionHeader title="What to post" />
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {EVENTS.map(([key, label]) => (
            <label key={key} htmlFor={`discord-event-${key}`} className="flex min-h-11 items-center gap-2 text-sm sm:min-h-0">
              <input id={`discord-event-${key}`} name={`discord-event-${key}`} type="checkbox" className="h-4 w-4" checked={events[key] !== false} onChange={e => setEvents(ev => ({ ...ev, [key]: e.target.checked }))} />
              {label}
            </label>
          ))}
        </div>
        <Button size="sm" className="mt-3 min-h-11 sm:min-h-8" disabled={busy !== null} onClick={() => void save({ events }, 'Events saved.')}>Save events</Button>
      </HQCard>

      <HQCard>
        <SectionHeader title="Coach mentions" hint="In Discord, enable Developer Mode (Settings → Advanced), then right-click the user → Copy User ID." />
        {teams.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">No teams yet.</p> : (
          <ul className="mt-2 divide-y">
            {teams.map(t => (
              <li key={t.id} className="flex flex-wrap items-center gap-2 py-2">
                <label htmlFor={`coach-${t.id}`} className="min-w-[8rem] flex-1 break-words text-sm">{t.name}</label>
                <Input id={`coach-${t.id}`} inputMode="numeric" placeholder="Discord user ID" value={ids[t.id] ?? ''} onChange={e => setIds(m => ({ ...m, [t.id]: e.target.value }))} className="min-h-11 w-48 font-mono sm:min-h-8" />
                <Button size="sm" variant="outline" className="min-h-11 sm:min-h-8" disabled={busy !== null || !view.coachDiscordIds[t.id]} onClick={() => void action(`ping-${t.id}`, { action: 'testPing', teamId: t.id }, `Test ping sent to ${t.name}.`)}>Test ping</Button>
              </li>
            ))}
          </ul>
        )}
        <Button size="sm" className="mt-2 min-h-11 sm:min-h-8" disabled={busy !== null} onClick={() => void save({ coachDiscordIds: ids }, 'Coach IDs saved.')}>Save coach IDs</Button>
      </HQCard>

      <HQCard>
        <SectionHeader title="Quiet hours" hint="Posts still go out, without mentions." />
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-0">
            <input type="checkbox" className="h-4 w-4" checked={quiet.on} onChange={e => setQuiet(q => ({ ...q, on: e.target.checked }))} />
            No mentions between
          </label>
          <Input aria-label="Quiet hours start" type="time" value={quiet.start} disabled={!quiet.on} onChange={e => setQuiet(q => ({ ...q, start: e.target.value }))} className="min-h-11 w-28 sm:min-h-8" />
          <span className="pb-2 text-sm">and</span>
          <Input aria-label="Quiet hours end" type="time" value={quiet.end} disabled={!quiet.on} onChange={e => setQuiet(q => ({ ...q, end: e.target.value }))} className="min-h-11 w-28 sm:min-h-8" />
          <span className="pb-2 text-xs text-muted-foreground">{quiet.timeZone}</span>
        </div>
        <Button size="sm" className="mt-3 min-h-11 sm:min-h-8" disabled={busy !== null} onClick={() => void save({ quietHours: quiet.on ? { start: quiet.start, end: quiet.end, timeZone: quiet.timeZone } : null }, 'Quiet hours saved.')}>Save quiet hours</Button>
      </HQCard>

      {leagues.length > 0 && (
        <HQCard>
          <SectionHeader title="League posts" hint="Post on demand to the league channel." />
          <div className="mt-2 flex flex-wrap gap-2">
            {leagues.map(l => (
              <span key={l.id} className="contents">
                <Button variant="outline" className="min-h-11 sm:min-h-9" disabled={busy !== null} onClick={() => void action(`weekly-${l.id}`, { action: 'weekly', leagueId: l.id, week: Math.max(1, l.currentWeek) }, 'Weekly matchups posted.')}>Post week {Math.max(1, l.currentWeek)} matchups</Button>
                <Button variant="outline" className="min-h-11 sm:min-h-9" disabled={busy !== null} onClick={() => void action(`standings-${l.id}`, { action: 'standings', leagueId: l.id }, 'Standings posted.')}>Post standings</Button>
              </span>
            ))}
          </div>
        </HQCard>
      )}
    </div>
  )
}
