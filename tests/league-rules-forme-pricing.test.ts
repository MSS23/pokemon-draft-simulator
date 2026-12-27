import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { formeLocks, planFormePool, planFormesForFormat, toFormeEntry, type FormeRow } from '@/lib/league-rules/forme-pricing'

const pool = [
  { id: '6', name: 'charizard' },
  { id: '9', name: 'blastoise' },
  { id: '681', name: 'aegislash' },
  { id: '25', name: 'pikachu' },
]
const forms = [
  { id: '10034', name: 'charizard-mega-x', baseName: 'charizard', isMega: true },
  { id: '10035', name: 'charizard-mega-y', baseName: 'charizard', isMega: true },
  { id: '10036', name: 'blastoise-mega', baseName: 'blastoise', isMega: true },
  { id: '10026', name: 'aegislash-blade', baseName: 'aegislash', isMega: false },
  { id: '10100', name: 'raichu-alola', baseName: 'raichu', isMega: false },
]
const flat = () => 10

describe('planFormePool', () => {
  it('shared (the default) leaves the pool unchanged', () => {
    expect(planFormePool(pool, forms, { mode: 'shared', prices: {} }, { megas: true, defaultCost: flat })).toEqual({ added: [], groups: {} })
  })

  it('separate adds the formes of pool species at their own price, else the format price', () => {
    const plan = planFormePool(pool, forms, { mode: 'separate', prices: { 'charizard-mega-x': 22 } }, { megas: true, defaultCost: flat })
    expect(plan.added.map(a => [a.form.name, a.cost])).toEqual([
      ['charizard-mega-x', 22],
      ['charizard-mega-y', 10],
      ['blastoise-mega', 10],
    ])
  })

  it('never adds battle-only formes or formes of species outside the pool', () => {
    const names = planFormePool(pool, forms, { mode: 'separate', prices: {} }, { megas: true, defaultCost: flat }).added.map(a => a.form.name)
    expect(names).not.toContain('aegislash-blade')
    expect(names).not.toContain('raichu-alola')
  })

  it('leaves Megas out of a format without Mega Evolution', () => {
    expect(planFormePool(pool, forms, { mode: 'separate', prices: {} }, { megas: false, defaultCost: flat }).added).toEqual([])
  })

  it('groups each species with its formes (draft id -> species)', () => {
    const { groups } = planFormePool(pool, forms, { mode: 'separate', prices: {} }, { megas: true, defaultCost: flat })
    expect(groups).toEqual({ 6: 'charizard', 10034: 'charizard', 10035: 'charizard', 9: 'blastoise', 10036: 'blastoise' })
  })

  it('accepts title-cased client pool names', () => {
    const plan = planFormePool([{ id: '6', name: 'Charizard' }], forms, { mode: 'separate', prices: {} }, { megas: true, defaultCost: flat })
    expect(plan.added).toHaveLength(2)
  })
})

describe('formeLocks (exclusivity)', () => {
  const groups = { 6: 'charizard', 10034: 'charizard', 10035: 'charizard', 9: 'blastoise', 10036: 'blastoise' }

  it('drafting Mega Charizard X takes Charizard and Mega Charizard Y out', () => {
    expect(formeLocks(['10034'], groups)).toEqual({ 6: '10034', 10035: '10034' })
  })

  it('drafting the base species takes its Megas out; other species stay', () => {
    expect(formeLocks(['9', '445'], groups)).toEqual({ 10036: '9' })
  })

  it('locks nothing without drafted group members', () => {
    expect(formeLocks(['445'], groups)).toEqual({})
    expect(formeLocks(['10034'], {})).toEqual({})
  })
})

describe('planFormesForFormat with the shipped catalogue', () => {
  const dir = join(process.cwd(), 'public', 'data')
  const manifest = JSON.parse(readFileSync(join(dir, 'format-manifest.json'), 'utf8')) as { pokemonFormsHash: string }
  const rows = JSON.parse(readFileSync(join(dir, `pokemon_forms_${manifest.pokemonFormsHash}.json`), 'utf8')) as FormeRow[]

  it('Champions (Megas allowed) adds Mega Charizard X and Y for Charizard, priced by override when set', () => {
    const plan = planFormesForFormat('vgc-reg-md', [{ id: '6', name: 'charizard' }], rows, { mode: 'separate', prices: { 'charizard-mega-y': 30 } })
    const byName = new Map(plan.added.map(a => [a.form.name, a.cost]))
    expect(byName.get('charizard-mega-y')).toBe(30)
    expect(byName.get('charizard-mega-x')).toBeGreaterThan(0)
    expect(plan.groups['6']).toBe('charizard')
  })

  it('maps a catalogue row to a forme entry with its draft id', () => {
    const row = rows.find(r => r.name === 'charizard-mega-x')!
    expect(toFormeEntry(row)).toMatchObject({ id: String(row.pokeapiId), baseName: 'charizard', isMega: true })
  })
})
