'use client'

import { useMemo, useState } from 'react'
import { BookOpen, Flag, Search } from 'lucide-react'
import { usePrepRules } from '@/components/prep/PrepRulesContext'
import { Input } from '@/components/ui/input'
import { CollapsibleBlock, HQCard, MoveChip, SectionHeader, STATUS_FILL } from '@/components/team-hq/ui'
import { PREP_FLAG_CATEGORIES, flagLabel, flagMatrix, whoLearns, type FlagMon } from '@/lib/prep/flags'
import type { PrepData, PrepMon } from '@/lib/prep/types'
import { cn } from '@/lib/utils'
import { formatPokemonName } from '@/utils/pokemon'
import { MonLabel, selectClass } from './shared'

interface Props {
  mons: PrepMon[]
  data: PrepData
  onSendToCalc: (pickId: string, moveId: string) => void
}

/** View 1: who learns a move, the flag matrix and full movepools, for the opponent's team. */
export function PrepMovesTab({ mons, data, onSendToCalc }: Props) {
  const team: FlagMon[] = useMemo(() => mons.map(m => ({ name: m.name, abilities: m.abilities })), [mons])
  const allRows = useMemo(() => flagMatrix(team, data, { from: PREP_FLAG_CATEGORIES }), [team, data])
  const rules = usePrepRules()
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
    <div className="space-y-4">
      <HQCard className="space-y-3">
        <SectionHeader icon={Search} as="h3" title="Who learns…?" hint="Check what the opponent can use. Access does not confirm a moveset." />
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {['reflect','lightscreen','auroraveil','tailwind','trickroom','fakeout'].filter(id => data.moves[id]).map(id =>
              <button key={id} type="button" aria-pressed={picked === id} onClick={() => setPicked(picked === id ? '' : id)}
                className="min-h-11 rounded-lg border px-3 text-sm font-medium aria-pressed:bg-primary aria-pressed:text-primary-foreground">
                {data.moves[id].name} · {whoLearns(id, team, data).length}
              </button>)}
          </div>
          {picked && data.moves[picked] && <p className="text-sm">{data.moves[picked].shortDesc}</p>}
          <select aria-label="Pick a move or ability" className={cn(selectClass, 'w-full sm:w-80')} value={picked} onChange={e => setPicked(e.target.value)}>
            <option value="">Pick a move or ability</option>
            {PREP_FLAG_CATEGORIES.map(c => {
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
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            {mons.map(m => (
              <li
                key={m.pickId}
                data-learns={picked ? learners.has(m.name) : undefined}
                className={cn(
                  'rounded-lg border px-2 py-1.5 text-sm font-medium transition-colors',
                  picked && learners.has(m.name) && cn('border-green-600 dark:border-green-500', STATUS_FILL.good),
                  picked && !learners.has(m.name) && 'border-dashed text-muted-foreground',
                )}
              >
                <MonLabel mon={m} size="w-8 h-8" />
              </li>
            ))}
          </ul>
          {picked && (
            <p className="text-sm text-muted-foreground" aria-live="polite">
              {learners.size ? `${learners.size} of ${mons.length} can use ${flagLabel(picked, data)}.` : `Nobody on this team has ${flagLabel(picked, data)}.`}
            </p>
          )}
        </div>
      </HQCard>

      <HQCard className="space-y-3">
        <SectionHeader
          icon={Flag}
          as="h3"
          title="Opponent move access"
          hint={`${rows.length} rows`}
          action={
            <>
              <select aria-label="Category" className={selectClass} value={category} onChange={e => setCategory(e.target.value)}>
                <option value="all">All categories</option>
                {PREP_FLAG_CATEGORIES.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
              <label className="flex min-h-11 md:min-h-8 items-center gap-2 text-sm">
                <input type="checkbox" checked={hideEmpty} onChange={e => setHideEmpty(e.target.checked)} />
                Hide empty
              </label>
            </>
          }
        />
        <div className="divide-y md:hidden">
          {rows.map(r => <div key={r.category + r.flag} className="py-3">
            <strong className="text-sm">{r.label}</strong>
            {data.moves[r.flag]?.shortDesc && <p className="text-xs text-muted-foreground">{data.moves[r.flag].shortDesc}</p>}
            <p className="mt-1 text-sm font-medium text-primary">{r.learners.map(n => formatPokemonName(n)).join(' · ') || 'No known users'}</p>
          </div>)}
          {!rows.length && <p>No matching moves.</p>}
        </div>
        {/* Inner scroll box both ways (relative clips the sr-only cells); the header row and Move column stay put. */}
        <div data-flag-matrix className="hidden md:block relative min-w-0 max-w-full max-h-[28rem] overflow-auto rounded-lg border">
          <table className="w-full border-collapse text-sm">
            <thead className="sticky top-0 z-20 bg-card">
              <tr>
                <th scope="col" className="sticky left-0 z-30 bg-card px-3 py-2 text-left text-xs font-semibold text-muted-foreground border-b border-r">Move</th>
                {mons.map(m => (
                  <th key={m.pickId} scope="col" className="bg-card px-1 py-1 border-b" title={formatPokemonName(m.name)}>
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
                    {data.moves[r.flag]?.shortDesc && <span className="block max-w-44 whitespace-normal text-xs font-normal text-muted-foreground">{data.moves[r.flag].shortDesc}</span>}
                  </th>
                  {mons.map(m => (
                    <td key={m.pickId} className="text-center py-1.5">
                      {r.learners.includes(m.name) ? <span className="text-green-700 dark:text-green-400 font-bold" aria-label="yes">✔</span> : <span className="sr-only">no</span>}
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
      </HQCard>

      <HQCard className="space-y-3">
        <SectionHeader
          icon={BookOpen}
          as="h3"
          title="Movepools"
          hint="Tap a damaging move to open it in the calc."
          action={<Input aria-label="Search moves" placeholder="Search moves" value={search} onChange={e => setSearch(e.target.value)} className="h-11 md:h-8 w-full sm:w-56" />}
        />
        <div className="grid grid-cols-[minmax(0,1fr)] gap-2 md:grid-cols-2 md:gap-3">
          {mons.map(m => {
            const pool = data.learnsets[m.name]
            const moves = (pool?.moves ?? [])
              .map(id => ({ id, move: data.moves[id] }))
              .filter(({ move }) => move && (!q || move.name.toLowerCase().includes(q)))
              .sort((a, b) => a.move.name.localeCompare(b.move.name))
            const count = pool ? `${q ? `${moves.length} of ` : ''}${pool.moves.length} moves${pool.from === rules.dataSource ? '' : ` (${pool.from})`}` : 'No movepool data'
            return (
              <div key={m.pickId} data-movepool={m.name} className="rounded-lg border px-3 py-1">
                {/* Closed on phones until you search; a search opens every pool so the matches show. */}
                <CollapsibleBlock
                  key={q ? 'search' : 'idle'}
                  title={<MonLabel mon={m} size="w-8 h-8" />}
                  badge={<span className="shrink-0 text-xs text-muted-foreground tabular-nums">{count}</span>}
                  defaultOpen={!!q}
                  defaultOpenDesktop={!q}
                  headingLevel="h4"
                  bodyClassName="pb-2"
                >
                  <div className="flex flex-wrap gap-1">
                    {moves.map(({ id, move }) => (
                      <MoveChip
                        key={id}
                        name={move.name}
                        type={move.type}
                        title={`${move.type} · ${move.category}${move.basePower ? ` · ${move.basePower} BP` : ''} · ${move.shortDesc}${move.category !== 'Status' ? ' · Click to calc' : ''}`}
                        onClick={move.category !== 'Status' ? () => onSendToCalc(m.pickId, id) : undefined}
                      />
                    ))}
                    {pool && moves.length === 0 && <span className="text-xs text-muted-foreground">No match.</span>}
                  </div>
                </CollapsibleBlock>
              </div>
            )
          })}
        </div>
      </HQCard>
    </div>
  )
}
