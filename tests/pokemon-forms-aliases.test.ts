import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  canonicalizePricingKeys,
  findUnrecognisedPokemon,
  normalizePokemonName,
  parseCustomPricingCSV,
} from '@/lib/csv-parser'
import {
  buildPokemonNameIndex,
  canonicalPokemonKey,
  pokemonEntryId,
  resolvePokemonName,
  type PokemonFormEntry,
} from '@/lib/pokemon-aliases'
import { pokemonFromIndex, type PokemonIndexEntry } from '@/lib/pokemon-api'
import { getPokemonImageChain } from '@/utils/pokemon'

const dataDir = join(process.cwd(), 'public', 'data')
const readJson = (file: string) => JSON.parse(readFileSync(join(dataDir, file), 'utf8'))
const manifest = readJson('format-manifest.json') as { pokemonIndexHash: string; pokemonFormsHash: string }
const species = Object.values(readJson(`pokemon_index_${manifest.pokemonIndexHash}.json`)) as PokemonIndexEntry[]
const forms = readJson(`pokemon_forms_${manifest.pokemonFormsHash}.json`) as PokemonFormEntry[]
const index = buildPokemonNameIndex(species, forms)
const resolve = (name: string) => resolvePokemonName(name, index)
const leagueCsv = readFileSync(join(process.cwd(), 'tests', 'fixtures', 'league-of-rage-s5-pool.csv'), 'utf8')

describe('forms catalogue', () => {
  it('holds Megas and forms with PokeAPI ids, but no G-Max/Totem/Pikachu caps', () => {
    const names = new Set(forms.map(f => f.name))
    for (const name of ['charizard-mega-y', 'garchomp-mega-z', 'floette-mega', 'heatran-mega', 'tauros-paldea-aqua-breed', 'rotom-wash']) {
      expect(names.has(name), name).toBe(true)
    }
    expect(forms.every(f => f.pokeapiId > 10000)).toBe(true)
    expect(forms.some(f => /-gmax$|-totem|^pikachu-/.test(f.name))).toBe(false)
    // Species index stays species-only.
    expect(species).toHaveLength(1025)
  })
  it('carries the Regulation M-D Mega stats and fills the abilities PokeAPI leaves empty', () => {
    const byName = new Map(forms.map(f => [f.name, f]))
    const stats = (name: string) => {
      const s = byName.get(name)!.stats
      return [s.hp, s.attack, s.defense, s.specialAttack, s.specialDefense, s.speed]
    }
    expect(stats('heatran-mega')).toEqual([91, 120, 106, 175, 141, 67])
    expect(stats('latias-mega')).toEqual([80, 100, 120, 140, 150, 110])
    expect(stats('latios-mega')).toEqual([80, 130, 100, 160, 120, 110])
    expect(byName.get('heatran-mega')!.abilities).toEqual(['water-compaction'])
    for (const form of ['curly', 'droopy', 'stretchy']) {
      const name = `tatsugiri-${form}-mega`
      expect(stats(name), name).toEqual([68, 65, 90, 135, 125, 92])
      expect(byName.get(name)!.abilities, name).toEqual(['special-order'])
    }
  })
})

describe('resolvePokemonName', () => {
  it.each([
    ['Mega Charizard Y', 'charizard-mega-y'],
    ['Charizard', 'charizard'],
    ['Joey', 'slowking'],
    ['Joey-Galar', 'slowking-galar'],
    ['Galarian Slowking', 'slowking-galar'],
    ['Hisuian Zoroark', 'zoroark-hisui'],
    ['Zoroark-Hisui', 'zoroark-hisui'],
    ['Tauros-Paldea', 'tauros-paldea-combat-breed'],
    ['Tauros-Paldea-Aqua', 'tauros-paldea-aqua-breed'],
    ['Basculegion-F', 'basculegion-female'],
    ['Basculegion-M', 'basculegion-male'],
    ['Meowstic-F', 'meowstic-female'],
    ['Indeedee Female', 'indeedee-female'],
    ['Squawkabilly-Blue', 'squawkabilly-blue-plumage'],
    ['Mega Floette-Eternal', 'floette-mega'],
    ['Floette-Eternal', 'floette-eternal'],
    ['Mega Meowstic', 'meowstic-male-mega'],
    ['Mega Tatsugiri', 'tatsugiri-curly-mega'],
    ['Mega Garchomp Z', 'garchomp-mega-z'],
    ['Primal Groudon', 'groudon-primal'],
    ['Aegislash', 'aegislash-shield'],
    ['Urshifu', 'urshifu-single-strike'],
    ['Lycanroc-Midnight', 'lycanroc-midnight'],
    ['Rotom-Wash', 'rotom-wash'],
    ["Farfetch'd", 'farfetchd'],
    ["Galarian Farfetch'd", 'farfetchd-galar'],
    ['Mr. Mime', 'mr-mime'],
    ['Nidoran♀', 'nidoran-f'],
  ])('%s -> %s', (typed, slug) => {
    expect(resolve(typed)?.name).toBe(slug)
  })

  it('also resolves saved normalised keys', () => {
    expect(resolve('megacharizardy')?.name).toBe('charizard-mega-y')
    expect(resolve('charizardmegay')?.name).toBe('charizard-mega-y')
  })
})

