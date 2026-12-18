'use client'

import { PokemonSprite } from '@/components/ui/pokemon-sprite'
import type { PrepMon } from '@/lib/prep/types'
import { formatPokemonName } from '@/utils/pokemon'

type Role = 'lead' | 'back'
type Entries = Record<string, { role: Role; kos: number | null }>

interface GameSideProps {
  title: string
  mons: PrepMon[]
  entries: Entries
  onChange: (entries: Entries) => void
}

const control = 'h-11 min-w-0 w-full rounded-lg border border-input bg-background px-2 text-base focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50'

export function GameSide({ title, mons, entries, onChange }: GameSideProps) {
  const selected = Object.entries(entries)
  const total = selected.reduce((sum, [, e]) => sum + (e.kos ?? 0), 0)
  const complete = selected.length === 4 && selected.every(([, e]) => e.kos !== null)
  return (
    <section aria-label={title} className="min-w-0 space-y-3 rounded-xl border bg-card p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="min-w-0 break-words text-sm font-bold">{title}</h3>
        <span aria-live="polite" className="text-xs font-semibold tabular-nums text-primary">
          {total} {complete ? 'KOs' : 'KOs logged'} · {selected.length}/4
        </span>
      </div>
      {(['lead', 'back'] as const).map(role => {
        const label = role === 'lead' ? 'Lead' : 'Backup'
        const pair = selected.filter(([, entry]) => entry.role === role)
        return (
          <fieldset key={role} className="min-w-0 space-y-1.5">
            <legend className="flex w-full justify-between text-xs font-medium text-muted-foreground">
              <span>{label}s</span><span className="w-16 text-center">KOs</span>
            </legend>
            {[0, 1].map(index => {
              const id = pair[index]?.[0] ?? ''
              const entry = entries[id]
              const mon = mons.find(m => m.pickId === id)
              const slot = title + ' ' + label + ' ' + (index + 1)
              const max = 4 - total + (entry?.kos ?? 0)
              return (
                <div key={index} className="grid grid-cols-[2rem_minmax(0,1fr)_4rem] items-center gap-1.5">
                  {mon ? <PokemonSprite pokemonId={mon.pokemonId} pokemonName={mon.name} /> :
                    <span aria-hidden className="grid h-8 place-items-center rounded-full bg-muted text-xs text-muted-foreground">{index + 1}</span>}
                  <select aria-label={slot} className={control} value={id} onChange={event => {
                    const next = event.target.value
                    if (next && entries[next]) return
                    const updated: Entries = {}
                    for (const [pick, value] of selected) {
                      if (pick !== id) updated[pick] = value
                      else if (next) updated[next] = { role, kos: null }
                    }
                    if (!id && next) updated[next] = { role, kos: null }
                    onChange(updated)
                  }}>
                    <option value="">{id ? 'Remove' : 'Choose Pokémon'}</option>
                    {id && !mon && <option value={id}>Former pick</option>}
                    {mons.map(m => <option key={m.pickId} value={m.pickId} disabled={m.pickId !== id && !!entries[m.pickId]}>{formatPokemonName(m.name)}</option>)}
                  </select>
                  <select aria-label={slot + ' KOs'} className={control} disabled={!entry} value={entry?.kos ?? ''} onChange={event => {
                    const kos = event.target.value === '' ? null : Number(event.target.value)
                    if (entry && (kos === null || kos <= max)) onChange({ ...entries, [id]: { role, kos } })
                  }}>
                    <option value="">—</option>
                    {[0, 1, 2, 3, 4].map(n => <option key={n} disabled={n > max} value={n}>{n}</option>)}
                  </select>
                </div>
              )
            })}
          </fieldset>
        )
      })}
      <p className="text-xs text-muted-foreground">Leave KOs blank if unknown. Choose 0 for no kills.</p>
    </section>
  )
}
