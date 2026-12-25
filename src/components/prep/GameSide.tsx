'use client'

import { useId, useMemo, useRef, useState } from 'react'
import { LeagueIcon } from '@/components/ui/LeagueIcon'
import type { PrepData, PrepMon } from '@/lib/prep/types'
import { formatPokemonName } from '@/utils/pokemon'

type Role = 'lead' | 'back'
type Entries = Record<string, { role: Role; kos: number | null; position?: number }>

interface GameSideProps {
  linked?: Set<string>
  own?: import('./OwnTeamPaste').OwnTeam
  title: string
  mons: PrepMon[]
  entries: Entries
  items?: Record<string,string>
  setItem?: (id:string,item:string) => void
  itemList?: string
  openSheet?: boolean
  data?: PrepData | null
  moves?: Record<string, string[]>
  setMove?: (id: string, slot: number, value: string) => void
  onChange: (entries: Entries) => void
}

const control = 'h-11 min-w-0 w-full rounded-lg border border-input bg-background px-2 text-base focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50'

function ObservedMoves({ mon, data, moves, setMove }: Pick<GameSideProps, 'data' | 'moves'> & {
  mon: PrepMon
  setMove: NonNullable<GameSideProps['setMove']>
}) {
  const list = 'moves-' + useId().replace(/:/g, '')
  const suggestions = useMemo(() => {
    if (!data) return []
    const ids = data.learnsets[mon.name]?.moves ?? Object.keys(data.moves)
    return ids.map(id => data.moves[id]?.name).filter(Boolean).sort().map(name => <option key={name} value={name} />)
  }, [data, mon.name])
  return <>
    {[0, 1, 2, 3].map(slot => (
      <input key={slot} list={list} className={control}
        aria-label={formatPokemonName(mon.name) + ' move ' + (slot + 1)} placeholder={'Move ' + (slot + 1)}
        value={moves?.[mon.pickId]?.[slot] ?? ''} onChange={e => setMove(mon.pickId, slot, e.target.value)} />
    ))}
    <datalist id={list}>{suggestions}</datalist>
  </>
}

export function GameSide({ title, mons: roster, own, linked, entries, onChange, items, setItem, itemList, openSheet, data, moves, setMove }: GameSideProps) {
  const mons = own ? [...roster.filter(m => own[m.pickId]), ...roster.filter(m => !own[m.pickId])] : roster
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
    <section aria-label={title} className={'min-w-0 space-y-3 rounded-xl border bg-card p-3' + (setMove && !openSheet ? ' max-lg:order-first' : '')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="min-w-0 break-words text-sm font-bold">{title}</h3>
        <span aria-live="polite" className="text-xs font-semibold tabular-nums text-primary">
          {total} {complete ? 'KOs' : 'KOs logged'} · {selected.length}/4
        </span>
      </div>
      {setMove && !openSheet && selected.length > 1 && (
        <nav aria-label="Jump to opponent Pokémon" className="sticky top-14 z-10 flex justify-around gap-1 rounded-xl border bg-card shadow-sm lg:hidden">
          {selected.map(([id]) => {
            const mon = mons.find(m => m.pickId === id)
            return mon && (
              <button key={id} type="button" aria-label={'Jump to ' + formatPokemonName(mon.name)} className="rounded-lg p-1 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => {
                  const field = document.getElementById(heading + '-' + id)
                  field?.focus({ preventScroll: true })
                  field?.scrollIntoView({ block: 'start' })
                }}>
                <LeagueIcon pokemonId={mon.pokemonId} pokemonName={mon.name} className="size-11 object-contain" />
              </button>
            )
          })}
        </nav>
      )}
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
              const myMoves = !setMove ? own?.[id]?.moves ?? mons.find(m => m.pickId === id)?.set?.moves : undefined
              const mon = mons.find(m => m.pickId === id)
              const slot = title + ' ' + label + ' ' + (index + 1)
              const max = 4 - total + (entry?.kos ?? 0)
              return (
                <div key={index} className="min-w-0 rounded-xl border bg-muted/30 p-2 space-y-1">
                  <button type="button" aria-label={'Choose ' + slot} aria-haspopup="dialog" className="flex min-h-16 w-full items-center justify-center rounded-lg hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={() => { choose({role,index,id}); dialog.current?.showModal() }}>
                    {mon ? <LeagueIcon pokemonId={mon.pokemonId} pokemonName={mon.name} className="h-16 w-16 object-contain" /> :
                      <span className="text-sm font-medium text-primary">+ {label} {index + 1}</span>}
                  </button>
                  <select aria-label={slot} className={control + ' px-0 text-sm font-semibold'} value={id} onChange={e => pick(role,index,id,e.target.value)}>
                    <option value="">{id ? 'Remove' : 'Choose Pokémon'}</option>
                    {id && !mon && <option value={id}>Former pick</option>}
                    {mons.map(m => <option key={m.pickId} value={m.pickId} disabled={m.pickId !== id && !!entries[m.pickId]}>{formatPokemonName(m.name)}</option>)}
                  </select>
                  {linked?.has(id) && <p className="text-xs text-muted-foreground">Linked to Build</p>}
                  {setItem && id && <input id={heading + '-' + id} list={itemList} className={control + ' scroll-mt-56'} aria-label={slot + ' item'} value={items?.[id] ?? own?.[id]?.item ?? mon?.set?.item ?? ''} placeholder={openSheet ? 'Sheet item' : 'Unknown item'} onChange={e => setItem(id,e.target.value)} />}
                  {!!myMoves?.length && <p className="break-words text-sm">{myMoves.join(' · ')}</p>}
                  {own?.[id]?.spread && <p className="text-xs text-muted-foreground">{own[id].spread}</p>}
                  {mon && setMove && !openSheet && <ObservedMoves key={id} mon={mon} data={data} moves={moves} setMove={setMove} />}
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
            <LeagueIcon pokemonId={m.pokemonId} pokemonName={m.name} className="mx-auto h-16 w-16 object-contain" />
            <span className="block break-words text-sm font-semibold">{formatPokemonName(m.name)}</span>
            <span className="block break-words text-xs text-muted-foreground">{entries[m.pickId] ? 'Selected' : items?.[m.pickId] ?? own?.[m.pickId]?.item ?? m.set?.item}</span>
          </button>)}
        </div>}
      </dialog>
      <p className="text-xs text-muted-foreground">Leave KOs blank if unknown. Choose 0 for no kills.</p>
    </section>
  )
}
