'use client'

import { useMemo, useState, type ReactNode } from 'react'
import { Clapperboard, NotebookPen } from 'lucide-react'
import { MonLabel } from '@/components/league/prep/shared'
import type { ScoutingBookState } from '@/components/prep/useScoutingBook'
import { usePrepRules } from '@/components/prep/PrepRulesContext'
import { abilityLabel, HQ_CHIP, HQ_SELECT, StatusPill, TypeChip } from '@/components/team-hq/ui'
import { Button } from '@/components/ui/button'
import {
  broughtWeeks, describeSet, EMPTY_NOTE, hasFacts, mergeFacts, NOTE_LIMITS, sameApplied, scoutedSet,
  type Fact, type FactGroup, type FactSource, type ScoutNote,
} from '@/lib/prep/scouting-book'
import { TERA_TYPES } from '@/lib/prep/stats'
import type { PrepData, PrepMon } from '@/lib/prep/types'
import type { ScoutMon } from '@/lib/scouting'
import { cn } from '@/lib/utils'
import { formatPokemonName } from '@/utils/pokemon'

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** Where a fact comes from: an icon with its name for screen readers. */
export function SourceMark({ source }: { source: FactSource }) {
  return (
    <>
      {source !== 'notes' && <><Clapperboard aria-hidden className="h-3 w-3 shrink-0 text-muted-foreground" /><span className="sr-only">Replay</span></>}
      {source !== 'replay' && <><NotebookPen aria-hidden className="h-3 w-3 shrink-0 text-amber-700 dark:text-amber-400" /><span className="sr-only">Your notes</span></>}
    </>
  )
}

const sourceTitle = (f: Fact) => [
  f.weeks.length ? `Replay, ${f.weeks.map(w => `Week ${w}`).join(', ')}` : '',
  f.source !== 'replay' ? 'Your notes' : '',
].filter(Boolean).join(' · ')

function Facts({ label, group, render }: { label: string; group: FactGroup; render?: (value: string) => ReactNode }) {
  if (!group.facts.length) return null
  return (
    <div className="flex min-w-0 gap-2">
      <dt className="w-12 shrink-0 pt-1 text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="flex min-w-0 flex-1 flex-wrap gap-1">
        {group.facts.map(f => (
          <span key={f.value} data-fact={f.source} title={sourceTitle(f)} className={HQ_CHIP}>
            {render ? render(f.value) : <span className="break-words">{f.value}</span>}
            <SourceMark source={f.source} />
          </span>
        ))}
        {group.differs && <StatusPill tone="warn" className="self-center">Your note differs</StatusPill>}
      </dd>
    </div>
  )
}

const FIELD = 'h-11 w-full min-w-0 rounded-md border border-input bg-background px-2 text-base text-foreground md:h-9 md:text-sm focus:outline-none focus:ring-2 focus:ring-ring'
const LABEL = 'flex min-w-0 flex-col gap-1 text-xs text-muted-foreground'

