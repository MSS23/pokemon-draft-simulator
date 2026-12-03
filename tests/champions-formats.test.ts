import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CHAMPIONS_MA_DEX_IDS,
  CHAMPIONS_MB_ADDED_DEX_NUMBERS,
  CHAMPIONS_MB_DEX_IDS,
  CHAMPIONS_MC_ADDED_DEX_NUMBERS,
  CHAMPIONS_MC_DEX_IDS,
  CHAMPIONS_MC_DEX_NUMBERS,
  CHAMPIONS_MD_ADDED_DEX_NUMBERS,
  CHAMPIONS_MD_DEX_IDS,
} from '@/data/champions-regulations'
import { createFormatRulesEngine } from '@/domain/rules'
import { fetchPokemonForFormat } from '@/lib/pokemon-api'
import { getServerFormatPool } from '@/lib/server-format-pool'
import type { Pokemon } from '@/types'

const getServerFormatPoolIds = async (id: string) => (await getServerFormatPool(id)).ids

function pokemon(id: number): Pokemon {
  return {
    id: String(id),
    name: `Pokemon ${id}`,
    types: [],
    abilities: [],
    stats: {
      hp: 50,
      attack: 50,
      defense: 50,
      specialAttack: 50,
      specialDefense: 50,
      speed: 50,
      total: 300,
    },
    sprite: '',
    cost: 1,
    isLegal: true,
  }
}

describe('Pokemon Champions regulation pools', () => {
  it('matches the official species counts and M-B delta', () => {
    expect(new Set(CHAMPIONS_MA_DEX_IDS).size).toBe(186)
    expect(new Set(CHAMPIONS_MB_DEX_IDS).size).toBe(208)
    expect(CHAMPIONS_MB_ADDED_DEX_NUMBERS).toHaveLength(22)
    expect(new Set(CHAMPIONS_MC_DEX_IDS).size).toBe(231)
    expect(CHAMPIONS_MC_ADDED_DEX_NUMBERS).toHaveLength(23)
    expect(new Set(CHAMPIONS_MD_DEX_IDS).size).toBe(254)
    expect(CHAMPIONS_MD_ADDED_DEX_NUMBERS).toHaveLength(23)
  })

  it('builds M-D as M-C plus exactly the 23 Regulation M-D additions', () => {
    expect([...CHAMPIONS_MD_ADDED_DEX_NUMBERS]).toEqual([
      326, 330, 335, 336, 352, 377, 378, 379, 380, 381, 474, 485, 486, 615,
      638, 639, 640, 894, 895, 945, 973, 977, 978,
    ])
    const mc = new Set<number>(CHAMPIONS_MC_DEX_NUMBERS)
    const md = new Set(CHAMPIONS_MD_DEX_IDS)
    for (const id of CHAMPIONS_MC_DEX_IDS) expect(md.has(id), `M-C #${id} missing from M-D`).toBe(true)
    for (const id of CHAMPIONS_MD_ADDED_DEX_NUMBERS) expect(mc.has(id), `#${id} already in M-C`).toBe(false)
    expect(md.has('504')).toBe(false) // Patrat: on Serebii's roster, never in the M-C pool here
  })

  it('makes the M-D additions legal only in M-D', () => {
    const mc = createFormatRulesEngine('vgc-reg-mc')
    const md = createFormatRulesEngine('vgc-reg-md')
    for (const id of [380, 485, 330]) { // Latias, Heatran, Flygon
      expect(md.isLegal(pokemon(id)), `#${id} in M-D`).toBe(true)
      expect(mc.isLegal(pokemon(id)), `#${id} in M-C`).toBe(false)
    }
    expect(md.isLegal(pokemon(812))).toBe(true) // M-C additions carry forward
    expect(md.isLegal(pokemon(1))).toBe(false) // Bulbasaur is not listed
  })

  it('keeps the M-A and M-B allowlists distinct', () => {
    const ma = createFormatRulesEngine('vgc-reg-ma')
    const mb = createFormatRulesEngine('vgc-reg-mb')

    expect(ma.isLegal(pokemon(25))).toBe(true) // Pikachu: both pools
    expect(mb.isLegal(pokemon(25))).toBe(true)
    expect(ma.isLegal(pokemon(45))).toBe(false) // Vileplume: introduced in M-B
    expect(mb.isLegal(pokemon(45))).toBe(true)
    expect(mb.isLegal(pokemon(1000))).toBe(true) // Gholdengo: introduced in M-B
    expect(mb.isLegal(pokemon(1))).toBe(false) // Bulbasaur is not listed

    const mc = createFormatRulesEngine('vgc-reg-mc')
    expect(mc.isLegal(pokemon(45))).toBe(true) // M-B additions carry forward
    expect(mb.isLegal(pokemon(812))).toBe(false) // Rillaboom: introduced in M-C
    expect(mc.isLegal(pokemon(812))).toBe(true)
    expect(mc.isLegal(pokemon(373))).toBe(true) // Salamence: introduced in M-C
    expect(mc.isLegal(pokemon(1))).toBe(false)
  })
})

