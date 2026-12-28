/** Playable export for /vgc-draft: presets are legal in the app's own data, any other species gets a stable legal set. */
import { readFileSync } from 'node:fs'
import { Generations } from '@smogon/calc'
import { describe, expect, it } from 'vitest'
import { createFormatRulesEngine } from '@/domain/rules'
import type { MockPokemon } from '@/lib/mock-draft/engine'
import { PB_FORMATS, showdownPaste, toPbPool } from '@/lib/picks-bans/catalog'
import { parsePokePaste } from '@/lib/pokepaste-parser'
import { getPrepRules } from '@/lib/prep/format-rules'
import { toId } from '@/lib/prep/ids'
import { itemNames } from '@/lib/prep/team-builder'
import { NATURE_NAMES, spreadError, TERA_TYPES } from '@/lib/prep/stats'
import type { PrepData } from '@/lib/prep/types'
import { CHAMPIONS_PRESETS, GEN9_PRESETS, playablePaste, playableSets, presetFor, type Preset } from '@/lib/vgc-preset-sets'
import type { Pokemon } from '@/types'

const read = (path: string) => JSON.parse(readFileSync(`public/data/${path}`, 'utf8'))
const manifest = read('format-manifest.json')
const champions: PrepData = read(`prep_${manifest.prepData.champions}.json`)
const gen9: PrepData = read(`prep_${manifest.prepData.gen9}.json`)
type Entry = { name: string; nationalDex: number; types: string[]; stats: Pokemon['stats']; abilities: string[] }
const index: Entry[] = Object.values(read(`pokemon_index_${manifest.pokemonIndexHash}.json`))
const forms: Entry[] = Object.values(read(`pokemon_forms_${manifest.pokemonFormsHash}.json`))
const everyMon = index.map(p => ({
  id: String(p.nationalDex), name: p.name, types: p.types.map(name => ({ name })), stats: p.stats, abilities: p.abilities, cost: 0,
}) as unknown as Pokemon)
const pool = (formatId: string): MockPokemon[] => {
  const engine = createFormatRulesEngine(formatId)
  return toPbPool(everyMon.filter(p => engine.isLegal(p)))
}
const dataFor = (formatId: string) => (getPrepRules(formatId).dataSource === 'champions' ? champions : gen9)
const md = new Map(pool('vgc-reg-md').map(p => [p.name, p]))
const team = (...names: string[]) => names.map(n => md.get(n)!)

describe.each([
  ['Champions', CHAMPIONS_PRESETS, 'vgc-reg-md', champions],
  ['Generation 9 VGC', GEN9_PRESETS, 'vgc-reg-i', gen9],
] as [string, Record<string, Preset>, string, PrepData][])('%s presets', (_label, presets, formatId, data) => {
  const rules = getPrepRules(formatId)
  const legal = new Set(pool(formatId).map(p => p.name))
  const items = new Set(itemNames(rules))
  it.each(Object.entries(presets))('%s can be drafted and its set is legal', (name, preset) => {
    expect(legal.has(name)).toBe(true)
    const learns = new Set(data.learnsets[name].moves)
    expect(preset.moves.filter(m => !learns.has(toId(m)) || data.moves[toId(m)].name !== m)).toEqual([])
    expect(new Set(preset.moves).size).toBe(4)
    const source = preset.species ? forms.find(f => f.name === preset.species!.toLowerCase())! : index.find(p => p.name === name)!
    expect(source.abilities.map(toId)).toContain(toId(preset.ability))
    expect(preset.items.filter(i => !items.has(i))).toEqual([])
    expect(preset.items.length).toBeGreaterThanOrEqual(3)
    // An Assault Vest blocks status moves, and a Choice item locks the holder into one.
    if (preset.moves.some(m => data.moves[toId(m)].category === 'Status')) expect(preset.items.filter(i => /^(Assault Vest|Choice )/.test(i))).toEqual([])
    expect(NATURE_NAMES).toContain(preset.nature)
    const [hp, atk, def, spa, spd, spe] = preset.spread
    expect(spreadError(rules, { hp, atk, def, spa, spd, spe })).toBeNull()
    expect(hp + atk + def + spa + spd + spe).toBe(rules.statSystem === 'sp' ? 66 : 508)
    if (rules.tera) expect([...TERA_TYPES, 'Stellar']).toContain(preset.tera)
    else expect(preset.tera).toBeUndefined()
  })
  it.each(Object.entries(presets))('%s holds Loaded Dice only with a multi-hit move', (_name, preset) => {
    if (preset.items.includes('Loaded Dice')) expect(preset.moves.some(m => data.moves[toId(m)].multihit)).toBe(true)
  })
})

it('gives Dragonite an item that suits its moves when Entei holds the Choice Band', () => {
  const mons = new Map(pool('vgc-reg-i').map(m => [m.name, m]))
  const sets = playableSets([mons.get('entei')!, mons.get('dragonite')!], gen9, 'vgc-reg-i')!
  expect(sets.map(s => s.item)).toEqual(['Choice Band', 'Clear Amulet'])
})

