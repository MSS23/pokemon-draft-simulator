import { describe, it, expect, vi, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  buildMainlinePrepData,
  buildPrepData,
  candidateIds,
  parseChampionsLearnsets,
  parseMoveOverrides,
  parseMoveShortDescs,
  parseSpeciesOverrides,
  type SdMove,
} from '../scripts/lib/prep-data'
import { loadPrepData } from '@/lib/pokemon-api'
import type { PrepData } from '@/lib/prep/types'
import { CHAMPIONS_MD_DEX_NUMBERS } from '@/data/champions-regulations'

const move = (name: string, category: SdMove['category'], extra: Partial<SdMove> = {}): SdMove => ({
  name, type: 'Normal', category, basePower: category === 'Status' ? 0 : 80, accuracy: 100, priority: 0, target: 'normal', ...extra,
})

describe('candidateIds', () => {
  it('drops trailing parts and maps PokeAPI spellings to Showdown ids', () => {
    expect(candidateIds('charizard-mega-y')).toEqual(['charizardmegay', 'charizardmega', 'charizard'])
    expect(candidateIds('aegislash-shield')).toEqual(['aegislashshield', 'aegislash'])
    expect(candidateIds('meowstic-female')[0]).toBe('meowsticf')
    expect(candidateIds('meowstic-male')[0]).toBe('meowstic')
    expect(candidateIds('tauros-paldea-combat-breed')[0]).toBe('taurospaldeacombat')
    expect(candidateIds('greninja-battle-bond')[0]).toBe('greninjabond')
    expect(candidateIds('floette-mega')[0]).toBe('floetteeternalmega')
  })
})

describe('Showdown text parsers', () => {
  it('reads Champions learnsets, keeping empty "same as base" entries', () => {
    const src = [
      'export const Learnsets = {',
      '\ttoxapex: {',
      '\t\tlearnset: {',
      '\t\t\thaze: ["9M"],',
      '\t\t\tbanefulbunker: ["9M", "9L1"],',
      '\t\t},',
      '\t},',
      '\tgreninjabond: {},',
      '};',
    ].join('\r\n')
    expect(parseChampionsLearnsets(src)).toEqual({
      toxapex: { haze: ['9M'], banefulbunker: ['9M', '9L1'] },
      greninjabond: {},
    })
  })

  it('reads Champions move power changes and move descriptions', () => {
    expect(parseMoveOverrides('\tappleacid: {\n\t\tinherit: true,\n\t\tbasePower: 90,\n\t},\n\tswift: {\n\t\taccuracy: true,\n\t},'))
      .toEqual({ appleacid: { basePower: 90 }, swift: { accuracy: true } })
    expect(parseMoveShortDescs('\thaze: {\n\t\tname: "Haze",\n\t\tshortDesc: "Eliminates all stat changes.",\n\t},'))
      .toEqual({ haze: 'Eliminates all stat changes.' })
  })
})

describe('buildPrepData', () => {
  const data = buildPrepData({
    appNames: ['charizard', 'charizard-mega-y', 'greninja-battle-bond', 'greninja', 'farfetchd-galar', 'missingno'],
    dex: {
      charizard: { name: 'Charizard' },
      charizardmegay: { name: 'Charizard-Mega-Y', baseSpecies: 'Charizard' },
      greninja: { name: 'Greninja' },
      greninjabond: { name: 'Greninja-Bond', baseSpecies: 'Greninja' },
      farfetchd: { name: "Farfetch'd" },
      farfetchdgalar: { name: "Farfetch'd-Galar", baseSpecies: "Farfetch'd" },
    },
    learnsets: {
      greninjabond: { learnset: { watershuriken: ['8M'] } },
      farfetchdgalar: { learnset: { brutalswing: ['8M'], oldmove: ['7M'] } },
    },
    championsLearnsets: {
      charizard: { heatwave: ['9M'], protect: ['9M'], notamove: ['9M'] },
      greninja: { watershuriken: ['9M'], protect: ['9M'] },
      greninjabond: {},
      farfetchd: { protect: ['9M'] },
    },
    moves: {
      heatwave: move('Heat Wave', 'Special', { type: 'Fire', target: 'allAdjacentFoes', accuracy: 90 }),
      protect: move('Protect', 'Status', { priority: 4 }),
      watershuriken: move('Water Shuriken', 'Special', { multihit: [2, 5], basePower: 15 }),
      brutalswing: move('Brutal Swing', 'Physical', { target: 'allAdjacent', flags: { contact: 1 } }),
      oldmove: move('Old Move', 'Physical'),
    },
    moveOverrides: { heatwave: { basePower: 100 } },
    shortDescs: { heatwave: 'Hits adjacent foes. 10% burn.' },
  })

  it('gives a Mega its base species Champions movepool, without flagging it', () => {
    expect(data.learnsets['charizard-mega-y']).toEqual({ from: 'champions', sdId: 'charizard', moves: ['heatwave', 'protect'] })
  })

  it('treats an empty Champions entry as the base movepool, not an approximation', () => {
    expect(data.learnsets['greninja-battle-bond']).toEqual({ from: 'champions', sdId: 'greninja', moves: ['protect', 'watershuriken'] })
  })

  it('uses a form\'s own main learnset (newest gen only) when Champions lacks it', () => {
    expect(data.learnsets['farfetchd-galar']).toEqual({ from: 'gen8', sdId: 'farfetchdgalar', moves: ['brutalswing'] })
  })

  it('keeps Special and Status apart and applies Champions changes', () => {
    expect(data.moves.heatwave).toMatchObject({ category: 'Special', basePower: 100, accuracy: 90, spread: true, shortDesc: 'Hits adjacent foes. 10% burn.' })
    expect(data.moves.protect).toMatchObject({ category: 'Status', priority: 4, accuracy: 100, spread: false })
    expect(data.moves.watershuriken.multihit).toEqual([2, 5])
    expect(data.moves.brutalswing).toMatchObject({ spread: true, contact: true })
  })

  it('reports names with no movepool and moves missing from the move table', () => {
    expect(data.unresolved).toEqual(['missingno'])
    expect(data.unknownMoves).toEqual(['notamove'])
  })
})

