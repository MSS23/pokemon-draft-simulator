'use client'

import { ChevronDown } from 'lucide-react'
import type { DamageConditions } from '@/lib/matchup-calc'

const terrains = ['Electric', 'Grassy', 'Misty', 'Psychic'] as const
const attack = { crit: 'Critical hit', burn: 'Burn', helpingHand: 'Helping Hand' }
const defense = { reflect: 'Reflect', lightScreen: 'Light Screen', auroraVeil: 'Aurora Veil' }
type Toggle = keyof typeof attack | keyof typeof defense

interface Props {
  value: DamageConditions
  onChange: (next: DamageConditions) => void
  gen: 6 | 9
  doubles: boolean
  onDoublesChange?: (doubles: boolean) => void
}

export function CalcConditions({ value, onChange, gen, doubles, onDoublesChange }: Props) {
  const available = terrains.filter(t => gen === 9 || t !== 'Psychic')
  const terrain = available.find(t => t === value.terrain)
  const groups = [
    { title: 'Attacker', options: Object.entries(attack).filter(([key]) => doubles || key !== 'helpingHand') },
    { title: 'Defender', options: Object.entries(defense).filter(([key]) => gen === 9 || key !== 'auroraVeil') },
  ]
  const active = groups.flatMap(group => group.options.filter(([key]) => value[key as Toggle]).map(([, label]) => label))
  if (terrain) active.push(terrain + ' Terrain')

  return (
    <details className="group rounded-lg border bg-muted/30">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3">
          <span className="font-medium">Battle conditions</span>
          <span className="text-xs text-muted-foreground">{onDoublesChange && (doubles ? 'Doubles · ' : 'Singles · ')}{active.join(' · ') || 'None'}</span>
        </span>
        <ChevronDown aria-hidden className="size-4 shrink-0 group-open:rotate-180" />
      </summary>
      <div className="grid grid-cols-2 gap-2 border-t px-3 py-3">
        {onDoublesChange && (
          <label className="col-span-2 flex min-h-11 cursor-pointer items-center gap-2 text-sm md:min-h-8">
            <input type="checkbox" className="size-4 accent-primary" checked={doubles}
              onChange={event => onDoublesChange(event.target.checked)} />
            Doubles
          </label>
        )}
        {groups.map(({ title, options }) => (
          <fieldset key={title} className="min-w-0">
            <legend className="text-xs font-medium text-muted-foreground">{title}</legend>
            {options.map(([key, label]) => (
              <label key={key} className="flex min-h-11 cursor-pointer items-center gap-2 text-sm md:min-h-8">
                <input type="checkbox" className="size-4 shrink-0 accent-primary" checked={!!value[key as Toggle]}
                  onChange={event => onChange({ ...value, [key]: event.target.checked })} />
                {label}
              </label>
            ))}
          </fieldset>
        ))}
        <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">Terrain
          <select aria-label="Terrain" className="h-11 min-w-0 rounded-md border bg-background px-2 text-base text-foreground md:h-9 md:text-sm"
            value={terrain ?? ''} onChange={e => onChange({ ...value, terrain: available.find(t => t === e.target.value) })}>
            <option value="">None</option>
            {available.map(t => <option key={t}>{t}</option>)}
          </select>
        </label>
        <button type="button" className="min-h-11 self-end justify-self-end text-sm font-medium text-primary hover:underline disabled:opacity-50 md:min-h-9"
          disabled={!active.length} onClick={() => onChange({})}>Reset conditions</button>
      </div>
    </details>
  )
}
