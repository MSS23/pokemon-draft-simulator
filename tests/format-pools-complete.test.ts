/** Every format a draft can have, old ones included, must give a pool, prices and sprite addresses. No network. */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { POKEMON_FORMATS } from '@/lib/formats'
import { fetchPokemonForFormat } from '@/lib/pokemon-api'
import { getServerFormatPool } from '@/lib/server-format-pool'
import { getPokemonImageChain, NO_GIF_IDS } from '@/utils/pokemon'

const GIF = /^https:\/\/(play\.pokemonshowdown\.com\/sprites\/ani\/[a-z0-9]+(-[a-z0-9]+)?|raw\.githubusercontent\.com\/PokeAPI\/sprites\/master\/sprites\/pokemon\/other\/showdown\/\d+)\.gif$/
const ARTWORK = /^https:\/\/raw\.githubusercontent\.com\/PokeAPI\/sprites\/master\/sprites\/pokemon\/other\/official-artwork\/\d+\.png$/

beforeEach(() => vi.stubGlobal('fetch', async (url: string) => new Response(await readFile(join(process.cwd(), 'public', String(url)), 'utf8'))))
afterEach(() => vi.unstubAllGlobals())

describe.each(POKEMON_FORMATS.map(f => f.id))('%s', (id) => {
  it('gives the browser the same priced pool as the server, with an animated sprite wherever one exists', async () => {
    const [pool, server] = [await fetchPokemonForFormat(id), await getServerFormatPool(id)]
    expect(pool.length).toBeGreaterThan(50)
    expect(Object.fromEntries(pool.map(p => [p.id, p.cost]))).toEqual(Object.fromEntries(server.entries.map(e => [e.id, e.cost])))
    expect(pool.filter(p => !(p.cost > 0)).map(p => p.name)).toEqual([])
    const wrong = pool.filter(p => !(NO_GIF_IDS.has(Number(p.id)) ? ARTWORK : GIF).test(getPokemonImageChain(p.id, p.name)[0]))
    expect(wrong.map(p => `${p.name}: ${getPokemonImageChain(p.id, p.name)[0]}`)).toEqual([])
  })
})
