'use client'

import { useId, useRef, useState } from 'react'
import { PokemonSprite } from '@/components/ui/pokemon-sprite'
import type { PrepMon } from '@/lib/prep/types'
import { formatPokemonName } from '@/utils/pokemon'

type Role = 'lead' | 'back'
type Entries = Record<string, { role: Role; kos: number | null; position?: number }>

interface GameSideProps {
  title: string
  mons: PrepMon[]
  entries: Entries
  items?: Record<string,string>
  setItem?: (id:string,item:string) => void
  itemList?: string
  openSheet?: boolean
  onChange: (entries: Entries) => void
}

const control = 'h-11 min-w-0 w-full rounded-lg border border-input bg-background px-2 text-base focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50'

export function GameSide({ title, mons, entries, onChange, items, setItem, itemList, openSheet }: GameSideProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useId()
  const [slotChoice, choose] = useState<{ role: Role; index: number; id: string } | null>(null)
  function pick(role: Role, position: number, id: string, next: string) {
    if (next && entries[next]) return
    const updated: Entries = {}
    for (const side of ['lead','back'] as const) {
      const pair = Object.entries(entries).filter(([,e]) => e.role === side)
      pair.forEach(([key,e],i) => {
        if (key !== id) updated[key] = { ...e, position: e.position ?? i }
      })
    }
    if (next) updated[next] = {role,position,kos:null}
    onChange(updated)
  }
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
          <fieldset key={role} className="grid min-w-0 grid-cols-2 gap-2">
            <legend className="mb-1 text-xs font-medium text-muted-foreground">
              <span>{label}s</span>
            </legend>
            {[0, 1].map(index => {
              const id = pair.find(([,e],i) => (e.position ?? i) === index)?.[0] ?? ''
              const entry = entries[id]
              const mon = mons.find(m => m.pickId === id)
              const slot = title + ' ' + label + ' ' + (index + 1)
              const max = 4 - total + (entry?.kos ?? 0)
              return (
                <div key={index} className="min-w-0 rounded-xl border bg-muted/30 p-2 space-y-1">
                  <button type="button" aria-label={'Choose ' + slot} aria-haspopup="dialog" className="flex min-h-20 w-full items-center justify-center rounded-lg hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={() => { choose({role,index,id}); dialog.current?.showModal() }}>
                    {mon ? <PokemonSprite pokemonId={mon.pokemonId} pokemonName={mon.name} className="h-20 w-20 object-contain" /> :
                      <span className="text-sm font-medium text-primary">+ {label} {index + 1}</span>}
                  </button>
                  <select aria-label={slot} className={control + ' px-0 text-sm font-semibold'} value={id} onChange={e => pick(role,index,id,e.target.value)}>
                    <option value="">{id ? 'Remove' : 'Choose Pokémon'}</option>
                    {id && !mon && <option value={id}>Former pick</option>}
                    {mons.map(m => <option key={m.pickId} value={m.pickId} disabled={m.pickId !== id && !!entries[m.pickId]}>{formatPokemonName(m.name)}</option>)}
                  </select>
                  {setItem && id && <input list={itemList} className={control} aria-label={slot + ' item'} value={items?.[id] ?? mon?.set?.item ?? ''} placeholder={openSheet ? 'Sheet item' : 'Unknown item'} onChange={e => setItem(id,e.target.value)} />}
                  <div className="flex items-center gap-1"><span className="text-xs font-medium">KOs</span>
                  <select aria-label={slot + ' KOs'} className={control} disabled={!entry} value={entry?.kos ?? ''} onChange={event => {
                    const kos = event.target.value === '' ? null : Number(event.target.value)
                    if (entry && (kos === null || kos <= max)) onChange({ ...entries, [id]: { ...entry, kos } })
                  }}>
                    <option value="">—</option>
                    {[0, 1, 2, 3, 4].map(n => <option key={n} disabled={n > max} value={n}>{n}</option>)}
                  </select></div>
                </div>
              )
            })}
          </fieldset>
        )
      })}
      <dialog ref={dialog} aria-labelledby={heading} className="fixed inset-0 m-auto max-h-[85dvh] w-[min(94vw,32rem)] overflow-y-auto rounded-2xl border bg-card p-4 text-foreground backdrop:bg-black/60">
        <div className="flex items-center justify-between gap-2 pb-2">
          <strong id={heading}>{title} · {slotChoice?.role === 'lead' ? 'Lead' : 'Backup'} {(slotChoice?.index ?? 0)+1}</strong>
          <button type="button" className="min-h-11 px-2 text-sm" onClick={() => dialog.current?.close()}>Close</button>
        </div>
        {slotChoice && <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {mons.map(m => <button key={m.pickId} type="button" disabled={!!entries[m.pickId]} className="min-w-0 rounded-xl border p-2 hover:border-primary disabled:opacity-50"
            onClick={() => { pick(slotChoice.role,slotChoice.index,slotChoice.id,m.pickId); dialog.current?.close() }}>
            <PokemonSprite pokemonId={m.pokemonId} pokemonName={m.name} className="mx-auto h-16 w-16 object-contain" />
            <span className="block break-words text-sm font-semibold">{formatPokemonName(m.name)}</span>
            <span className="block break-words text-xs text-muted-foreground">{entries[m.pickId] ? 'Selected' : items?.[m.pickId] ?? m.set?.item}</span>
          </button>)}
        </div>}
      </dialog>
      <p className="text-xs text-muted-foreground">Leave KOs blank if unknown. Choose 0 for no kills.</p>
    </section>
  )
}
