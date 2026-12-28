/** The private scouting book: stored data is cleaned, notes merge beside replay facts, and what "Use in prep" keeps. */
import { describe, expect, it } from 'vitest'
import {
  applySet, broughtWeeks, EMPTY_BOOK, EMPTY_NOTE, mergeFacts, NOTE_LIMITS, readScoutingBook, sameApplied, scoutedSet, scoutingKey, seenUtility, undoSet,
} from '@/lib/prep/scouting-book'
import { MAX_IMPORT_WEEKS } from '@/lib/league-schedule-import'
import { scoutingBookSchema } from '@/lib/prep/scouting-schema'
import type { ObservedSet } from '@/lib/scouting'

const observed: ObservedSet = {
  items: [{ value: 'Choice Scarf', weeks: [3] }, { value: 'Life Orb', weeks: [1] }],
  abilities: [],
  moves: ['Earthquake', 'Protect', 'Dragon Claw', 'Rock Slide', 'Stomping Tantrum'].map(value => ({ value, weeks: [3] })),
  tera: [],
}

describe('readScoutingBook', () => {
  it.each([null, 'x', [], 7, { notes: 'x', applied: [] }])('reads %j as an empty book', raw => {
    expect(readScoutingBook(raw)).toEqual(EMPTY_BOOK)
  })

  it('bounds text, moves and weeks, and what it returns is accepted by the server', () => {
    const book = readScoutingBook({
      notes: { p1: {
        item: 'x'.repeat(500), ability: 5, tera: 'Steel', moves: ['Fake ', 'b', 'c', 'd', 'e'],
        weeks: { 2: { brought: true, note: 'n'.repeat(999) }, 99: { brought: true }, x: {}, 4: { brought: false, note: '' } },
      } },
      applied: { p1: { item: ' Life Orb ', moves: ['a', '', 'b', 'c', 'd', 'e'], seen: null, sneaky: 1 } },
    })
    const note = book.notes.p1
    expect(note.item).toHaveLength(NOTE_LIMITS.text)
    expect(note.ability).toBe('')
    expect(note.moves).toEqual(['Fake ', 'b', 'c', 'd']) // the space survives, so "Fake Out" can be typed
    expect(note.weeks).toEqual({ 2: { brought: true, note: 'n'.repeat(NOTE_LIMITS.weekNote) } })
    expect(book.applied.p1).toEqual({ item: 'Life Orb', moves: ['a', 'b', 'c', 'd'], seen: { moves: [], abilities: [] } })
    expect(scoutingBookSchema.safeParse(book).success).toBe(true)
  })

  it('stores item, ability, Tera and moves as one line each; a week note keeps its lines', () => {
    const { notes, applied } = readScoutingBook({
      notes: { p1: { item: 'Leftovers\n- Fake', ability: '- Rough\tSkin', tera: 'Steel\r\n', moves: ['\nProtect'], weeks: { 2: { note: 'Led\nwon' } } } },
      applied: { p1: { item: 'A\nB', moves: ['- C\u0007'], seen: { moves: ['D\nE'], abilities: [] }, previous: [{ item: 'F\nG' }, 'junk'] } },
    })
    expect(notes.p1).toMatchObject({ item: 'Leftovers - Fake', ability: 'Rough Skin', tera: 'Steel ', moves: ['Protect', '', '', ''], weeks: { 2: { note: 'Led\nwon' } } })
    expect(applied.p1).toEqual({ item: 'A B', moves: ['C'], seen: { moves: ['D E'], abilities: [] }, previous: [{ item: 'F G', moves: [], seen: { moves: [], abilities: [] } }] })
  })

  it('keeps every week a schedule import can hold, on the client and the server; the week after is dropped and refused', () => {
    expect(NOTE_LIMITS.maxWeek).toBe(MAX_IMPORT_WEEKS)
    const entry = { brought: true, note: 'Late season' }
    const book = readScoutingBook({ notes: { p1: { weeks: { 31: entry, 52: entry, 53: entry } } } })
    expect(book.notes.p1.weeks).toEqual({ 31: entry, 52: entry })
    expect(readScoutingBook(JSON.parse(JSON.stringify(book)))).toEqual(book)
    expect(scoutingBookSchema.safeParse(book).success).toBe(true)
    const late = { ...book, notes: { p1: { ...book.notes.p1, weeks: { 53: entry } } } }
    expect(scoutingBookSchema.safeParse(late).success).toBe(false)
  })

  it('is kept per viewer, team and opponent, and only in memory without a store', () => {
    expect(scoutingKey('prep:l1:u1', 'a', 'b')).toBe('prep:l1:u1:scouting:a:b')
    expect(scoutingKey(null, 'a', 'b')).toBeNull()
  })
})

