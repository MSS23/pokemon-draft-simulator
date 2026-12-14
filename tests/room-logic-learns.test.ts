import { describe, expect, it } from 'vitest'
import { DEFAULT_POOL_FILTERS, filterPool } from '@/components/draft/room/room-logic'
import type { Pokemon } from '@/types'

const mon = (id: string, name: string): Pokemon => ({
  id, name, types: [{ name: 'normal', color: '#aaa' }], abilities: [], sprite: '', cost: 10, isLegal: true,
  stats: { hp: 50, attack: 50, defense: 50, specialAttack: 50, specialDefense: 50, speed: 50, total: 300 },
})

const incineroar = mon('727', 'Incineroar')
const garchomp = mon('445', 'Garchomp')
const missingno = mon('0', 'Missingno')
const pool = [incineroar, garchomp, missingno]
const learnsets: Record<string, string[]> = { Incineroar: ['fakeout', 'uturn'], Garchomp: ['earthquake'] }
const learnsetFor = (p: Pokemon) => learnsets[p.name]

describe('filterPool: learns move', () => {
  it('is off by default and keeps every Pokemon', () => {
    expect(DEFAULT_POOL_FILTERS.learns).toBeNull()
    expect(filterPool(pool, DEFAULT_POOL_FILTERS, { learnsetFor })).toEqual(pool)
  })

  it('keeps only Pokemon whose learnset has the move', () => {
    expect(filterPool(pool, { ...DEFAULT_POOL_FILTERS, learns: 'fakeout' }, { learnsetFor })).toEqual([incineroar])
    expect(filterPool(pool, { ...DEFAULT_POOL_FILTERS, learns: 'earthquake' }, { learnsetFor })).toEqual([garchomp])
  })

  it('excludes Pokemon with an unknown learnset, and everything before the movepools load', () => {
    expect(filterPool(pool, { ...DEFAULT_POOL_FILTERS, learns: 'uturn' }, { learnsetFor })).toEqual([incineroar])
    expect(filterPool(pool, { ...DEFAULT_POOL_FILTERS, learns: 'uturn' }, {})).toEqual([])
  })

  it('combines with the other filters and the spotlight', () => {
    expect(filterPool(pool, { ...DEFAULT_POOL_FILTERS, learns: 'fakeout', query: 'garch' }, { learnsetFor })).toEqual([])
    expect(filterPool(pool, { ...DEFAULT_POOL_FILTERS, learns: 'fakeout', hideDrafted: true }, { learnsetFor, draftedIds: new Set(['727']) })).toEqual([])
  })
})