describe('checked-in National Dex catalogue', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('contains every National Dex species from 1 through 1025', () => {
    const dataDir = join(process.cwd(), 'public', 'data')
    const manifest = JSON.parse(readFileSync(join(dataDir, 'format-manifest.json'), 'utf8')) as {
      pokemonIndexHash: string
    }
    const index = JSON.parse(readFileSync(
      join(dataDir, `pokemon_index_${manifest.pokemonIndexHash}.json`),
      'utf8',
    )) as Record<string, { nationalDex: number }>
    const dexNumbers = new Set(Object.values(index).map((entry) => entry.nationalDex))

    expect(dexNumbers.size).toBe(1025)
    for (let id = 1; id <= 1025; id += 1) {
      expect(dexNumbers.has(id), `missing National Dex #${id}`).toBe(true)
    }
  })

  it('returns the full catalogue and complete Champions pool without an API cap', async () => {
    const dataDir = join(process.cwd(), 'public', 'data')
    const manifest = JSON.parse(readFileSync(join(dataDir, 'format-manifest.json'), 'utf8')) as {
      pokemonIndexHash: string
      formats: Array<{ id: string; hash: string }>
    }
    const index = JSON.parse(readFileSync(
      join(dataDir, `pokemon_index_${manifest.pokemonIndexHash}.json`),
      'utf8',
    ))

    vi.stubGlobal('fetch', vi.fn(async (url: string) => ({
      ok: true,
      json: async () => url.includes('format-manifest') ? manifest : index,
    })))

    await expect(fetchPokemonForFormat('unrestricted')).resolves.toHaveLength(1025)
    await expect(fetchPokemonForFormat('vgc-reg-mb')).resolves.toHaveLength(208)
    await expect(fetchPokemonForFormat('vgc-reg-md')).resolves.toHaveLength(254)
  })

  it('builds the same authoritative pools for database enforcement', async () => {
    await expect(getServerFormatPoolIds('unrestricted')).resolves.toHaveLength(1025)
    await expect(getServerFormatPoolIds('vgc-reg-ma')).resolves.toHaveLength(186)
    await expect(getServerFormatPoolIds('vgc-reg-mb')).resolves.toHaveLength(208)
    await expect(getServerFormatPoolIds('vgc-reg-mc')).resolves.toHaveLength(231)
    await expect(getServerFormatPoolIds('vgc-reg-md')).resolves.toHaveLength(254)
  })

  it('server pick costs match the costs the client displays', async () => {
    const dataDir = join(process.cwd(), 'public', 'data')
    const read = (file: string) => JSON.parse(readFileSync(join(dataDir, file), 'utf8'))
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const file = url.split('/').pop()!.split('?')[0]
      return { ok: true, json: async () => read(file) }
    }))

    for (const formatId of ['vgc-reg-md', 'vgc-reg-mc', 'vgc-reg-h', 'unrestricted']) {
      const client = await fetchPokemonForFormat(formatId)
      const clientCost = new Map(client.map((p) => [p.id, p.cost]))
      const { entries } = await getServerFormatPool(formatId)
      expect(entries.length).toBe(client.length)
      for (const e of entries) expect([formatId, e.id, e.cost]).toEqual([formatId, e.id, clientCost.get(e.id)])
    }
  })
})
