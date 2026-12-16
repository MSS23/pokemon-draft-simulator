#!/usr/bin/env tsx
/**
 * Builds the Matchup Prep movepool files, public/data/prep_<hash>.json, one per
 * data source, and records them in public/data/format-manifest.json as
 * prepData: { champions, gen9, gen6 }. prepDataHash stays the Champions file.
 * Other manifest fields are untouched; prep_*.json files the manifest no longer
 * names are deleted. The same upstream data gives the same bytes and hashes.
 *
 * - champions: species and forms in the Pokemon Champions pools (M-A to M-D).
 *   Showdown's Champions mod (learnsets.ts, moves.ts) for movepools and move
 *   power; species the mod does not list use their newest generation.
 * - gen9: every species and form in the catalogue, Gen 9 movepools; species not
 *   in Gen 9 use their newest generation, recorded as `from`.
 * - gen6: species and forms that existed in Gen 6 (National Dex 1-721, the Gen 6
 *   Megas), moves learnable from Gen 3 to 6, and that generation's move power,
 *   base stats and abilities (mods gen8, gen7, gen6).
 *
 * Mod files are parsed as text, never evaluated. Move data: play.pokemonshowdown.com
 * moves.json; descriptions: data/text/moves.ts. Megas use their base species.
 *
 * Run: npm run build:prep-data
 */