describe('mergeFacts', () => {
  it('shows both when my note differs from the replays, replay first', () => {
    const facts = mergeFacts(observed, { ...EMPTY_NOTE, item: 'Focus Sash', ability: 'Rough Skin', moves: ['earthquake', 'Swords Dance', '', ''] })
    expect(facts.item).toEqual({
      differs: true,
      facts: [
        { value: 'Choice Scarf', source: 'replay', weeks: [3] },
        { value: 'Life Orb', source: 'replay', weeks: [1] },
        { value: 'Focus Sash', source: 'notes', weeks: [] },
      ],
    })
    expect(facts.ability).toEqual({ differs: false, facts: [{ value: 'Rough Skin', source: 'notes', weeks: [] }] })
    expect(facts.moves.facts.find(f => f.value === 'Earthquake')!.source).toBe('both')
    expect(facts.moves.facts.at(-1)).toMatchObject({ value: 'Swords Dance', source: 'notes' })
  })
})

describe('scoutedSet', () => {
  const facts = mergeFacts(observed, { ...EMPTY_NOTE, item: 'Focus Sash', ability: 'Rough Skin', moves: ['Swords Dance', '', '', ''] })

  it('takes the latest replay facts, fills gaps from notes, caps at four moves and invents nothing', () => {
    const set = scoutedSet(facts)
    expect(set).toMatchObject({ item: 'Choice Scarf', ability: 'Rough Skin', moves: ['Earthquake', 'Protect', 'Dragon Claw', 'Rock Slide'] })
    expect(set).not.toHaveProperty('tera')
    expect(set.seen.moves).toHaveLength(6)
    expect(seenUtility({ p1: set }).p1.moves).toContain('Swords Dance')
  })

  it('can put my notes first, and survives storage unchanged', () => {
    const mine = scoutedSet(facts, 'notes')
    expect(mine).toMatchObject({ item: 'Focus Sash', moves: ['Swords Dance', 'Earthquake', 'Protect', 'Dragon Claw'] })
    expect(sameApplied(readScoutingBook({ applied: { p1: mine } }).applied.p1, mine)).toBe(true)
    expect(sameApplied(mine, scoutedSet(facts))).toBe(false)
  })
})

describe('applySet and undoSet', () => {
  const set = (item: string) => ({ item, moves: ['Protect'], seen: { moves: ['Protect'], abilities: [] } })
  const [a, b, c] = ['Life Orb', 'Choice Scarf', 'Focus Sash'].map(set)
  /** As saved: every change is read back through the cleaner and accepted by the server. */
  const saved = (applied: Parameters<typeof applySet>[0]) => {
    const book = readScoutingBook({ applied: JSON.parse(JSON.stringify(applied)) })
    expect(scoutingBookSchema.safeParse(book).success).toBe(true)
    return book.applied
  }

  it('undo goes back one set at a time, and the first one is removed', () => {
    let applied = saved(applySet(saved(applySet(saved(applySet({ other: a }, 'p1', a)), 'p1', b)), 'p1', c))
    expect(applied.p1).toEqual({ ...c, previous: [b, a] })
    applied = saved(undoSet(applied, 'p1'))
    expect(applied.p1).toEqual({ ...b, previous: [a] })
    applied = saved(undoSet(applied, 'p1'))
    expect(applied.p1).toEqual(a)
    expect(saved(undoSet(applied, 'p1'))).toEqual({ other: a })
  })

  it('a book saved without history loads, and the same set twice adds no step', () => {
    const old = saved({ p1: a })
    expect(old).toEqual({ p1: a })
    expect(applySet(old, 'p1', a)).toBe(old)
    expect(undoSet(old, 'p1')).toEqual({})
  })

  it('keeps a bounded history', () => {
    let applied = {}
    for (let i = 0; i < 20; i++) applied = saved(applySet(applied, 'p1', set(`Item ${i}`)))
    expect(readScoutingBook({ applied }).applied.p1.previous).toHaveLength(NOTE_LIMITS.undo)
  })
})

describe('broughtWeeks', () => {
  const note = { ...EMPTY_NOTE, weeks: { 1: { brought: true, note: '' }, 2: { brought: true, note: '' }, 4: { brought: true, note: '' } } }
  it('adds my weeks only where no report has a bring list', () => {
    // Week 1 reported as brought, week 2 has a bring list without it, week 4 is only in my notes.
    expect(broughtWeeks([1], { withData: [1, 2, 3], withBringList: [1, 2, 3] }, note, [4])).toEqual({ brought: 2, of: 4, fromNotes: 1, percent: 50 })
    expect(broughtWeeks([], { withData: [], withBringList: [] }, undefined, [])).toEqual({ brought: 0, of: 0, fromNotes: 0, percent: 0 })
  })
})
