'use client'

import { useId, useMemo, useState } from 'react'
import { itemNames } from '@/lib/prep/team-builder'
import { usePrepRules } from './PrepRulesContext'
import { parsePokePaste } from '@/lib/pokepaste-parser'
import { formatPokemonName } from '@/utils/pokemon'
import type { PrepData, PrepMon } from '@/lib/prep/types'
import { GameSide } from './GameSide'
import { GameSummary } from './GameSummary'

type Side = Record<string, { role: 'lead' | 'back'; kos: number | null; position?: number }>
export type Game = { mine: Side; theirs: Side; result: 'win' | 'loss' | ''; notes: string; changes: string }
type Book = { moves?: Record<string, string[]>; openSheet?: boolean; revealed?: Record<string,string>; sheet?: Record<string,string>; format: 1 | 3; games: Game[] }
type Fixture = { id: string; week: number; home: string; away: string; format: string; status: string }
type Props = {
  data?: PrepData | null
  mine: PrepMon[]; theirs: PrepMon[]; storage: string | null
  team: string; opponent: string; fixtures: Fixture[]; bestOf: 1 | 3
}

function validSide(side: Side) {
  return !!side && typeof side === 'object' && Object.values(side).every(e =>
    e && ['lead','back'].includes(e.role) && (e.kos === null || (Number.isInteger(e.kos) && e.kos >= 0 && e.kos <= 4)))
}

function load(storage: string | null, format: 1 | 3): Book {
  const fresh = { format, games: Array.from({ length: 3 }, (): Game => ({ mine: {}, theirs: {}, result: '', notes: '', changes: '' })) }
  if (!storage || typeof window === 'undefined') return fresh
  try {
    const book = JSON.parse(localStorage.getItem(storage) || 'null') as Book
    if (book && [1,3].includes(book.format) && book.games.length === 3 && book.games.every(g =>
      validSide(g.mine) && validSide(g.theirs) && typeof g.notes === 'string' && typeof g.changes === 'string' && ['win','loss',''].includes(g.result))) return book
  } catch { /* In-memory editing still works when storage is blocked. */ }
  return fresh
}

export function GameNotebook(props: Props) {
  const { fixtures, storage } = props
  const [choice, choose] = useState('')
  const fixture = fixtures.find(f => f.id === choice) ?? fixtures.find(f => ['scheduled','in_progress'].includes(f.status)) ?? fixtures.at(-1)
  const id = fixture?.id ?? 'practice'
  return <div className="space-y-3">
    {fixtures.length > 1 && <label className="text-sm font-semibold">Fixture
      <select className="ml-3 h-11 rounded-lg border bg-background px-3" value={id} onChange={e => choose(e.target.value)}>
        {fixtures.map(f => <option key={f.id} value={f.id}>Week {f.week} · {f.status.replace('_',' ')}</option>)}
      </select>
    </label>}
    <Editor {...props} key={id} storage={storage && storage + ':' + id}
      bestOf={fixture ? fixture.format === 'best_of_1' ? 1 : 3 : props.bestOf} />
  </div>
}