describe('sets for every other legal species', () => {
  it.each(PB_FORMATS.map(f => f.id))('%s: every draftable species gets a legal set', formatId => {
    const rules = getPrepRules(formatId)
    const data = dataFor(formatId)
    const items = new Set(itemNames(rules))
    const problems: string[] = []
    // Showdown's own spellings that the calc's species table does not list.
    const spelled = new Set(['Aegislash', 'Nidoran♀', 'Nidoran♂', 'Flabébé'])
    for (const mon of pool(formatId)) {
      const [set] = playableSets([mon], data, formatId)!
      const learnset = data.learnsets[mon.name.toLowerCase()].moves
      const learns = new Set(learnset)
      const inv = set.evs
      if (set.moves.length !== Math.min(4, learnset.length) || set.moves.some(m => !learns.has(toId(m)))) problems.push(`${mon.name}: ${set.moves}`)
      if (!set.item || !items.has(set.item)) problems.push(`${mon.name}: ${set.item}`)
      if (spreadError(rules, inv)) problems.push(`${mon.name}: spread`)
      if (!set.ability || (!presetFor(mon.name, rules) && !mon.abilities!.map(toId).includes(toId(set.ability)))) problems.push(`${mon.name}: ${set.ability}`)
      if (!spelled.has(set.name) && !Generations.get(9).species.get(toId(set.name) as never)) problems.push(`${mon.name}: species ${set.name}`)
    }
    expect(problems).toEqual([])
  })

  it('is the same every time and leads with STAB plus Protect', () => {
    const krookodile = team('krookodile')
    expect(presetFor('krookodile', getPrepRules('vgc-reg-md'))).toBeNull()
    const [set] = playableSets(krookodile, champions, 'vgc-reg-md')!
    expect(playableSets(krookodile, champions, 'vgc-reg-md')).toEqual([set])
    const types = set.moves.map(m => champions.moves[toId(m)].type.toLowerCase())
    expect(types.slice(0, 2).sort()).toEqual(['dark', 'ground'])
    expect(set.moves).toContain('Protect')
    expect(set).toMatchObject({ nature: 'Jolly', evs: { hp: 2, atk: 32, spe: 32 } })
  })

  it('waits for movepools only when a species has no preset', () => {
    expect(playableSets(team('incineroar'), null, 'vgc-reg-md')).toHaveLength(1)
    expect(playableSets(team('incineroar', 'krookodile'), null, 'vgc-reg-md')).toBeNull()
  })
})

describe('playable paste', () => {
  it('Champions: Stat Points on the EVs line, level 50, no Tera, Mega Stone on the base species', () => {
    expect(playablePaste(playableSets(team('charizard', 'incineroar'), null, 'vgc-reg-md')!)).toBe(`Charizard @ Charizardite Y
Ability: Blaze
Level: 50
EVs: 2 HP / 32 SpA / 32 Spe
Modest Nature
- Heat Wave
- Solar Beam
- Weather Ball
- Protect

Incineroar @ Sitrus Berry
Ability: Intimidate
Level: 50
EVs: 32 HP / 14 Def / 20 SpD
Careful Nature
- Fake Out
- Flare Blitz
- Parting Shot
- Throat Chop
`)
  })

  it('Generation 9 VGC: real EVs and a Tera Type', () => {
    const [set] = parsePokePaste(playablePaste(playableSets(team('incineroar'), null, 'vgc-reg-h')!))
    expect(set).toMatchObject({ teraType: 'Ghost', level: 50, evs: { hp: 252, atk: 4, def: 100, spd: 148, spe: 4 } })
  })

  it('holds each item once and at most two Mega Stones', () => {
    const sets = playableSets(team('charizard', 'salamence', 'metagross', 'incineroar', 'sinistcha', 'pelipper'), null, 'vgc-reg-md')!
    const items = sets.map(s => s.item)
    expect(new Set(items).size).toBe(6)
    expect(items.slice(0, 3)).toEqual(['Charizardite Y', 'Salamencite', 'Metal Coat'])
  })

  it('a taken first item never falls back to one that blocks a move', () => {
    const names = ['flutter-mane', 'raging-bolt']
    const legal = new Map(pool('vgc-reg-g').map(p => [p.name, p]))
    const [, bolt] = playableSets(names.map(n => legal.get(n)!), null, 'vgc-reg-g')!
    expect(bolt.moves).toContain('Protect')
    expect(bolt.item).toBe('Leftovers')
  })

  it('leaves out items an earlier Champions regulation has not shown', () => {
    expect(playableSets(team('rillaboom'), null, 'vgc-reg-md')![0].item).toBe('Assault Vest')
    expect(playableSets(team('rillaboom'), null, 'vgc-reg-mc')![0].item).toBe('Miracle Seed')
    expect(playableSets(team('kingambit'), null, 'vgc-reg-mb')![0].item).toBe('Black Glasses')
  })

  it('a hostile species name cannot add a line', () => {
    const mon = { ...md.get('krookodile')!, name: 'Evil\n- Explosion\nAbility: X' }
    const sets = playableSets([mon], { ...champions, learnsets: { [mon.name.toLowerCase()]: champions.learnsets.krookodile } }, 'vgc-reg-md')!
    const paste = playablePaste(sets)
    expect(paste.split('\n').filter(l => l.startsWith('- '))).toHaveLength(4)
    expect(paste.match(/^Ability:/gm)).toHaveLength(1)
  })

  it('the species-only export is unchanged', () => {
    expect(showdownPaste(['charizard', 'mr-mime', 'basculegion-male'])).toBe('Charizard\n\nMr. Mime\n\nBasculegion\n')
  })
})
