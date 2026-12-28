/** Threat matrix: the starting hint, the private override cycle, and the bounds on notes and pins. */
import { describe, expect, it } from 'vitest'
import { getPrepRules } from '@/lib/prep/format-rules'
import {
  addPin, autoThreat, EMPTY_THREATS, nextRating, pairKey, patchPair, pinLine, pinsFor, pinState, readThreatBook, removePin, THREAT_LIMITS, threatsKey,
  type Rating,
} from '@/lib/prep/threat-matrix'
import { threatBookSchema } from '@/lib/prep/threat-schema'
import type { PrepData, PrepMon, PrepMove } from '@/lib/prep/types'
import type { PokemonSet } from '@/lib/pokepaste-parser'

const rules = getPrepRules('vgc-reg-md')
const mv = (name: string, type: string, basePower = 90): PrepMove =>
  ({ name, type, category: 'Special', basePower, accuracy: 100, priority: 0, spread: false, contact: false, shortDesc: '' })
const data: PrepData = {
  version: 1, unresolved: [], unknownMoves: [],
  moves: { icebeam: mv('Ice Beam', 'Ice'), surf: mv('Surf', 'Water'), tackle: mv('Tackle', 'Normal', 50), rest: { ...mv('Rest', 'Normal', 0), category: 'Status' } },
  learnsets: { milotic: { from: 'champions', sdId: 'milotic', moves: ['icebeam', 'surf'] } },
}
const mon = (name: string, types: string[], spe: number, set?: Partial<PokemonSet>): PrepMon => ({
  pickId: name, pokemonId: '1', name, types, abilities: [], stats: { hp: 80, atk: 80, def: 80, spa: 80, spd: 80, spe },
  ...(set && { set: { name, moves: [], evs: {}, ivs: {}, ...set } }),
})
const rate = (a: PrepMon, b: PrepMon, scouted = {}) => autoThreat(a, b, data, rules, scouted).rating

describe('starting hint', () => {
  const fire = mon('fire', ['fire'], 90)
  const grass = mon('grass', ['grass'], 60)
  const plain = mon('plain', ['normal'], 200)

  it('STAB advantage plus Speed reads Favoured one way and Threat the other', () => {
    expect(rate(fire, grass)).toBe('favoured')
    expect(rate(grass, fire)).toBe('threat')
  })
  it('a faster foe turns a mutual STAB matchup Risky; a Speed tie leaves it Even', () => {
    const dragon = (spe: number) => mon(`d${spe}`, ['dragon'], spe)
    expect(rate(dragon(80), dragon(100))).toBe('risky')
    expect(rate(dragon(100), dragon(80))).toBe('favoured')
    expect(rate(dragon(80), { ...dragon(80), pickId: 'other' })).toBe('even')
  })
  it('is Even when neither side hits hard, however fast', () => {
    expect(rate(plain, mon('slow', ['normal'], 10))).toBe('even')
  })
  it('a coverage move counts less than STAB', () => {
    const milotic = mon('milotic', ['water'], 81)
    // Coverage Ice Beam (1) against STAB Grass (2), and slower.
    expect(rate(milotic, mon('bird', ['grass', 'flying'], 100))).toBe('risky')
  })
  it('a built set replaces assumptions: its moves and its Speed', () => {
    expect(rate(mon('fire', ['fire'], 90, { moves: ['Tackle'] }), grass)).toBe('even') // 0 hits each way
    const dragon = mon('d', ['dragon'], 80)
    expect(rate({ ...dragon, set: { name: 'd', moves: [], evs: { spe: 32 }, ivs: {}, item: 'Choice Scarf' } }, mon('e', ['dragon'], 100))).toBe('favoured')
  })
  it('uses a scouted Scarf at once, and scouted moves only when all four are known', () => {
    const [a, b] = [mon('a', ['dragon'], 100), mon('b', ['dragon'], 80)]
    const seen = { moves: [], abilities: [] }
    expect(rate(a, b, { b: { item: 'Choice Scarf', moves: [], seen } })).toBe('risky')
    expect(rate(a, b, { b: { moves: ['Surf', 'Tackle'], seen } })).toBe('favoured')
    expect(autoThreat(a, b, data, rules, { b: { moves: ['Surf', 'Tackle', 'Ice Beam', 'Rest'], seen } }).reason).toContain('Ice Beam')
  })
  it('still answers without movepools or stats', () => {
    expect(autoThreat({ ...fire, stats: null }, grass, null, rules)).toEqual({ rating: 'favoured', reason: 'You hit it with STAB Fire; it has none on you; Speed unknown.' })
  })
})