function Editor({ data, mine, theirs, storage, team, opponent, bestOf }: Props) {
  const [book, setBook] = useState(() => load(storage, bestOf))
  const [index, select] = useState(0)
  const [saved, setSaved] = useState<boolean | null>(null)
  const [summary, showSummary] = useState(false)
  const game = book.games[index]
  const rules = usePrepRules()
  const itemList = 'items-' + useId().replace(/:/g, '')
  const options = useMemo(() => itemNames(rules).map(item => <option key={item} value={item} />), [rules])
  const [paste, setPaste] = useState('')
  const [feedback, report] = useState('')
  const source = book.openSheet ? 'sheet' : 'revealed'
  const items = book[source] ?? {}
  const [selected, setSelected] = useState('')
  const target = theirs.find(mon => mon.pickId === selected) ?? theirs[0]
  const moves = book.moves ?? {}
  const moveList = 'moves-' + useId().replace(/:/g, '')
  const suggestions = useMemo(() => {
    if (!data || !target) return []
    const ids = data.learnsets[target.name]?.moves ?? Object.keys(data.moves)
    return ids.map(id => data.moves[id]?.name).filter(Boolean).sort().map(name => <option key={name} value={name} />)
  }, [data, target])
  const sweep = book.format === 3 && !!book.games[0].result && book.games[0].result === book.games[1].result
  const games = book.games.slice(0, sweep ? 2 : book.format)
  const wins = games.filter(g => g.result === 'win').length
  const losses = games.filter(g => g.result === 'loss').length
  const clinch = book.format === 1 ? 1 : 2
  const save = (next: Book) => {
    setBook(next)
    try {
      if (storage) localStorage.setItem(storage, JSON.stringify(next))
      setSaved(!!storage)
    } catch { setSaved(false) }
  }
  const itemProps = {
    itemList, items, openSheet: !!book.openSheet,
    setItem: (id:string,item:string) => save({ ...book, [source]: { ...items, [id]: item } }),
  }
  function importItems() {
    const normalize = (s:string) => s.toLowerCase().replace(/[^a-z0-9]/g,'')
    const found: Record<string,string> = {}
    const sets = parsePokePaste(paste)
    for (const set of sets) {
      const matches = theirs.filter(m => normalize(m.name) === normalize(set.name))
      if (matches.length === 1 && set.item) found[matches[0].pickId] = set.item
    }
    const count = Object.keys(found).length
    if (count) { save({ ...book, sheet: { ...found, ...book.sheet } }); setPaste('') }
    report(count ? count + ' items matched. Existing entries kept. Check unmatched forms manually.' : 'No matching items. Use Pokémon @ Item with the exact form name.')
  }
  const update = (patch: Partial<Game>) => save({ ...book, games: book.games.map((g,i) => i === index ? { ...g, ...patch } : g) })
  const reuse = (side: 'mine' | 'theirs', roster: PrepMon[]) => {
    const previous = book.games[index - 1]?.[side]
    if (!previous || Object.keys(game[side]).length) return null
    const entries = Object.entries(previous).filter(([id]) => roster.some(m => m.pickId === id))
    if (!entries.length) return null
    return <button className="min-h-11 rounded-lg border px-3 text-sm font-medium" onClick={() =>
      update({ [side]: Object.fromEntries(entries.map(([id,e]) => [id, { role: e.role, position: e.position, kos: null }])) })}>
      Copy {side === 'mine' ? 'my' : 'their'} Game {index} lineup
    </button>
  }
  const field = 'mt-1 min-h-11 w-full min-w-0 rounded-lg border bg-background px-2 text-base font-normal'
  const button = 'min-h-11 rounded-lg border px-3 text-sm font-semibold aria-pressed:bg-primary aria-pressed:text-primary-foreground'
  return <section aria-label="Game notebook" className="space-y-4">
    <div className="rounded-xl bg-[#102239] p-4 text-white">
      <div className="flex items-center justify-between gap-3">
        <div><h2 className="text-lg font-bold">{wins >= clinch ? 'Series won' : losses >= clinch ? 'Series lost' : 'Game notes'}</h2>
          <p className="text-sm text-slate-300">{book.format === 1 ? 'One game decides the match' : 'First to two wins'}</p>
        </div>
        <strong className="text-3xl tabular-nums whitespace-nowrap">{wins} – {losses}</strong>
      </div>
      <div className="mt-3 flex gap-2 flex-wrap">
        {([1,3] as const).map(format => <button key={format} className="rounded-lg border border-slate-500 px-3 min-h-11 text-sm aria-pressed:bg-white aria-pressed:text-slate-950"
          aria-pressed={book.format === format} onClick={() => { select(0); save({ ...book, format }) }}>Best of {format}</button>)}
      </div>
      <p role="status" className="mt-3 text-xs text-slate-200">{saved === false || !storage ? 'Not saved. Keep this page open.' : saved ? 'Saved in this browser only.' : 'Private to this browser.'} No scores or league stats are submitted.</p>
    </div>
    <div className="flex gap-1">
      {games.map((g,i) => <button key={i} className={button + ' flex-1 !px-1'} aria-pressed={!summary && index === i} onClick={() => { select(i); showSummary(false) }}>
        Game {i+1}{g.result ? g.result === 'win' ? ' · W' : ' · L' : ''}
      </button>)}
      <button className={button} aria-pressed={summary} onClick={() => showSummary(true)}>Summary</button>
    </div>
    {(sweep || book.format === 1) && <p className="text-xs text-muted-foreground">{sweep ? 'Decided in two games.' : 'Only Game 1 counts.'} Later notes are kept and excluded from totals.</p>}
    {summary ? <GameSummary moves={book.openSheet ? undefined : moves} items={items} games={games} mine={mine} theirs={theirs} /> : <>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="text-sm font-semibold">What happened?
          <textarea className="mt-2 w-full rounded-lg border bg-card p-3 text-base font-normal" rows={2} value={game.notes} placeholder="Speed order, switches, key turns…" onChange={e => update({ notes: e.target.value })} />
        </label>
        <label className="text-sm font-semibold">{index ? 'What did you change?' : 'What would you change?'}
          <textarea className="mt-2 w-full rounded-lg border bg-card p-3 text-base font-normal" rows={2} value={game.changes} placeholder="Different lead, switch or target" onChange={e => update({ changes: e.target.value })} />
        </label>
      </div>
    <section className="rounded-xl border bg-card p-3 space-y-2">
      <div className="grid grid-cols-2 gap-2">
        <button className={button} aria-pressed={!book.openSheet} onClick={() => save({...book,openSheet:false})}>Closed · CTS</button>
        <button className={button} aria-pressed={!!book.openSheet} onClick={() => save({...book,openSheet:true})}>Open · OTS</button>
      </div>
      <p className="text-sm text-muted-foreground">{book.openSheet ? 'Enter visible items or paste the opposing sheet.' : 'Record moves and items as you see them.'} Entries carry across this set.</p>
      {book.openSheet && <details>
        <summary className="cursor-pointer py-2 text-sm font-semibold">Import opponent items</summary>
        <textarea aria-label="Opponent open sheet" rows={4} className="w-full rounded-lg border bg-background p-2" value={paste} onChange={e => {setPaste(e.target.value); report('')}} placeholder="Sylveon @ Throat Spray" />
        <button className={button} onClick={importItems}>Import items</button>
        <p role="status" className="text-xs">{feedback}</p>
      </details>}
      {!book.openSheet && target && <div className="space-y-2">
        <div className="grid grid-cols-2 gap-2">
          <label className="min-w-0 text-sm font-medium">Opponent Pokémon
            <select className={field} value={target.pickId} onChange={e => setSelected(e.target.value)}>
              {theirs.map(m => <option key={m.pickId} value={m.pickId}>{formatPokemonName(m.name)}</option>)}
            </select>
          </label>
          <label className="min-w-0 text-sm font-medium">Held item
            <input className={field} list={itemList} placeholder="Unknown" value={items[target.pickId] ?? ''} onChange={e => itemProps.setItem(target.pickId, e.target.value)} />
          </label>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[0,1,2,3].map(slot => <input key={slot} className={field} list={moveList}
            aria-label={formatPokemonName(target.name) + ' move ' + (slot + 1)} placeholder={'Move ' + (slot + 1)}
            value={moves[target.pickId]?.[slot] ?? ''} onChange={e => {
              const next = Array.from({ length: 4 }, (_, i) => moves[target.pickId]?.[i] ?? '')
              next[slot] = e.target.value
              save({ ...book, moves: { ...moves, [target.pickId]: next } })
            }} />)}
        </div>
        <datalist id={moveList}>{suggestions}</datalist>
      </div>}
      <datalist id={itemList}>{options}</datalist>
    </section>
      <div className="flex items-center flex-wrap gap-2">
        <h3 className="font-semibold mr-auto">Game {index+1} result</h3>
        {(['','win','loss'] as const).map(result => <button key={result} className={button} aria-pressed={game.result === result}
          onClick={() => update({ result })}>{result === '' ? 'Unset' : result === 'win' ? 'Won' : 'Lost'}</button>)}
      </div>
      {index > 0 && <div className="flex flex-wrap gap-2">{reuse('mine',mine)}{reuse('theirs',theirs)}</div>}
      <div className="grid gap-4 lg:grid-cols-2 items-start">
        <GameSide {...itemProps} title={'You · ' + team} mons={mine} entries={game.mine} onChange={side => update({ mine: side })} />
        <GameSide {...itemProps} title={'Opponent · ' + opponent} mons={theirs} entries={game.theirs} onChange={side => update({ theirs: side })} />
      </div>
    </>}
  </section>
}
