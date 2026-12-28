/**
 * The coach's private scouting book for one opponent: what they saw themselves (Switch or
 * YouTube games) and which scouted sets they put in prep. Replay facts come from
 * src/lib/scouting.ts and are never changed here: `mergeFacts` shows both sources side by side.
 *
 * Privacy: only completed-match reports and this coach's own notes ever reach these types.
 */
import { MAX_IMPORT_WEEKS } from '@/lib/league-schedule-import'
import { pasteField } from '@/lib/pokepaste-parser'
import type { Observed, ObservedSet } from '@/lib/scouting'
import type { PrepRules } from './format-rules'
import { toId } from './ids'
import type { SeenUtility } from './utility-matrix'

/** Weeks go as far as a schedule import allows (client here, server through scouting-schema.ts). */
export const NOTE_LIMITS = { text: 40, weekNote: 200, moves: 4, maxWeek: MAX_IMPORT_WEEKS, mons: 40, seen: 24, undo: 5 } as const

export interface WeekNote { brought: boolean; note: string }

/** What the coach saw of one opposing Pokemon. '' = not seen. */
export interface ScoutNote {
  item: string
  ability: string
  tera: string
  /** Always four slots; '' for an empty one. */
  moves: string[]
  /** Week number -> what happened that week. */
  weeks: Record<string, WeekNote>
}

/** A scouted set as put in prep: a snapshot, so new reports never change prep on their own. */
export interface AppliedSet {
  item?: string
  ability?: string
  tera?: string
  /** At most four. */
  moves: string[]
  /** Everything seen, for the utility matrix (can be more than one set's worth). */
  seen: { moves: string[]; abilities: string[] }
}
/** A set in prep with the ones it replaced, latest first, for Undo. Absent in books saved before Undo kept them. */
export interface AppliedEntry extends AppliedSet { previous?: AppliedSet[] }
export type AppliedSets = Record<string, AppliedEntry>

export interface ScoutingBook {
  v: 1
  /** Opponent pick id -> my notes. */
  notes: Record<string, ScoutNote>
  /** Opponent pick id -> the set in prep. */
  applied: AppliedSets
}

export const EMPTY_NOTE: ScoutNote = { item: '', ability: '', tera: '', moves: ['', '', '', ''], weeks: {} }
export const EMPTY_BOOK: ScoutingBook = { v: 1, notes: {}, applied: {} }

export const scoutingKey = (storeKey: string | null, myTeamId?: string, opponentId?: string): string | null =>
  storeKey && myTeamId && opponentId ? `${storeKey}:scouting:${myTeamId}:${opponentId}` : null

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
// Not trimmed: this runs on every keystroke, and trimming would eat the space in "Fake Out".
// One line each, because these fields are exported as a paste.
const text = (v: unknown) => (typeof v === 'string' ? pasteField(v).slice(0, NOTE_LIMITS.text) : '')
const list = (v: unknown, max: number) => (Array.isArray(v) ? v.map(x => text(x).trim()).filter(Boolean).slice(0, max) : [])

function readNote(raw: Record<string, unknown>): ScoutNote {
  const moves = Array.isArray(raw.moves) ? raw.moves : []
  const weeks: Record<string, WeekNote> = {}
  for (const [week, v] of Object.entries(isObj(raw.weeks) ? raw.weeks : {})) {
    if (!/^[1-9]\d?$/.test(week) || Number(week) > NOTE_LIMITS.maxWeek || !isObj(v)) continue
    const entry = { brought: v.brought === true, note: typeof v.note === 'string' ? v.note.slice(0, NOTE_LIMITS.weekNote) : '' }
    if (entry.brought || entry.note) weeks[week] = entry
  }
  return {
    item: text(raw.item), ability: text(raw.ability), tera: text(raw.tera),
    moves: Array.from({ length: NOTE_LIMITS.moves }, (_, i) => text(moves[i])),
    weeks,
  }
}

function readApplied(raw: Record<string, unknown>): AppliedSet {
  const one = (v: unknown) => text(v).trim() || undefined
  const seen = isObj(raw.seen) ? raw.seen : {}
  const [item, ability, tera] = [one(raw.item), one(raw.ability), one(raw.tera)]
  return {
    ...(item && { item }), ...(ability && { ability }), ...(tera && { tera }),
    moves: list(raw.moves, NOTE_LIMITS.moves),
    seen: { moves: list(seen.moves, NOTE_LIMITS.seen), abilities: list(seen.abilities, NOTE_LIMITS.seen) },
  }
}

function readEntry(raw: Record<string, unknown>): AppliedEntry {
  const previous = (Array.isArray(raw.previous) ? raw.previous : []).filter(isObj).slice(0, NOTE_LIMITS.undo).map(readApplied)
  return { ...readApplied(raw), ...(previous.length > 0 && { previous }) }
}

/** Anything read back from storage (old, corrupt, hand-edited) -> a valid, bounded book. */
export function readScoutingBook(raw: unknown): ScoutingBook {
  if (!isObj(raw)) return EMPTY_BOOK
  const entries = <T>(v: unknown, read: (o: Record<string, unknown>) => T) => Object.fromEntries(
    Object.entries(isObj(v) ? v : {}).filter((e): e is [string, Record<string, unknown>] => isObj(e[1]))
      .slice(0, NOTE_LIMITS.mons).map(([id, o]) => [id, read(o)]))
  return { v: 1, notes: entries(raw.notes, readNote), applied: entries(raw.applied, readEntry) }
}