import { createHash } from 'node:crypto'
import { readFile, writeFile, readdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { Generations } from '@smogon/calc'
import {
  CHAMPIONS_MA_DEX_NUMBERS,
  CHAMPIONS_MB_DEX_NUMBERS,
  CHAMPIONS_MC_DEX_NUMBERS,
  CHAMPIONS_MD_DEX_NUMBERS,
} from '../src/data/champions-regulations'
import {
  buildMainlinePrepData,
  buildPrepData,
  mergeOverrides,
  parseChampionsLearnsets,
  parseMoveOverrides,
  parseMoveShortDescs,
  parseSpeciesOverrides,
  type PrepData,
  type SdLearnsets,
  type SdMove,
  type SdSpecies,
} from './lib/prep-data'
import type { PrepDataSource } from '../src/lib/prep/types'

const SHOWDOWN = 'https://play.pokemonshowdown.com/data'
const SHOWDOWN_REPO = 'https://raw.githubusercontent.com/smogon/pokemon-showdown/master/data'
const MODS = `${SHOWDOWN_REPO}/mods`
/** Newest first: each mod inherits from the one before it. */
const OLD_GENS = ['gen8', 'gen7', 'gen6']
const HEADERS = { 'User-Agent': 'pokemon-draft-simulator-prep-data-builder/1.0' }
const DATA_DIR = join(process.cwd(), 'public', 'data')

async function get(url: string): Promise<string> {
  for (let attempt = 1; ; attempt += 1) {
    const res = await fetch(url, { headers: HEADERS })
    if (res.ok) return res.text()
    if (attempt >= 3) throw new Error(`${res.status} ${url}`)
    await new Promise((r) => setTimeout(r, 500 * attempt))
  }
}

async function main() {
  const manifestPath = join(DATA_DIR, 'format-manifest.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  const index = JSON.parse(await readFile(join(DATA_DIR, `pokemon_index_${manifest.pokemonIndexHash}.json`), 'utf8')) as
    Record<string, { name: string; nationalDex: number }>
  const forms = manifest.pokemonFormsHash
    ? JSON.parse(await readFile(join(DATA_DIR, `pokemon_forms_${manifest.pokemonFormsHash}.json`), 'utf8')) as
      { name: string; nationalDex: number }[]
    : []

  const pool = new Set<number>([
    ...CHAMPIONS_MA_DEX_NUMBERS, ...CHAMPIONS_MB_DEX_NUMBERS,
    ...CHAMPIONS_MC_DEX_NUMBERS, ...CHAMPIONS_MD_DEX_NUMBERS,
  ])
  const entries = [...Object.values(index), ...forms]
  const namesWhere = (ok: (dex: number) => boolean) => entries.filter((e) => ok(e.nationalDex)).map((e) => e.name)
  const missingSpecies = [...pool].filter((n) => !Object.values(index).some((e) => e.nationalDex === n))
  if (missingSpecies.length) console.warn(`Not in the Pokemon index, skipped: dex ${missingSpecies.join(', ')}`)

  const [dex, learnsets, moves, champLearnsets, champMoves, moveText, oldMoves, oldDex] = await Promise.all([
    get(`${SHOWDOWN}/pokedex.json`).then((t) => JSON.parse(t) as Record<string, SdSpecies>),
    get(`${SHOWDOWN}/learnsets.json`).then((t) => JSON.parse(t) as SdLearnsets),
    get(`${SHOWDOWN}/moves.json`).then((t) => JSON.parse(t) as Record<string, SdMove>),
    get(`${MODS}/champions/learnsets.ts`),
    get(`${MODS}/champions/moves.ts`),
    get(`${SHOWDOWN_REPO}/text/moves.ts`),
    Promise.all(OLD_GENS.map((g) => get(`${MODS}/${g}/moves.ts`))),
    Promise.all(OLD_GENS.map((g) => get(`${MODS}/${g}/pokedex.ts`))),
  ])
  const championsLearnsets = parseChampionsLearnsets(champLearnsets)
  if (Object.keys(championsLearnsets).length < 200) throw new Error('Champions learnsets.ts parsed to too few species: the file format changed')

  const gen6Species = Generations.get(6).species
  const shared = { dex, learnsets, moves, shortDescs: parseMoveShortDescs(moveText) }
  const built: Record<PrepDataSource, PrepData> = {
    champions: buildPrepData({
      ...shared, appNames: namesWhere((n) => pool.has(n)), championsLearnsets, moveOverrides: parseMoveOverrides(champMoves),
    }),
    gen9: buildMainlinePrepData({ ...shared, gen: 9, appNames: namesWhere(() => true), moveOverrides: {} }),
    gen6: buildMainlinePrepData({
      ...shared, gen: 6, appNames: namesWhere((n) => n <= 721),
      moveOverrides: mergeOverrides(oldMoves.map(parseMoveOverrides)),
      speciesOverrides: mergeOverrides(oldDex.map(parseSpeciesOverrides)),
      existsIn: (id) => !!gen6Species.get(id as never),
    }),
  }

  const hashes = {} as Record<PrepDataSource, string>
  for (const source of ['champions', 'gen9', 'gen6'] as const) {
    const data = built[source]
    const body = JSON.stringify(data)
    hashes[source] = createHash('sha256').update(body).digest('hex').slice(0, 8)
    await writeFile(join(DATA_DIR, `prep_${hashes[source]}.json`), body)
    report(source, hashes[source], data, body.length)
  }

  const current = new Set(Object.values(hashes).map((h) => `prep_${h}.json`))
  for (const old of await readdir(DATA_DIR)) {
    if (/^prep_.*\.json$/.test(old) && !current.has(old)) await unlink(join(DATA_DIR, old))
  }
  manifest.prepDataHash = hashes.champions
  manifest.prepData = hashes
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n')
}

function report(source: PrepDataSource, hash: string, data: PrepData, bytes: number) {
  const pools = Object.entries(data.learnsets)
  const older = pools.filter(([, l]) => l.from !== source)
  const approx = pools.filter(([, l]) => l.approximated)
  console.log(`${source}: prep_${hash}.json, ${pools.length} movepools, ${Object.keys(data.moves).length} moves, ${(bytes / 1024).toFixed(0)} KB`)
  if (older.length) console.warn(`  Another generation's movepool used: ${older.map(([n, l]) => `${n} (${l.from})`).join(', ')}`)
  if (approx.length) console.warn(`  Related form's movepool used: ${approx.map(([n, l]) => `${n} (${l.sdId})`).join(', ')}`)
  if (data.unknownMoves.length) console.warn(`  Moves missing from moves.json, dropped: ${data.unknownMoves.join(', ')}`)
  if (data.unresolved.length) console.warn(`  No movepool found: ${data.unresolved.join(', ')}`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
