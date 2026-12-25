'use client'

import { PrepSyncStatus } from './PrepSyncStatus'
import { usePrepState } from './usePrepState'
import { useState } from 'react'
import type { PrepMon, PrepData } from '@/lib/prep/types'
import { formatPokemonName } from '@/utils/pokemon'
import { PokemonSprite } from '@/components/ui/pokemon-sprite'

type Action = { move?: string; target?: string }
type Turn = { field: string[]; actions: Action[]; note: string; lines: string[] }
const select = 'h-11 w-full min-w-0 rounded-lg border bg-background px-2 text-base'
const btn = 'min-h-11 rounded-lg border px-3 text-sm font-semibold disabled:opacity-50'
const positions = ['Your left','Your right','Their left','Their right']

type Practice = { field: string[]; actions: Action[]; history: Turn[]; note: string }
const empty: Practice = { field: ['', '', '', ''], actions: [{}, {}, {}, {}], history: [], note: '' }

export function TurnPractice({ mine, theirs, data, storage = null }: { mine: PrepMon[]; theirs: PrepMon[]; data: PrepData | null; storage?: string | null }) {
  const [practice, save, sync] = usePrepState(storage, empty)
  const { field, actions, history, note } = practice
  const [copied, setCopied] = useState('')
  const roster = (i: number) => i < 2 ? mine : theirs
  const mon = (i: number, id = field[i]) => roster(i).find(m => m.pickId === id)
  const name = (i: number, id = field[i]) => formatPokemonName(mon(i,id)?.name ?? 'Unknown')
  const label = (i: number) => positions[i] + (mon(i) ? ' · ' + name(i) : '')
  const ready = field.every((_,i) => mon(i))
  const moves = (i: number) => data?.learnsets[mon(i)?.name ?? '']?.moves ?? []
  const bench = (i: number) => roster(i).filter(m => !field.includes(m.pickId) && !actions.some((a,j) => i !== j && a.move === 'swap:' + m.pickId))
  function change(i: number, next: Action) {
    save({ ...practice, actions: actions.map((a,j) => j === i ? next : a) })
  }
  function advance() {
    const lines = actions.map(({move,target},i) => {
      const text = move?.startsWith('swap:') ? 'Switch to ' + name(i,move.slice(5)) :
        (data?.moves[move ?? '']?.name ?? 'Wait') + (target ? ' → ' + target : '')
      return label(i) + ' · ' + text
    })
    save({
      ...empty,
      history: [...history, { field, actions, note, lines }],
      field: field.map((id,i) => actions[i].move?.startsWith('swap:') ? actions[i].move!.slice(5) : id),
    })
    setCopied('')
  }
  function undo() {
    const last = history.at(-1)
    if (!last) return
    save({ history: history.slice(0,-1), field: last.field, actions: last.actions, note: last.note })
    setCopied('')
  }
  const log = history.map((t,i) => ['Turn ' + (i+1), ...t.lines, t.note].filter(Boolean).join('\n')).join('\n\n')
  return <section className="space-y-4">
    <div className="rounded-xl bg-[#102239] p-4 text-white">
      <p className="text-xs font-semibold uppercase tracking-wider text-slate-300">Practice · Turn {history.length+1}</p>
      <h2 className="mt-1 text-xl font-bold">{ready ? 'Plan both sides' : 'Choose two leads per side'}</h2>
      <p className="mt-1 text-sm text-slate-200">Try moves and switches from either roster. You decide the outcome. No damage, legality or turn order is calculated.</p>
    </div>
    <PrepSyncStatus sync={sync} label="Practice" />
    {[2,0].map(start => <div key={start} className="space-y-2">
      <h3 className="font-semibold">{start ? 'Opponent' : 'Your side'}</h3>
      <div className="grid grid-cols-2 gap-2 sm:gap-4">
        {[start,start+1].map(i => {
          const m = mon(i)
          const move = actions[i].move ?? ''
          const chosen = data?.moves[move]
          return <div key={i} className="min-w-0 space-y-2 rounded-xl border bg-card p-2 sm:p-4">
            <div className="flex min-h-16 flex-wrap items-center justify-center gap-2 text-center">
              {m && <PokemonSprite pokemonId={m.pokemonId} pokemonName={m.name} className="h-14 w-14 object-contain" />}
              <strong className="break-words text-sm">{m ? name(i) : positions[i]}</strong>
            </div>
            {!history.length && <select aria-label={positions[i] + ' lead'} className={select} value={field[i]} onChange={e => {
              save({ ...practice,
                field: field.map((id,j) => i === j ? e.target.value : id),
                actions: actions.map((a,j) => i === j || a.move === 'swap:' + e.target.value ? {} : a),
              })
            }}>
              <option value="">Set lead</option>
              {roster(i).map(p => <option key={p.pickId} value={p.pickId} disabled={field.includes(p.pickId) && field[i] !== p.pickId}>{formatPokemonName(p.name)}</option>)}
            </select>}
            {m && <>
              <select className={select} aria-label={positions[i] + ' action'} value={move} onChange={e => change(i,{move:e.target.value})}>
                <option value="">Wait</option>
                <optgroup label="Switch to">{bench(i).map(p => <option key={p.pickId} value={'swap:' + p.pickId}>{formatPokemonName(p.name)}</option>)}</optgroup>
                <optgroup label="Moves">{[...moves(i)].filter(id => data?.moves[id]).sort((a,b) => data!.moves[a].name.localeCompare(data!.moves[b].name)).map(id => <option key={id} value={id}>{data!.moves[id].name}</option>)}</optgroup>
              </select>
              {chosen && <>
                <select className={select} aria-label={positions[i] + ' target'} value={actions[i].target ?? ''} onChange={e => change(i,{move,target:e.target.value})}>
                  <option value="">Target…</option>
                  {positions.map((pos,j) => <option key={pos} value={pos}>{label(j)}</option>)}
                  <option>Both foes</option><option>Field</option><option>All adjacent</option>
                </select>
                <p className="text-xs text-muted-foreground">{chosen.type} · {chosen.category} · {chosen.shortDesc}</p>
              </>}
              {!moves(i).length && <p className="text-xs text-muted-foreground">Moves unavailable</p>}
            </>}
          </div>
        })}
      </div>
    </div>)}
    <label className="block text-sm font-semibold">Expected outcome
      <textarea className="mt-1 w-full rounded-lg border bg-card p-3 text-base font-normal" rows={2} value={note} onChange={e => save({ ...practice, note: e.target.value })} placeholder="What happens if they Protect or switch?" />
    </label>
    <div className="flex flex-wrap gap-2">
      <button className={btn + ' bg-primary text-primary-foreground'} disabled={!ready} onClick={advance}>Play turn {history.length+1}</button>
      <button className={btn} disabled={!history.length} onClick={undo}>Undo turn</button>
      {!!(history.length || note || field.some(Boolean)) && <button type="button" className={btn} onClick={() => {
        if (window.confirm('Clear this practice, including the turn log and notes?')) {
          save(empty)
          setCopied('')
        }
      }}>Reset practice</button>}
      {history.length > 0 && <button className={btn} onClick={async () => {
        try { await navigator.clipboard.writeText(log); setCopied('Copied') }
        catch { setCopied('Select the log below to copy it.') }
      }}>Copy log</button>}
    </div>
    {copied && <p role="status">{copied}</p>}
    {log && <div className="whitespace-pre-wrap rounded-xl border bg-card p-4 text-sm [overflow-wrap:anywhere]">{log}</div>}
  </section>
}
