#!/usr/bin/env tsx
/**
 * Builds public/data/prep_<hash>.json for Matchup Prep: the movepool of every
 * species and form in the Pokemon Champions pools (M-A to M-D) plus a table of
 * every move they learn. Records `prepDataHash` in
 * public/data/format-manifest.json (other fields untouched) and deletes older
 * prep_*.json files.
 *
 * Sources: Showdown's Champions mod (data/mods/champions/learnsets.ts and
 * moves.ts, parsed as text, never evaluated) for Champions movepools and move
 * power changes; data/text/moves.ts for move descriptions; play.pokemonshowdown.com pokedex.json, learnsets.json and
 * moves.json for move data and for species the mod does not list (their newest
 * generation is used, recorded as `from`). Megas use their base species.
 *
 * Run: npm run build:prep-data
 */
import { createHash } from 'node:crypto'
import { readFile, writeFile, readdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import {
  CHAMPIONS_MA_DEX_NUMBERS,
  CHAMPIONS_MB_DEX_NUMBERS,
  CHAMPIONS_MC_DEX_NUMBERS,
  CHAMPIONS_MD_DEX_NUMBERS,
} from '../src/data/champions-regulations'
import {
  buildPrepData,
  parseChampionsLearnsets,
  parseChampionsMoveOverrides,
  parseMoveShortDescs,
  type SdLearnsets,
  type SdMove,
  type SdSpecies,
} from './lib/prep-data'

const SHOWDOWN = 'https://play.pokemonshowdown.com/data'
const SHOWDOWN_REPO = 'https://raw.githubusercontent.com/smogon/pokemon-showdown/master/data'
const CHAMPIONS_MOD = `${SHOWDOWN_REPO}/mods/champions`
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
  const appNames = [
    ...Object.values(index).filter((e) => pool.has(e.nationalDex)).map((e) => e.name),
    ...forms.filter((f) => pool.has(f.nationalDex)).map((f) => f.name),
  ]
  const missingSpecies = [...pool].filter((n) => !Object.values(index).some((e) => e.nationalDex === n))
  if (missingSpecies.length) console.warn(`Not in the Pokemon index, skipped: dex ${missingSpecies.join(', ')}`)

  const [dex, learnsets, moves, champLearnsets, champMoves, moveText] = await Promise.all([
    get(`${SHOWDOWN}/pokedex.json`).then((t) => JSON.parse(t) as Record<string, SdSpecies>),
    get(`${SHOWDOWN}/learnsets.json`).then((t) => JSON.parse(t) as SdLearnsets),
    get(`${SHOWDOWN}/moves.json`).then((t) => JSON.parse(t) as Record<string, SdMove>),
    get(`${CHAMPIONS_MOD}/learnsets.ts`),
    get(`${CHAMPIONS_MOD}/moves.ts`),
    get(`${SHOWDOWN_REPO}/text/moves.ts`),
  ])
  const championsLearnsets = parseChampionsLearnsets(champLearnsets)
  if (Object.keys(championsLearnsets).length < 200) throw new Error('Champions learnsets.ts parsed to too few species: the file format changed')

  const data = buildPrepData({
    appNames, dex, learnsets, championsLearnsets, moves,
    moveOverrides: parseChampionsMoveOverrides(champMoves),
    shortDescs: parseMoveShortDescs(moveText),
  })
  const body = JSON.stringify(data)
  const hash = createHash('sha256').update(body).digest('hex').slice(0, 8)
  const file = `prep_${hash}.json`
  await writeFile(join(DATA_DIR, file), body)

  for (const old of await readdir(DATA_DIR)) {
    if (/^prep_[0-9a-f]{8}\.json$/.test(old) && old !== file) await unlink(join(DATA_DIR, old))
  }
  manifest.prepDataHash = hash
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n')

  const legacy = Object.entries(data.learnsets).filter(([, l]) => l.from !== 'champions')
  const approx = Object.entries(data.learnsets).filter(([, l]) => l.approximated)
  console.log(`${file}: ${Object.keys(data.learnsets).length} movepools, ${Object.keys(data.moves).length} moves, ${(body.length / 1024).toFixed(0)} KB`)
  if (legacy.length) console.warn(`Not in the Champions mod, main learnsets used: ${legacy.map(([n, l]) => `${n} (${l.from})`).join(', ')}`)
  if (approx.length) console.warn(`Related form's movepool used: ${approx.map(([n, l]) => `${n} (${l.sdId})`).join(', ')}`)
  if (data.unknownMoves.length) console.warn(`Moves missing from moves.json, dropped: ${data.unknownMoves.join(', ')}`)
  if (data.unresolved.length) console.warn(`No movepool found: ${data.unresolved.join(', ')}`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
