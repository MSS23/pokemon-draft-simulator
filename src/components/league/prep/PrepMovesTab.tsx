'use client'

import { useMemo, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { FLAG_CATEGORIES, flagLabel, flagMatrix, whoLearns, type FlagMon } from '@/lib/prep/flags'
import type { PrepData, PrepMon } from '@/lib/prep/types'
import { cn } from '@/lib/utils'
import { MonLabel, selectClass, TypePill } from './shared'

interface Props {
  mons: PrepMon[]
  data: PrepData
  onSendToCalc: (pickId: string, moveId: string) => void
}

/** View 1: who learns a move, the flag matrix and full movepools, for the opponent's team. */
export function PrepMovesTab({ mons, data, onSendToCalc }: Props) {
  const team: FlagMon[] = useMemo(() => mons.map(m => ({ name: m.name, abilities: m.abilities })), [mons])
  const allRows = useMemo(() => flagMatrix(team, data), [team, data])
  const [picked, setPicked] = useState('')
  const [category, setCategory] = useState('all')
  const [hideEmpty, setHideEmpty] = useState(true)
  const [search, setSearch] = useState('')

  const otherMoves = useMemo(() => {
    const flagged = new Set(allRows.map(r => r.flag))
    return [...new Set(mons.flatMap(m => data.learnsets[m.name]?.moves ?? []))]
      .filter(id => !flagged.has(id) && data.moves[id])
      .sort((a, b) => data.moves[a].name.localeCompare(data.moves[b].name))
  }, [mons, data, allRows])
  const learners = new Set(picked ? whoLearns(picked, team, data) : [])
  const rows = allRows.filter(r => (category === 'all' || r.category === category) && (!hideEmpty || r.learners.length))
  const q = search.trim().toLowerCase()

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Who learns…?</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <select aria-label="Pick a move or ability" className={cn(selectClass, 'w-full sm:w-80')} value={picked} onChange={e => setPicked(e.target.value)}>
            <option value="">Pick a move or ability</option>
            {FLAG_CATEGORIES.map(c => {
              const options = allRows.filter(r => r.category === c.id)
              return options.length ? (
                <optgroup key={c.id} label={c.label}>
                  {options.map(r => <option key={`${c.id}-${r.flag}`} value={r.flag}>{r.label}</option>)}
                </optgroup>
              ) : null
            })}
            <optgroup label="Every other move on this team">
              {otherMoves.map(id => <option key={id} value={id}>{data.moves[id].name}</option>)}
            </optgroup>
          </select>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
            {mons.map(m => (
              <div
                key={m.pickId}
                className={cn(
                  'rounded-lg border px-2 py-2 text-sm font-medium transition-colors',
                  picked && learners.has(m.name) && 'border-green-500 bg-green-100 dark:bg-green-900/40',
                  picked && !learners.has(m.name) && 'opacity-50',
                )}
              >
                <MonLabel mon={m} size="w-10 h-10" />
              </div>
            ))}
          </div>
          {picked && (
            <p className="text-sm text-muted-foreground" aria-live="polite">
              {learners.size ? `${learners.size} of ${mons.length} can use ${flagLabel(picked, data)}.` : `Nobody on this team has ${flagLabel(picked, data)}.`}
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3 flex flex-row flex-wrap items-center gap-3 space-y-0">
          <CardTitle className="text-base mr-auto">Flagged moves</CardTitle>
          <select aria-label="Category" className={selectClass} value={category} onChange={e => setCategory(e.target.value)}>
            <option value="all">All categories</option>
            {FLAG_CATEGORIES.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={hideEmpty} onChange={e => setHideEmpty(e.target.checked)} />
            Hide empty rows
          </label>
        </CardHeader>
        <CardContent className="p-0 sm:px-6 sm:pb-6">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr>
                  <th scope="col" className="sticky left-0 z-10 bg-card px-3 py-2 text-left text-xs font-semibold text-muted-foreground border-b border-r">Move</th>
                  {mons.map(m => (
                    <th key={m.pickId} scope="col" className="px-1 py-1 border-b" title={m.name}>
                      <MonLabel mon={m} className="flex-col gap-0 text-[10px] font-normal max-w-[4.5rem] mx-auto" />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map(r => (
                  <tr key={`${r.category}-${r.flag}`} className="border-b last:border-b-0">
                    <th scope="row" className="sticky left-0 z-10 bg-card px-3 py-1.5 text-left font-medium border-r whitespace-nowrap">
                      {r.label}
                      <span className="ml-2 text-[11px] font-normal text-muted-foreground">{FLAG_CATEGORIES.find(c => c.id === r.category)?.label}</span>
                    </th>
                    {mons.map(m => (
                      <td key={m.pickId} className="text-center py-1.5">
                        {r.learners.includes(m.name) ? <span className="text-green-600 dark:text-green-400 font-bold" aria-label="yes">✔</span> : <span className="sr-only">no</span>}
                      </td>
                    ))}
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr><td colSpan={mons.length + 1} className="px-3 py-6 text-center text-muted-foreground">No flagged moves in this category.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3 flex flex-row flex-wrap items-center gap-3 space-y-0">
          <CardTitle className="text-base mr-auto">Movepools</CardTitle>
          <Input aria-label="Search moves" placeholder="Search moves" value={search} onChange={e => setSearch(e.target.value)} className="h-9 w-full sm:w-64" />
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          {mons.map(m => {
            const pool = data.learnsets[m.name]
            const moves = (pool?.moves ?? [])
              .map(id => ({ id, move: data.moves[id] }))
              .filter(({ move }) => move && (!q || move.name.toLowerCase().includes(q)))
              .sort((a, b) => a.move.name.localeCompare(b.move.name))
            return (
              <div key={m.pickId} className="rounded-lg border p-3">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <MonLabel mon={m} size="w-10 h-10" className="font-semibold" />
                  <span className="text-xs text-muted-foreground shrink-0">
                    {pool ? `${pool.moves.length} moves${pool.from === 'champions' ? '' : ` (${pool.from})`}` : 'No movepool data'}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1">
                  {moves.map(({ id, move }) => (
                    <TypePill
                      key={id}
                      type={move.type}
                      title={`${move.category}${move.basePower ? ` · ${move.basePower} BP` : ''} · ${move.shortDesc}${move.category !== 'Status' ? ' · Click to calc' : ''}`}
                      onClick={move.category !== 'Status' ? () => onSendToCalc(m.pickId, id) : undefined}
                    >
                      {move.name}
                    </TypePill>
                  ))}
                  {pool && moves.length === 0 && <span className="text-xs text-muted-foreground">No match.</span>}
                </div>
              </div>
            )
          })}
        </CardContent>
      </Card>
    </div>
  )
}
