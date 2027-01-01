'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Bot, LogIn, Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'
import { PB_FORMATS, PB_NAME_MAX } from '@/lib/picks-bans/catalog'
import type { BestOf, SeriesMode } from '@/lib/picks-bans/engine'
import { isValidRoomCode, normalizeRoomCode } from '@/lib/room-utils'

export interface PbSetupValues {
  name: string
  formatId: string
  bestOf: BestOf
  mode: SeriesMode
}

const SELECT = 'h-11 w-full rounded-md border bg-background px-2 text-base md:text-sm'

function Segmented<T extends string | number>({ label, name, value, options, onChange }: {
  label: string
  name: string
  value: T
  options: Array<{ value: T; label: string }>
  onChange: (value: T) => void
}) {
  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium">{label}</p>
      <div role="radiogroup" aria-label={label} className="flex gap-1 rounded-xl border p-1">
        {options.map((o) => (
          <label key={String(o.value)}
            className={cn('relative flex min-h-11 flex-1 cursor-pointer items-center justify-center rounded-lg px-1 text-sm transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2 sm:px-3',
              value === o.value ? 'bg-primary text-primary-foreground' : 'hover:bg-muted')}>
            <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} className="sr-only" />
            {o.label}
          </label>
        ))}
      </div>
    </div>
  )
}

/** One screen: name, regulation, best of, mode; then practice, create a room or join one. */
export function PbSetup({ initial, busy, error, onPractice, onCreate, onJoin }: {
  initial: PbSetupValues
  busy: boolean
  error: string | null
  onPractice: (values: PbSetupValues) => void
  onCreate: (values: PbSetupValues) => void
  onJoin: (code: string, name: string) => void
}) {
  const [values, setValues] = useState(initial)
  const [code, setCode] = useState('')
  const [hint, setHint] = useState<string | null>(null)
  const set = <K extends keyof PbSetupValues>(key: K, value: PbSetupValues[K]) => setValues((v) => ({ ...v, [key]: value }))
  const name = values.name.trim()

  // The server sends this screen with the defaults, so people can fill it in before the scripts run.
  // Keep what they entered; `initial` turns into the saved setup right after, for everything they left alone.
  const root = useRef<HTMLDivElement>(null)
  const defaults = useRef(initial)
  useEffect(() => {
    const entered = (selector: string) => root.current!.querySelector<HTMLInputElement | HTMLSelectElement>(selector)!.value
    setValues({
      name: entered('[name=name]'),
      formatId: entered('[name=formatId]'),
      bestOf: Number(entered('[name=bestOf]:checked')) as BestOf,
      mode: entered('[name=mode]:checked') as SeriesMode,
    })
    setCode(entered('[name=room]').toUpperCase())
  }, [])
  useEffect(() => {
    const keep = <K extends keyof PbSetupValues>(v: PbSetupValues, key: K) => (v[key] === defaults.current[key] ? initial[key] : v[key])
    setValues((v) => ({ name: keep(v, 'name'), formatId: keep(v, 'formatId'), bestOf: keep(v, 'bestOf'), mode: keep(v, 'mode') }))
  }, [initial])

  const needName = (then: () => void) => {
    if (!name) return setHint('Enter your name so your opponent knows who you are.')
    setHint(null)
    then()
  }
  const join = (e: FormEvent) => {
    e.preventDefault()
    const room = normalizeRoomCode(code)
    if (!isValidRoomCode(room)) return setHint('Room codes have 6 letters or numbers.')
    needName(() => onJoin(room, name))
  }

  return (
    <div ref={root} className="space-y-4 rounded-xl border bg-card p-[var(--card-pad)]">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="pb-name">Your name</Label>
          <Input id="pb-name" name="name" autoComplete="nickname" maxLength={PB_NAME_MAX} placeholder="Guest name, no account needed"
            value={values.name} onChange={(e) => set('name', e.target.value)} className="h-11 md:h-11 text-base md:text-sm" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="pb-format">Regulation</Label>
          <select id="pb-format" name="formatId" value={values.formatId} onChange={(e) => set('formatId', e.target.value)} className={SELECT}>
            {PB_FORMATS.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </div>
        <Segmented label="Series" name="bestOf" value={values.bestOf} onChange={(v) => set('bestOf', v)}
          options={[{ value: 1, label: 'Bo1' }, { value: 3, label: 'Bo3' }, { value: 5, label: 'Bo5' }]} />
        <Segmented label="Mode" name="mode" value={values.mode} onChange={(v) => set('mode', v)}
          options={[{ value: 'standard', label: 'Standard' }, { value: 'fearless', label: 'Fearless' }]} />
      </div>
      <p className="text-xs text-muted-foreground">
        Each game: 3 bans each, 3 picks each (1-2-2-1-1-2), 3 more bans each, 3 more picks each. 6 Pokémon per team.
        {values.mode === 'fearless' && ' Fearless: a Pokémon picked in one game of the series is locked out for both players in later games.'}
      </p>

      <div className="grid gap-2 sm:grid-cols-2">
        <Button className="h-11" disabled={busy} onClick={() => { setHint(null); onPractice(values) }}>
          <Bot aria-hidden="true" />Practice vs bot
        </Button>
        <Button variant="outline" className="h-11" disabled={busy} onClick={() => needName(() => onCreate(values))}>
          <Users aria-hidden="true" />Create room
        </Button>
      </div>

      {/* Before the scripts run, Join opens /vgc-draft?room=CODE by itself. */}
      <form action="/vgc-draft" onSubmit={join} className="flex items-end gap-2 border-t pt-4">
        <div className="min-w-0 flex-1 space-y-1.5">
          <Label htmlFor="pb-code">Join with code</Label>
          <Input id="pb-code" name="room" autoComplete="off" autoCapitalize="characters" maxLength={6} placeholder="ABC123"
            value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} className="h-11 md:h-11 font-mono text-base slashed-zero tracking-widest md:text-sm" />
        </div>
        <Button type="submit" variant="outline" className="h-11" disabled={busy}><LogIn aria-hidden="true" />Join</Button>
      </form>

      {(hint || error) && <p role="alert" className="text-sm font-medium text-destructive">{hint ?? error}</p>}
    </div>
  )
}
