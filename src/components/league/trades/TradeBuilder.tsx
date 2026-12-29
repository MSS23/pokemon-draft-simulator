'use client'

import { useId, type ReactNode } from 'react'
import { CheckCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { PokemonSprite } from '@/components/ui/pokemon-sprite'
import { REMINDERS } from '@/lib/trade-reminder'
import { tierOf, tradeImpact, type RosterRules, type SideImpact } from '@/lib/trade-rules'
import { cn } from '@/lib/utils'
import type { Pick } from '@/types'
import { formatPokemonName } from '@/utils/pokemon'

/** An offer being written: pick ids I give, pick ids I want, a message and the reply reminder. */
export interface OfferDraft {
  gives: string[]
  wants: string[]
  notes: string
  minutes: number
}
export const EMPTY_OFFER: OfferDraft = { gives: [], wants: [], notes: '', minutes: 0 }

export interface TradeTeam {
  name: string
  budgetRemaining: number | null
  picks: Pick[]
}

/** One side after the trade: points left, roster size and what is wrong with it. */
export function SideCheck({ name, impact, maxRoster }: { name: string; impact: SideImpact; maxRoster: number }) {
  const bad = impact.errors.length > 0
  return (
    <div className={cn('min-w-0 rounded-lg border px-3 py-2 text-xs', bad ? 'border-destructive bg-destructive/10' : 'bg-muted')}>
      <p className="break-words font-semibold">{name}</p>
      <p className="tabular-nums">
        {impact.budgetAfter !== null && <><span className={cn(impact.budgetAfter < 0 && 'font-semibold text-destructive')}>{impact.budgetAfter} pts left</span> · </>}
        {impact.rosterAfter}/{maxRoster} Pokémon
      </p>
      {impact.errors.map(e => <p key={e} role="alert" className="mt-1 font-medium text-destructive">{e}</p>)}
    </div>
  )
}

function Side({ title, picks, tiers, chosen, onToggle, empty }: { title: string; picks: Pick[]; tiers: RosterRules['tiers']; chosen: string[]; onToggle: (id: string) => void; empty: string }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="min-w-0 rounded-xl border p-3">
      <h3 id={id} className="mb-2 text-sm font-semibold">{title} <span className="font-normal text-muted-foreground">({chosen.length} selected)</span></h3>
      <div className="max-h-72 space-y-1 overflow-y-auto">
        {picks.map(pick => {
          const selected = chosen.includes(pick.id)
          return (
            <button
              key={pick.id}
              type="button"
              aria-pressed={selected}
              onClick={() => onToggle(pick.id)}
              className={cn('flex min-h-11 w-full items-center gap-2 rounded-md border px-2 py-1 text-left', selected ? 'border-primary bg-primary/10' : 'border-transparent hover:bg-muted/50')}
            >
              <PokemonSprite pokemonId={pick.pokemonId} pokemonName={pick.pokemonName} className="h-8 w-8 shrink-0 object-contain" />
              <span className="min-w-0 flex-1 break-words text-sm">{formatPokemonName(pick.pokemonName)}</span>
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{tiers ? `Tier ${tierOf(pick, tiers)?.name ?? '-'}` : `${pick.cost} pts`}</span>
              {selected && <CheckCircle className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />}
            </button>
          )
        })}
        {picks.length === 0 && <p className="py-4 text-center text-xs text-muted-foreground">{empty}</p>}
      </div>
    </section>
  )
}

/** The offer form shared by a new trade, a counter-offer and a competing offer. Nothing invalid can be sent. */
export function TradeBuilder({ me, them, rules, offer, onChange, onSubmit, submitLabel, busy, blocked, onCancel }: {
  me: TradeTeam
  them: TradeTeam
  rules: RosterRules
  offer: OfferDraft
  onChange: (offer: OfferDraft) => void
  onSubmit: (offer: OfferDraft) => void
  submitLabel: string
  busy: boolean
  /** Why nothing can be sent now, e.g. a week outside the trading window. */
  blocked?: ReactNode
  onCancel?: () => void
}) {
  const id = useId()
  // A Pokemon can leave a roster while the form is open; it leaves the offer with it.
  const gives = offer.gives.filter(p => me.picks.some(x => x.id === p))
  const wants = offer.wants.filter(p => them.picks.some(x => x.id === p))
  const impact = tradeImpact(
    { name: me.name, budgetRemaining: me.budgetRemaining, roster: me.picks, gives },
    { name: them.name, budgetRemaining: them.budgetRemaining, roster: them.picks, gives: wants },
    rules
  )
  const flip = (list: string[], pick: string) => list.includes(pick) ? list.filter(x => x !== pick) : [...list, pick]
  const started = gives.length > 0 || wants.length > 0
  // While only one side is chosen its roster is short by definition, so errors wait for both.
  const both = gives.length > 0 && wants.length > 0
  const shown = (side: SideImpact) => both ? side : { ...side, errors: [] }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Side title="You give" picks={me.picks} tiers={rules.tiers} chosen={gives} empty="No Pokémon on your team" onToggle={p => onChange({ ...offer, gives: flip(gives, p), wants })} />
        <Side title={`You get from ${them.name}`} picks={them.picks} tiers={rules.tiers} chosen={wants} empty="No Pokémon on their team" onToggle={p => onChange({ ...offer, gives, wants: flip(wants, p) })} />
      </div>
      {started && (
        <div className="space-y-3">
          <div>
            <label htmlFor={`${id}-notes`} className="mb-1 block text-sm font-medium">Message (optional)</label>
            <input id={`${id}-notes`} type="text" maxLength={300} value={offer.notes} onChange={e => onChange({ ...offer, notes: e.target.value })}
              className="min-h-11 w-full rounded-md border bg-background px-3 text-base sm:text-sm" />
          </div>
          <label htmlFor={`${id}-reminder`} className="block space-y-1 text-sm">
            <span className="font-medium">Reply reminder</span>
            <select id={`${id}-reminder`} className="block min-h-11 w-full rounded-lg border bg-background px-3" value={offer.minutes} onChange={e => onChange({ ...offer, minutes: Number(e.target.value) })}>
              {REMINDERS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            <span className="block text-xs text-muted-foreground">Both sides see the timer here. Offers stay open after the reminder. League deadlines still apply.</span>
          </label>
        </div>
      )}
      {/* On phones this stays in view while the rosters scroll. */}
      <div data-trade-bar className="sticky bottom-0 z-10 -mx-3 space-y-2 border-t bg-card px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:static md:mx-0 md:border-0 md:p-0">
        {started && (
          <div className="grid grid-cols-2 gap-2" aria-live="polite" data-trade-check>
            <SideCheck name={me.name} impact={shown(impact.a)} maxRoster={rules.maxRoster} />
            <SideCheck name={them.name} impact={shown(impact.b)} maxRoster={rules.maxRoster} />
          </div>
        )}
        {blocked && <p className="text-sm text-destructive">{blocked}</p>}
        <div className="flex gap-2">
          <Button className="min-h-11 flex-1" disabled={busy || !!blocked || !impact.valid} onClick={() => onSubmit({ ...offer, gives, wants })}>
            {busy ? 'Sending...' : submitLabel}
          </Button>
          {onCancel && <Button variant="outline" className="min-h-11" onClick={onCancel}>Cancel</Button>}
        </div>
      </div>
    </div>
  )
}