describe('private book', () => {
  const key = pairKey('m1', 't1')

  it('cycles Auto, Favoured, Even, Risky, No answer, then Auto again', () => {
    const seen: (Rating | undefined)[] = []
    let r: Rating | undefined
    for (let i = 0; i < 5; i++) { r = nextRating(r); seen.push(r) }
    expect(seen).toEqual(['favoured', 'even', 'risky', 'noanswer', undefined])
  })

  it('a rating back to Auto with nothing else leaves no trace', () => {
    const on = patchPair(EMPTY_THREATS, key, { rating: 'risky' })
    expect(on.pairs[key]).toEqual({ rating: 'risky', note: '', pins: [] })
    expect(patchPair(on, key, { rating: undefined }).pairs).toEqual({})
  })

  it('keeps a note to one bounded line', () => {
    const note = patchPair(EMPTY_THREATS, key, { note: `Fake Out\nthen\u202E switch${'x'.repeat(500)}` }).pairs[key].note
    expect(note).toHaveLength(THREAT_LIMITS.note)
    expect(note.startsWith('Fake Out then switchx')).toBe(true)
  })

  it('writes the pinned line in the agreed format', () => {
    expect(pinLine('incineroar', 'Flare Blitz', 'charizard-mega-y', { minPercent: 41.2, maxPercent: 48.9, min: 70, max: 83, defenderHp: 170 }))
      .toBe('Incineroar Flare Blitz vs Mega Charizard Y: 41.2%–48.9% (Guaranteed 3HKO)')
  })

  it('keeps the per-hit breakdown of a multi-hit move', () => {
    const r = { minPercent: 24, maxPercent: 28.1, min: 41, max: 48, defenderHp: 171 }
    expect(pinLine('garchomp', 'Scale Shot', 'dragonite', r, [3, 5])).toBe('Garchomp Scale Shot vs Dragonite: 24.0%–28.1% per hit, 3–5 hits')
    expect(pinLine('garchomp', 'Dual Wingbeat', 'dragonite', r, [2, 2])).toContain('per hit, 2 hits')
  })

  it('pins once, refuses a seventh on one pair, and unpins', () => {
    let book = addPin(addPin(EMPTY_THREATS, key, 'a'), key, 'a')
    expect(book.pairs[key].pins).toEqual(['a'])
    expect(pinState(book, key, 'a')).toBe('pinned')
    for (const l of ['b', 'c', 'd', 'e', 'f']) book = addPin(book, key, l)
    expect(pinState(book, key, 'g')).toBe('full')
    expect(addPin(book, key, 'g')).toBe(book)
    book = addPin(book, pairKey('m1', 't2'), 'other foe')
    book = addPin(book, pairKey('m10', 't1'), 'other mon')
    expect(pinsFor(book, 'm1')).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'other foe'])
    expect(removePin(book, key, 'a').pairs[key].pins).not.toContain('a')
  })

  it('turns corrupt storage into an empty book', () => {
    for (const raw of [null, 'x', [], { pairs: [] }, { pairs: { 'no-separator': { note: 'x' }, [key]: { rating: 'threat', note: 5, pins: 'x' } } }]) {
      expect(readThreatBook(raw).pairs).toEqual({})
    }
  })

  it('everything the browser saves, the server accepts, even at the limits', () => {
    const pairs = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [pairKey(`m${i}`, 't'), {
      rating: 'even', note: `😀\u0007${'n'.repeat(200)}`, pins: Array.from({ length: 9 }, (_, j) => `${j}${'p'.repeat(300)}`),
    }]))
    const book = readThreatBook({ v: 1, pairs })
    expect(Object.keys(book.pairs)).toHaveLength(THREAT_LIMITS.pairs)
    expect(Object.values(book.pairs).flatMap(p => p.pins)).toHaveLength(THREAT_LIMITS.pins)
    expect(threatBookSchema.safeParse(book).success).toBe(true)
    expect(JSON.stringify(book).length).toBeLessThan(120 * 1024)
  })

  it('is keyed by account and matchup', () => {
    expect(threatsKey('prep:l:user_a', 'x', 'y')).toBe('prep:l:user_a:threats:x:y')
    expect(new Set([threatsKey('prep:l:user_a', 'x', 'y'), threatsKey('prep:l:user_b', 'x', 'y'), threatsKey('prep:l:user_a', 'x', 'z')]).size).toBe(3)
    expect(threatsKey(null, 'x', 'y')).toBeNull()
  })
})