export const noteIsEmpty = (n: ScoutNote): boolean =>
  ![n.item, n.ability, n.tera, ...n.moves].some(s => s.trim()) && Object.keys(n.weeks).length === 0

export type FactSource = 'replay' | 'notes' | 'both'
export interface Fact { value: string; source: FactSource; /** Weeks seen in replays. */ weeks: number[] }

/** Item, ability and Tera are one per set: `differs` = my note names something no replay showed. */
export interface FactGroup { facts: Fact[]; differs: boolean }
export interface MonFacts { item: FactGroup; ability: FactGroup; moves: FactGroup; tera: FactGroup }

function group(observed: readonly Observed[], noted: readonly string[], single: boolean): FactGroup {
  const facts: Fact[] = observed.map(o => ({ value: o.value, source: 'replay', weeks: o.weeks }))
  let differs = false
  for (const raw of noted) {
    const value = raw.trim()
    if (!value) continue
    const same = facts.find(f => toId(f.value) === toId(value))
    if (same) { if (same.source === 'replay') same.source = 'both'; continue }
    if (single && observed.length > 0) differs = true
    facts.push({ value, source: 'notes', weeks: [] })
  }
  return { facts, differs }
}

const NOTHING: ObservedSet = { items: [], abilities: [], moves: [], tera: [] }

/** Replay facts and my notes together, replay first (latest week first), each with its source. */
export function mergeFacts(observed: ObservedSet = NOTHING, note: ScoutNote = EMPTY_NOTE): MonFacts {
  return {
    item: group(observed.items, [note.item], true),
    ability: group(observed.abilities, [note.ability], true),
    moves: group(observed.moves, note.moves, false),
    tera: group(observed.tera, [note.tera], true),
  }
}

export const hasFacts = (f: MonFacts): boolean => Object.values(f).some((g: FactGroup) => g.facts.length > 0)

/** The set to put in prep: the latest replay facts with my notes filling gaps, or my notes first. */
export function scoutedSet(facts: MonFacts, prefer: 'replay' | 'notes' = 'replay'): AppliedSet {
  const order = ({ facts: all }: FactGroup) => (prefer === 'replay' ? all : [...all.filter(f => f.source !== 'replay'), ...all.filter(f => f.source === 'replay')])
  const first = (g: FactGroup) => order(g)[0]?.value.slice(0, NOTE_LIMITS.text)
  const [item, ability, tera] = [first(facts.item), first(facts.ability), first(facts.tera)]
  const values = (g: FactGroup) => order(g).map(f => f.value.slice(0, NOTE_LIMITS.text))
  return {
    ...(item && { item }), ...(ability && { ability }), ...(tera && { tera }),
    moves: values(facts.moves).slice(0, NOTE_LIMITS.moves),
    seen: { moves: values(facts.moves).slice(0, NOTE_LIMITS.seen), abilities: values(facts.ability).slice(0, NOTE_LIMITS.seen) },
  }
}

/** Same set, whatever the key order after a trip through storage. */
export function sameApplied(a: AppliedSet, b: AppliedSet): boolean {
  const flat = (s: AppliedSet) => JSON.stringify([s.item, s.ability, s.tera, s.moves, s.seen.moves, s.seen.abilities])
  return flat(a) === flat(b)
}

/** Puts a set in prep and keeps the one it replaces for Undo. */
export function applySet(applied: AppliedSets, pickId: string, set: AppliedSet): AppliedSets {
  const now = applied[pickId]
  if (!now) return { ...applied, [pickId]: set }
  if (sameApplied(now, set)) return applied
  const { previous = [], ...replaced } = now
  return { ...applied, [pickId]: { ...set, previous: [replaced, ...previous].slice(0, NOTE_LIMITS.undo) } }
}

/** Back to the set that was in prep before; the first one is removed. */
export function undoSet(applied: AppliedSets, pickId: string): AppliedSets {
  const { [pickId]: entry, ...others } = applied
  const [last, ...older] = entry?.previous ?? []
  return last ? { ...applied, [pickId]: { ...last, ...(older.length > 0 && { previous: older }) } } : others
}

export const seenUtility = (applied: AppliedSets): SeenUtility =>
  Object.fromEntries(Object.entries(applied).map(([id, s]) => [id, s.seen]))

/** "Choice Scarf · Rough Skin · Earthquake, Protect", leaving Tera out where the format has none. */
export const describeSet = (s: AppliedSet, rules: Pick<PrepRules, 'tera'>): string =>
  [s.item, s.ability, rules.tera && s.tera ? `Tera ${s.tera}` : '', s.moves.join(', ')].filter(Boolean).join(' · ')

/**
 * Weeks a Pokemon was brought, out of the weeks we know anything about. My notes add a week only
 * where no report has a bring list: a bring list is a fact and stays as reported.
 */
export function broughtWeeks(
  reported: readonly number[],
  weeks: { withData: readonly number[]; withBringList: readonly number[] },
  note: ScoutNote | undefined,
  notedWeeks: readonly number[],
): { brought: number; of: number; fromNotes: number; percent: number } {
  const mine = Object.entries(note?.weeks ?? {}).filter(([, w]) => w.brought).map(([w]) => Number(w))
    .filter(w => !reported.includes(w) && !weeks.withBringList.includes(w))
  const of = new Set([...weeks.withData, ...notedWeeks]).size
  const brought = reported.length + mine.length
  return { brought, of, fromNotes: mine.length, percent: of ? Math.round((brought / of) * 100) : 0 }
}