describe('buildMainlinePrepData', () => {
  const input = {
    appNames: ['pikachu', 'gengar', 'charizard-mega-y', 'ninetales-alola'],
    dex: {
      pikachu: { name: 'Pikachu' },
      gengar: { name: 'Gengar' },
      charizard: { name: 'Charizard' },
      charizardmegay: { name: 'Charizard-Mega-Y', baseSpecies: 'Charizard', forme: 'Mega-Y' },
      ninetales: { name: 'Ninetales' },
      ninetalesalola: { name: 'Ninetales-Alola', baseSpecies: 'Ninetales', forme: 'Alola' },
    },
    learnsets: {
      pikachu: { learnset: { protect: ['9M', '6M'], surf: ['8M', '6S1'], oldmove: ['5T'] } },
      gengar: { learnset: { shadowball: ['7M', '4M'], oldmove: ['2M'] } },
      charizard: { learnset: { protect: ['6M'] } },
      ninetalesalola: { learnset: { protect: ['9M'] } },
    },
    moves: {
      protect: move('Protect', 'Status'), surf: move('Surf', 'Special'), shadowball: move('Shadow Ball', 'Special'), oldmove: move('Old Move', 'Physical'),
    },
    moveOverrides: {},
    shortDescs: {},
  }

  it('gen 9 takes the newest generation each species has', () => {
    const { learnsets, species } = buildMainlinePrepData({ ...input, gen: 9 })
    expect(learnsets.pikachu).toEqual({ from: 'gen9', sdId: 'pikachu', moves: ['protect'] })
    expect(learnsets.gengar).toMatchObject({ from: 'gen7', moves: ['shadowball'] })
    expect(learnsets['charizard-mega-y']).toMatchObject({ from: 'gen6', moves: ['protect'] })
    expect(species).toBeUndefined()
  })

  it('gen 6 takes moves from gens 3 to 6, skips later forms and records what differed', () => {
    const { learnsets, species } = buildMainlinePrepData({
      ...input, gen: 6, existsIn: (id) => id !== 'ninetalesalola',
      speciesOverrides: parseSpeciesOverrides('\tgengar: {\n\t\tinherit: true,\n\t\tabilities: { 0: "Levitate" },\n\t},'),
    })
    expect(learnsets.pikachu).toEqual({ from: 'gen6', sdId: 'pikachu', moves: ['oldmove', 'protect', 'surf'] })
    expect(learnsets.gengar.moves).toEqual(['shadowball'])
    expect(learnsets['ninetales-alola']).toBeUndefined()
    expect(species).toEqual({ gengar: { abilities: ['Levitate'] } })
  })
})

describe('generated prep data file', () => {
  const dir = join(process.cwd(), 'public', 'data')
  const manifest = JSON.parse(readFileSync(join(dir, 'format-manifest.json'), 'utf8'))
  const prep = JSON.parse(readFileSync(join(dir, `prep_${manifest.prepDataHash}.json`), 'utf8')) as PrepData
  const index = JSON.parse(readFileSync(join(dir, `pokemon_index_${manifest.pokemonIndexHash}.json`), 'utf8')) as
    Record<string, { name: string; nationalDex: number }>

  it('has a movepool for every Champions M-D species and nothing unresolved', () => {
    const md = new Set<number>(CHAMPIONS_MD_DEX_NUMBERS)
    const missing = Object.values(index).filter((e) => md.has(e.nationalDex) && !prep.learnsets[e.name]?.moves.length)
    expect(missing.map((e) => e.name)).toEqual([])
    expect(prep.unresolved).toEqual([])
  })

  it('knows Toxapex learns Haze and Dondozo does not', () => {
    expect(prep.learnsets.toxapex.moves).toContain('haze')
    expect(prep.learnsets.dondozo.moves).not.toContain('haze')
    expect(prep.moves.haze.category).toBe('Status')
  })

  it('every move in a movepool is in the move table', () => {
    for (const l of Object.values(prep.learnsets)) for (const m of l.moves) expect(prep.moves[m], m).toBeDefined()
  })
})

describe('loadPrepData', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('loads the file named by the manifest', async () => {
    const fetchMock = vi.fn(async (url: string) => ({
      ok: true,
      json: async () => (url.endsWith('format-manifest.json') ? { prepDataHash: 'abc12345' } : { version: 1 }),
    }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(loadPrepData()).resolves.toEqual({ version: 1 })
    expect(fetchMock).toHaveBeenLastCalledWith('/data/prep_abc12345.json')
  })

  it('fails clearly when the data has not been built', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({}) })))
    await expect(loadPrepData()).rejects.toThrow('Matchup prep data has not been built')
  })
})
