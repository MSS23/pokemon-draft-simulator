import { describe, it, expect } from 'vitest'
import { complexBansSchema, readLeagueRules } from '@/lib/league-rules/schema'
import { banViolations, describeBan, pasteViolations, setViolations } from '@/lib/league-rules/legality'
import { ruleNameKey } from '@/lib/league-rules/names'
import { parsePokePaste } from '@/lib/pokepaste-parser'
import { ownTeamText } from '@/components/prep/OwnTeamPaste'
import { getPrepRules } from '@/lib/prep/format-rules'
import type { PrepMon } from '@/lib/prep/types'

// The spec's examples from Smogon / Sheets rules documents.
const bans = complexBansSchema.parse([
  { id: 'b1', scope: { kind: 'all' }, target: 'move', values: ['Last Respects'] },
  { id: 'b2', scope: { kind: 'pokemon', names: ['Cinderace'] }, target: 'ability', values: ['Libero'] },
  { id: 'b3', scope: { kind: 'all' }, target: 'item', values: ['Quick Claw'] },
  { id: 'b4', scope: { kind: 'pokemon', names: ['Mega Blastoise'] }, target: 'move', values: ['Shell Smash'] },
  { id: 'b5', scope: { kind: 'pokemon', names: ['Latios'] }, target: 'item', values: ['Soul Dew'] },
  { id: 'b6', scope: { kind: 'all' }, target: 'tera', values: ['Stellar'] },
])

describe('complex bans: each target', () => {
  it('all-Pokemon move ban', () => {
    expect(banViolations(bans, { species: 'Houndstone', moves: ['Last Respects', 'Protect'] }))
      .toEqual(['No Pokémon may use the move Last Respects (Houndstone).'])
  })

  it('species ability ban hits that species only', () => {
    expect(banViolations(bans, { species: 'Cinderace', ability: 'Libero', moves: [] })).toEqual(['Cinderace may not have the ability Libero.'])
    expect(banViolations(bans, { species: 'Greninja', ability: 'Libero', moves: [] })).toEqual([])
  })

  it('item bans, all and species scoped', () => {
    expect(banViolations(bans, { species: 'Ursaluna', item: 'Quick Claw', moves: [] })).toEqual(['No Pokémon may hold the item Quick Claw (Ursaluna).'])
    expect(banViolations(bans, { species: 'Latios', item: 'Soul Dew', moves: [] })).toEqual(['Latios may not hold the item Soul Dew.'])
  })

  it('Tera type ban', () => {
    expect(banViolations(bans, { species: 'Terapagos', moves: [], teraType: 'Stellar' })).toEqual(['No Pokémon may Terastallize into Stellar (Terapagos).'])
    expect(banViolations(bans, { species: 'Terapagos', moves: [] })).toEqual([])
  })

  it('a clean set has no violations', () => {
    expect(banViolations(bans, { species: 'Incineroar', ability: 'Intimidate', item: 'Sitrus Berry', moves: ['Fake Out', 'Knock Off'] })).toEqual([])
  })
})

describe('complex bans: name normalization', () => {
  it('matches Showdown ids, slugs and display names for moves and species', () => {
    expect(banViolations(bans, { species: 'Blastoise-Mega', moves: ['shellsmash'] })).toEqual(['Mega Blastoise may not use the move Shell Smash.'])
    expect(banViolations(bans, { species: 'blastoise-mega', moves: ['Shell Smash'] })).toHaveLength(1)
    expect(banViolations(bans, { species: 'Blastoise', moves: ['Shell Smash'] })).toEqual([])
    expect(banViolations(bans, { species: 'Houndstone', moves: ['lastrespects'] })).toHaveLength(1)
    expect(banViolations(bans, { species: 'Ursaluna', item: 'quickclaw', moves: [] })).toHaveLength(1)
  })

  it('one key per Pokemon however it is written', () => {
    expect(ruleNameKey('Mega Charizard X')).toBe(ruleNameKey('Charizard-Mega-X'))
    expect(ruleNameKey('Hisuian Zoroark')).toBe(ruleNameKey('zoroark-hisui'))
    expect(ruleNameKey('Mimikyu')).toBe(ruleNameKey('mimikyu-disguised'))
    expect(ruleNameKey('Indeedee-F')).toBe(ruleNameKey('Indeedee-Female'))
    expect(ruleNameKey('Farfetch’d')).toBe(ruleNameKey('farfetchd'))
    expect(ruleNameKey('Landorus-Therian')).not.toBe(ruleNameKey('Landorus'))
  })
})

describe('complex bans: wording', () => {
  it('describes each ban as a rule sentence', () => {
    expect(describeBan(bans[0])).toBe('No Pokémon may use the move Last Respects')
    expect(describeBan(bans[1])).toBe('Cinderace may not have the ability Libero')
    expect(describeBan({ id: 'x', scope: { kind: 'pokemon', names: ['Blaziken', 'Cinderace'] }, target: 'ability', values: ['Speed Boost', 'Libero'] }))
      .toBe('Blaziken and Cinderace may not have the ability Speed Boost or Libero')
  })
})

describe('closed team sheet autofill with complex bans', () => {
  const rules = readLeagueRules({ complexBans: bans })
  const mine = [{
    pickId: 'p1', name: 'cinderace', abilities: ['Blaze', 'Libero'],
    set: { name: 'Cinderace', ability: 'Libero', item: 'Quick Claw', moves: ['Pyro Ball', 'Protect'], evs: {}, ivs: {} },
  }] as unknown as PrepMon[]

  it('still fills the own-team paste, and flags it', () => {
    const text = ownTeamText(mine, getPrepRules('vgc-reg-md'), undefined)
    expect(text).toContain('Cinderace @ Quick Claw')
    expect(text).toContain('Ability: Libero')
    expect(pasteViolations(parsePokePaste(text), rules, [])).toEqual([
      'Cinderace may not have the ability Libero.',
      'No Pokémon may hold the item Quick Claw (Cinderace).',
    ])
  })

  it('flags nothing in a league without power-rules', () => {
    expect(pasteViolations(parsePokePaste(ownTeamText(mine, getPrepRules('vgc-reg-md'), undefined)), readLeagueRules({}), [])).toEqual([])
  })

  it('combines bans and Tera Captains for one set', () => {
    const both = readLeagueRules({ complexBans: bans, teraCaptains: { enabled: true } })
    expect(setViolations(both, { species: 'Cinderace', ability: 'Libero', moves: [], teraType: 'Fire' }, false)).toEqual([
      'Cinderace may not have the ability Libero.',
      'Cinderace is not a declared Tera Captain, so it may not Terastallize.',
    ])
  })
})