describe('League of Rage S5 pool', () => {
  const parsed = parseCustomPricingCSV(leagueCsv)
  const canonical = canonicalizePricingKeys(parsed, name => {
    const entry = resolve(name)
    return entry && canonicalPokemonKey(entry)
  })

  it('parses all 354 rows into 354 distinct, recognised entries', () => {
    expect(parsed.success).toBe(true)
    expect(Object.keys(parsed.data!)).toHaveLength(354)
    expect(canonical.warnings ?? []).toEqual([])
    expect(findUnrecognisedPokemon(canonical, index)).toEqual([])
    const ids = Object.keys(canonical.data!).map(key => pokemonEntryId(resolve(key)!))
    expect(new Set(ids).size).toBe(354)
  })

  it('drafts Mega Charizard Y and Charizard as different entries', () => {
    const megaY = pokemonFromIndex(resolve('Mega Charizard Y')!, 20)
    const charizard = pokemonFromIndex(resolve('Charizard')!, 5)
    expect(megaY.id).toBe('10035')
    expect(megaY.name).toBe('Charizard-Mega-Y')
    expect(megaY.generation).toBe(1)
    expect(charizard.id).toBe('6')
    expect(canonical.data!.charizardmegay).toBe(20)
    expect(canonical.data!.charizard).toBe(5)
    expect(canonical.sources!.charizardmegay.name).toBe('Mega Charizard Y')
  })

  it('stores keys the server name match accepts', () => {
    for (const key of Object.keys(canonical.data!)) {
      const pokemon = pokemonFromIndex(resolve(key)!, 1)
      expect(normalizePokemonName(pokemon.name), key).toBe(key)
    }
  })

  it('falls back to artwork for Megas without a showdown gif', () => {
    const floette = pokemonFromIndex(resolve('Mega Floette-Eternal')!, 1)
    expect(floette.sprite).toContain('official-artwork/10296.png')
    const chain = getPokemonImageChain(floette.id, floette.name)
    expect(chain).toContain(floette.sprite)
    expect(chain).toContain('https://play.pokemonshowdown.com/sprites/ani/floette.gif')
  })

  it('warns when two spellings resolve to the same Pokémon', () => {
    const dupes = canonicalizePricingKeys(parseCustomPricingCSV('pokemon,cost\nJoey,5\nSlowking,6'), name => {
      const entry = resolve(name)
      return entry && canonicalPokemonKey(entry)
    })
    expect(dupes.data).toEqual({ slowking: 5 })
    expect(dupes.warnings?.[0]).toMatch(/"Slowking" \(row 3\) is the same Pokémon as "Joey" \(row 2\)/)
  })
})

describe('price-header tiered sheets', () => {
  it('reads "£2,000" columns and divides hundreds by 100', () => {
    const csv = [
      '"£2,000","£1,900","£100",Banned',
      'Mega Charizard Y,Garchomp,Pikachu,Mewtwo',
      'Archaludon,,Sunkern,',
    ].join('\n')
    const result = parseCustomPricingCSV(csv)
    expect(result.success).toBe(true)
    expect(result.data).toEqual({ megacharizardy: 20, archaludon: 20, garchomp: 19, pikachu: 1, sunkern: 1 })
    expect(result.banned).toEqual(['Mewtwo'])
    expect(result.warnings?.[0]).toMatch(/divided by 100/)
    expect(result.tiers?.map(t => t.cost)).toEqual([20, 19, 1])
  })

  it('keeps unscaled point headers like "2,000 pts" / "1500 points" when not all hundreds', () => {
    const result = parseCustomPricingCSV('"2,050 pts",1500 points\nGarchomp,Pikachu')
    expect(result.data).toEqual({ garchomp: 2050, pikachu: 1500 })
    expect(result.warnings).toBeUndefined()
  })

  it('accepts $, € and bare numbers', () => {
    const result = parseCustomPricingCSV('$15,€10,5\nGarchomp,Pikachu,Sunkern')
    expect(result.data).toEqual({ garchomp: 15, pikachu: 10, sunkern: 5 })
  })
})
