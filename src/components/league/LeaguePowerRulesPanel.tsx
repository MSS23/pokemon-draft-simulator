'use client'

/**
 * League rules after creation, for the draft host or league commissioner: Tera Captains,
 * complex bans and the night pause (quiet hours). Forme pricing is shown, not edited: it shaped
 * the pool when the draft was created. Reads and saves through /api/draft/[id]/rules, which
 * decides access.
 */
import { useEffect, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Gavel } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ComplexBansEditor, TeraCaptainRulesEditor, usePoolNames } from '@/components/league/power-rules/PowerRulesEditors'
import { leagueRulesQueryKey } from '@/hooks/useLeagueRules'
import type { QuietHours } from '@/lib/draft-clock'
import type { ComplexBan, FormePricing, TeraCaptainRules } from '@/lib/league-rules/schema'
import { friendlyError } from '@/lib/friendly-error'

interface RulesView {
  status: string | null
  formatId: string | null
  timeLimit: number
  quietHours: QuietHours | null
  teraCaptains: TeraCaptainRules
  complexBans: ComplexBan[]
  formePricing: Pick<FormePricing, 'mode' | 'exclusive' | 'prices'>
}

const browserZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' } catch { return 'UTC' } }

function timeZones(current: string): string[] {
  let zones = ['UTC', 'Europe/London', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'Asia/Tokyo', 'Australia/Sydney']
  try {
    const all = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone')
    if (all?.length) zones = all
  } catch { /* keep the short list */ }
  return zones.includes(current) ? zones : [current, ...zones]
}

export function LeaguePowerRulesPanel({ draftId }: { draftId: string | null | undefined }) {
  const queryClient = useQueryClient()
  const [view, setView] = useState<RulesView | null>(null)
  const [error, setError] = useState('')
  const [tera, setTera] = useState<TeraCaptainRules | null>(null)
  const [bans, setBans] = useState<ComplexBan[]>([])
  const [quiet, setQuiet] = useState({ on: false, start: '23:00', end: '08:00', timeZone: browserZone() })
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const pokemonNames = usePoolNames(view?.formatId)
  const zones = useMemo(() => timeZones(quiet.timeZone), [quiet.timeZone])

  useEffect(() => {
    if (!draftId) return
    let live = true
    fetch(`/api/draft/${draftId}/rules`)
      .then(async res => {
        const body = await res.json().catch(() => ({})) as { rules?: RulesView; error?: string }
        if (!live) return
        if (!res.ok || !body.rules) { setError(body.error || 'League rules are not available.'); return }
        apply(body.rules)
      })
      .catch(() => { if (live) setError('League rules are not available right now.') })
    return () => { live = false }
  }, [draftId])

  function apply(rules: RulesView) {
    setView(rules)
    setTera(rules.teraCaptains)
    setBans(rules.complexBans)
    setQuiet(q => rules.quietHours ? { on: true, ...rules.quietHours } : { ...q, on: false })
  }

  async function save() {
    if (!draftId || !tera) return
    setSaving(true)
    setMessage('')
    try {
      const res = await fetch(`/api/draft/${draftId}/rules`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          teraCaptains: tera,
          complexBans: bans,
          quietHours: quiet.on ? { start: quiet.start, end: quiet.end, timeZone: quiet.timeZone } : null,
        }),
      })
      const body = await res.json().catch(() => ({})) as { rules?: RulesView; error?: string }
      if (!res.ok || !body.rules) throw new Error(body.error || 'Could not save league rules.')
      apply(body.rules)
      setMessage('League rules saved.')
      await queryClient.invalidateQueries({ queryKey: leagueRulesQueryKey(draftId) })
    } catch (err) {
      setMessage(friendlyError(err, 'Could not save league rules.'))
    } finally {
      setSaving(false)
    }
  }

  if (!draftId) return null
  const forme = view?.formePricing
  const priced = forme ? Object.keys(forme.prices).length : 0

  return (
    <Card data-league-power-rules>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base"><Gavel className="h-4 w-4 text-primary" aria-hidden="true" /> League rules</CardTitle>
        <CardDescription>Tera Captains, complex bans and the overnight pause. Every rule is off until you turn it on.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {error ? <p className="text-sm text-muted-foreground">{error}</p> : !view || !tera ? <p className="text-sm text-muted-foreground">Loading league rules…</p> : (
          <>
            <TeraCaptainRulesEditor value={tera} onChange={setTera} pokemonNames={pokemonNames} />
            <ComplexBansEditor value={bans} onChange={setBans} pokemonNames={pokemonNames} />

            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Overnight pause</legend>
              <div className="flex items-start gap-3">
                <input type="checkbox" id="lpr-quiet" name="lpr-quiet" className="mt-1 h-4 w-4" checked={quiet.on} onChange={e => setQuiet(q => ({ ...q, on: e.target.checked }))} />
                <div>
                  <Label htmlFor="lpr-quiet" className="cursor-pointer text-sm font-medium">Pause the pick clock overnight</Label>
                  <p className="text-xs text-muted-foreground">
                    {view.timeLimit > 0 ? 'Time inside this window does not count. Discord posts in it go out without mentions.' : 'This draft has no pick timer; only Discord mentions are paused.'}
                  </p>
                </div>
              </div>
              {quiet.on && (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:pl-7">
                  <div className="space-y-1">
                    <Label htmlFor="lpr-quiet-start" className="text-xs">From</Label>
                    <Input id="lpr-quiet-start" name="lpr-quiet-start" type="time" className="min-h-11 dark:[color-scheme:dark]" value={quiet.start} onChange={e => setQuiet(q => ({ ...q, start: e.target.value }))} />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="lpr-quiet-end" className="text-xs">Until</Label>
                    <Input id="lpr-quiet-end" name="lpr-quiet-end" type="time" className="min-h-11 dark:[color-scheme:dark]" value={quiet.end} onChange={e => setQuiet(q => ({ ...q, end: e.target.value }))} />
                  </div>
                  <div className="col-span-2 space-y-1 sm:col-span-1">
                    <Label htmlFor="lpr-quiet-zone" className="text-xs">Time zone</Label>
                    <select id="lpr-quiet-zone" name="lpr-quiet-zone" className="min-h-11 w-full rounded-md border bg-background px-2 text-sm" value={quiet.timeZone} onChange={e => setQuiet(q => ({ ...q, timeZone: e.target.value }))}>
                      {zones.map(zone => <option key={zone} value={zone}>{zone.replace(/_/g, ' ')}</option>)}
                    </select>
                  </div>
                </div>
              )}
            </fieldset>

            <div className="text-sm">
              <p className="font-medium">Megas and alternate formes</p>
              <p className="text-muted-foreground">
                {forme?.mode === 'separate'
                  ? `Priced separately${forme.exclusive ? ', one forme per species' : ''}${priced ? `, ${priced} custom price${priced === 1 ? '' : 's'}` : ''}.`
                  : 'Shared with the species.'} Set when the draft was created.
              </p>
            </div>

            <Button type="button" className="min-h-11" disabled={saving} onClick={() => void save()}>{saving ? 'Saving…' : 'Save league rules'}</Button>
          </>
        )}
        <p role="status" className="text-sm">{message}</p>
      </CardContent>
    </Card>
  )
}
