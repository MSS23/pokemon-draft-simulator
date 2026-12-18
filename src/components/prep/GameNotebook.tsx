'use client'

import { useState } from 'react'
import type { PrepMon } from '@/lib/prep/types'
import { GameSide } from './GameSide'
import { GameSummary } from './GameSummary'

type Side = Record<string, { role: 'lead' | 'back'; kos: number | null }>
export type Game = { mine: Side; theirs: Side; result: 'win' | 'loss' | ''; notes: string; changes: string }
type Book = { format: 1 | 3; games: Game[] }
type Fixture = { id: string; week: number; home: string; away: string; format: string; status: string }
type Props = {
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

function Editor({ mine, theirs, storage, team, opponent, bestOf }: Props) {
  const [book, setBook] = useState(() => load(storage, bestOf))
  const [index, select] = useState(0)
  const [saved, setSaved] = useState<boolean | null>(null)
  const [summary, showSummary] = useState(false)
  const game = book.games[index]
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
  const update = (patch: Partial<Game>) => save({ ...book, games: book.games.map((g,i) => i === index ? { ...g, ...patch } : g) })
  const reuse = (side: 'mine' | 'theirs', roster: PrepMon[]) => {
    const previous = book.games[index - 1]?.[side]
    if (!previous || Object.keys(game[side]).length) return null
    const entries = Object.entries(previous).filter(([id]) => roster.some(m => m.pickId === id))
    if (!entries.length) return null
    return <button className="min-h-11 rounded-lg border px-3 text-sm font-medium" onClick={() =>
      update({ [side]: Object.fromEntries(entries.map(([id,e]) => [id, { role: e.role, kos: null }])) })}>
      Copy {side === 'mine' ? 'my' : 'their'} Game {index} lineup
    </button>
  }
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
    {summary ? <GameSummary games={games} mine={mine} theirs={theirs} /> : <>
      <div className="flex items-center flex-wrap gap-2">
        <h3 className="font-semibold mr-auto">Game {index+1} result</h3>
        {(['','win','loss'] as const).map(result => <button key={result} className={button} aria-pressed={game.result === result}
          onClick={() => update({ result })}>{result === '' ? 'Unset' : result === 'win' ? 'Won' : 'Lost'}</button>)}
      </div>
      {index > 0 && <div className="flex flex-wrap gap-2">{reuse('mine',mine)}{reuse('theirs',theirs)}</div>}
      <div className="grid gap-4 lg:grid-cols-2 items-start">
        <GameSide title={'You · ' + team} mons={mine} entries={game.mine} onChange={side => update({ mine: side })} />
        <GameSide title={'Opponent · ' + opponent} mons={theirs} entries={game.theirs} onChange={side => update({ theirs: side })} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="text-sm font-semibold">What happened?
          <textarea className="mt-2 w-full rounded-lg border bg-card p-3 text-base font-normal" rows={3} value={game.notes} placeholder="Revealed moves, items, speed order and key turns" onChange={e => update({ notes: e.target.value })} />
        </label>
        <label className="text-sm font-semibold">{index ? 'What did you change?' : 'What would you change?'}
          <textarea className="mt-2 w-full rounded-lg border bg-card p-3 text-base font-normal" rows={3} value={game.changes} placeholder="Different lead, switch or target" onChange={e => update({ changes: e.target.value })} />
        </label>
      </div>
    </>}
  </section>
}