/** My own notes on one Pokemon, for games with no replay (Switch, YouTube). */
function NoteEditor({ mon, note, setNote, data, weeks, bringListWeeks, itemList, disabled }: {
  mon: PrepMon
  note: ScoutNote
  setNote: (patch: Partial<ScoutNote>) => void
  data: PrepData | null
  weeks: { week: number; label: string }[]
  bringListWeeks: readonly number[]
  itemList: string
  disabled: boolean
}) {
  const rules = usePrepRules()
  const id = `scout-${mon.pickId}`
  const [week, setWeek] = useState(weeks[0]?.week ?? 1)
  const entry = note.weeks[week] ?? { brought: false, note: '' }
  const setEntry = (patch: Partial<typeof entry>) => setNote({ weeks: { ...note.weeks, [week]: { ...entry, ...patch } } })
  const reported = bringListWeeks.includes(week)
  // A week with a saved note stays reachable, and so does the open one while its note is being cleared.
  const others = [...new Set([...Object.keys(note.weeks).map(Number), week])].filter(n => !weeks.some(w => w.week === n))
  const choices = others.length ? [...weeks, ...others.map(n => ({ week: n, label: `Week ${n}` }))].sort((a, b) => b.week - a.week) : weeks
  const moves = useMemo(() => {
    const ids = data?.learnsets[mon.name]?.moves ?? []
    return ids.map(m => data!.moves[m]?.name).filter((n): n is string => !!n).sort()
  }, [data, mon.name])
  const input = (key: 'item' | 'ability', label: string, list: string) => (
    <label htmlFor={`${id}-${key}`} className={LABEL}>{label}
      <input id={`${id}-${key}`} name={`${id}-${key}`} list={list} className={FIELD} value={note[key]} maxLength={NOTE_LIMITS.text}
        disabled={disabled} placeholder="Not seen" autoComplete="off" onChange={e => setNote({ [key]: e.target.value })} />
    </label>
  )
  return (
    <fieldset data-scout-editor className="min-w-0 space-y-3 rounded-lg border bg-muted/30 p-3">
      <legend className="px-1 text-xs font-semibold">Your notes on {formatPokemonName(mon.name)}</legend>
      <div className={cn('grid grid-cols-[minmax(0,1fr)] gap-2', rules.tera ? 'sm:grid-cols-3' : 'sm:grid-cols-2')}>
        {input('item', 'Item', itemList)}
        {input('ability', 'Ability', `${id}-abilities`)}
        {rules.tera && (
          <label htmlFor={`${id}-tera`} className={LABEL}>Tera Type
            <select id={`${id}-tera`} name={`${id}-tera`} className={cn(HQ_SELECT, 'w-full md:h-9')} value={note.tera} disabled={disabled} onChange={e => setNote({ tera: e.target.value })}>
              <option value="">Not seen</option>
              {TERA_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
            </select>
          </label>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {note.moves.map((move, i) => (
          <label key={i} htmlFor={`${id}-move-${i}`} className={LABEL}>Move {i + 1}
            <input id={`${id}-move-${i}`} name={`${id}-move-${i}`} list={`${id}-moves`} className={FIELD} value={move} maxLength={NOTE_LIMITS.text}
              disabled={disabled} placeholder="Not seen" autoComplete="off" onChange={e => setNote({ moves: note.moves.map((m, j) => (j === i ? e.target.value : m)) })} />
          </label>
        ))}
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-[12rem_minmax(0,1fr)]">
        <div className="min-w-0 space-y-1">
          <label htmlFor={`${id}-week`} className={LABEL}>Week
            <select id={`${id}-week`} name={`${id}-week`} className={cn(HQ_SELECT, 'w-full md:h-9')} value={week} disabled={disabled} onChange={e => setWeek(Number(e.target.value))}>
              {choices.map(w => <option key={w.week} value={w.week}>{w.label}</option>)}
            </select>
          </label>
          {reported ? (
            <p className="text-xs text-muted-foreground">This week&apos;s report has a bring list.</p>
          ) : (
            <label htmlFor={`${id}-brought`} className="flex min-h-11 items-center gap-2 text-sm md:min-h-9">
              <input id={`${id}-brought`} name={`${id}-brought`} type="checkbox" className="h-5 w-5" checked={entry.brought} disabled={disabled}
                onChange={e => setEntry({ brought: e.target.checked })} />
              Brought this week
            </label>
          )}
        </div>
        <label htmlFor={`${id}-note`} className={LABEL}>Note for that week
          <textarea id={`${id}-note`} name={`${id}-note`} rows={2} className={cn(FIELD, 'h-auto min-h-[5.5rem] py-2 md:h-auto')} value={entry.note} maxLength={NOTE_LIMITS.weekNote}
            disabled={disabled} placeholder="What it did, how it was played" onChange={e => setEntry({ note: e.target.value })} />
        </label>
      </div>
      <datalist id={`${id}-abilities`}>{mon.abilities.map(a => <option key={a} value={abilityLabel(a)} />)}</datalist>
      <datalist id={`${id}-moves`}>{moves.map(m => <option key={m} value={m} />)}</datalist>
    </fieldset>
  )
}

export interface ScoutRosterRowProps {
  mon: PrepMon
  /** What completed reports say; undefined = never seen in one. */
  seen?: ScoutMon
  /** Weeks with any report data, and those with a bring list. */
  withData: readonly number[]
  withBringList: readonly number[]
  /** Weeks I marked for any Pokemon where no report has a bring list. */
  notedWeeks: readonly number[]
  games: number
  leadGames: number
  /** Reports loaded: without them a set in prep is not compared, so no "Update". */
  loaded: boolean
  scouting: ScoutingBookState
  data: PrepData | null
  weeks: { week: number; label: string }[]
  itemList: string
}

/** One drafted Pokemon: how often it came, what it showed, my notes, and "Use in prep". */
export function ScoutRosterRow({ mon, seen, withData, withBringList, notedWeeks, games, leadGames, loaded, scouting, data, weeks, itemList }: ScoutRosterRowProps) {
  const rules = usePrepRules()
  const [editing, setEditing] = useState(false)
  const { book, setNote, putInPrep, undo, sync } = scouting
  const note = book.notes[mon.pickId]
  const applied = book.applied[mon.pickId]
  const facts = mergeFacts(seen?.revealed, note)
  const brought = broughtWeeks(seen?.weeks ?? [], { withData, withBringList }, note, notedWeeks)
  const replaySet = scoutedSet(facts)
  const notesSet = scoutedSet(facts, 'notes')
  // My notes first would put another set in prep, also when a note matches an older replay. Move order alone does not count.
  const differs = notesSet.item !== replaySet.item || notesSet.ability !== replaySet.ability || (rules.tera && notesSet.tera !== replaySet.tera)
    || notesSet.moves.some(m => !replaySet.moves.includes(m))
  const stale = !!applied && loaded && hasFacts(facts) && !sameApplied(applied, replaySet) && !sameApplied(applied, notesSet)
  const name = formatPokemonName(mon.name)
  const busy = sync.status === 'checking'
  const button = 'min-h-11 md:min-h-8'
  const forMon = <span className="sr-only"> for {name}</span>

  return (
    <li data-scout-mon={mon.name} className="space-y-2 py-3">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">
        <MonLabel mon={mon} size="w-8 h-8" wrap className="text-sm font-semibold sm:w-48 sm:shrink-0" />
        <p className="text-xs tabular-nums text-muted-foreground">
          {brought.brought > 0
            ? <span className="font-semibold text-foreground">Brought {brought.brought}/{brought.of} {brought.of === 1 ? 'week' : 'weeks'} ({brought.percent}%)</span>
            : <span>{brought.of > 0 ? `Not brought yet (0/${plural(brought.of, 'week')})` : 'Not brought yet'}</span>}
          {brought.fromNotes > 0 && <> · {brought.fromNotes} from your notes</>}
          {!!seen?.seenGames && <> · {plural(seen.seenGames, 'game')} seen scoring or fainting</>}
          {seen && <> · {plural(seen.games, 'game')} of {games}{leadGames > 0 && <> · Led {seen.leads}/{leadGames}</>} · KOs {seen.direct + seen.passive} · Deaths {seen.faints}</>}
          {rules.tera && !!seen?.tera.length && <> · Tera {seen.tera.length}×</>}
        </p>
      </div>
      {hasFacts(facts) ? (
        <dl className="space-y-1">
          <Facts label="Item" group={facts.item} />
          <Facts label="Ability" group={facts.ability} />
          <Facts label="Moves" group={facts.moves} />
          <Facts label="Tera" group={facts.tera} render={t => <TypeChip type={t.toLowerCase()} />} />
        </dl>
      ) : seen && <p className="text-xs text-muted-foreground">Moves and items not recorded in these reports.</p>}
      {applied && (
        <p data-scout-applied className="break-words rounded-md bg-muted/60 px-2 py-1.5 text-xs">
          <StatusPill tone="good">In prep</StatusPill> {describeSet(applied, rules) || 'No set details'}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {hasFacts(facts) && (!applied || stale) && (
          <Button type="button" size="sm" className={button} disabled={busy} onClick={() => putInPrep(mon.pickId, replaySet)}>
            {applied ? 'Update prep' : 'Use in prep'}{forMon}
          </Button>
        )}
        {differs && (!applied || !sameApplied(applied, notesSet)) && (
          <Button type="button" size="sm" variant="outline" className={button} disabled={busy} onClick={() => putInPrep(mon.pickId, notesSet)}>
            Use my notes{forMon}
          </Button>
        )}
        {applied && (
          <Button type="button" size="sm" variant="outline" className={button} disabled={busy} onClick={() => undo(mon.pickId)}>
            Undo{forMon}
          </Button>
        )}
        <Button type="button" size="sm" variant="ghost" className={button} aria-expanded={editing} onClick={() => setEditing(e => !e)}>
          {editing ? 'Close notes' : note ? 'Edit notes' : 'Add notes'}{forMon}
        </Button>
      </div>
      {editing && (
        <NoteEditor mon={mon} note={note ?? EMPTY_NOTE} setNote={patch => setNote(mon.pickId, patch)} data={data}
          weeks={weeks} bringListWeeks={withBringList} itemList={itemList} disabled={busy} />
      )}
    </li>
  )
}
