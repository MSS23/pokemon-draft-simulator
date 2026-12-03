#!/usr/bin/env node
/**
 * Builds public/data/pokemon_forms_<hash>.json: every battle-relevant PokeAPI
 * alternate form (pokemon id > 10000) such as Megas, Primals, regional forms,
 * Rotom appliances, gender forms and other standard battle formes.
 * Records `pokemonFormsHash` in public/data/format-manifest.json (other fields untouched).
 *
 * Forms stay out of pokemon_index_*.json on purpose: built-in formats and
 * server-format-pool are species-only. Custom CSV pools load this file to draft
 * a form (e.g. "Mega Charizard Y") as its own entry with id = PokeAPI id.
 *
 * Run: node scripts/build-forms-index.mjs
 */
import { createHash } from 'node:crypto'
import { readFile, writeFile, readdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'

const API = 'https://pokeapi.co/api/v2'
const SPRITES = 'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other'
const HEADERS = { 'User-Agent': 'pokemon-draft-simulator-forms-builder/1.0' }
const DATA_DIR = join(process.cwd(), 'public', 'data')

// Not draftable or purely cosmetic: G-Max, Totem, Pikachu caps/cosplay,
// Let's Go partners, ride forms, Eternamax, recolours with identical stats.
const EXCLUDE = [
  /-gmax$/, /-totem/, /^pikachu-/, /-starter$/, /^koraidon-/, /^miraidon-/,
  /^eternatus-eternamax$/, /^minior-(?!red$)/, /^maushold-family-of-three$/,
  /^dudunsparce-three-segment$/, /^magearna-original/, /^zarude-dada$/,
  /^gimmighoul-roaming$/,
]

const REGIONS = ['alola', 'galar', 'hisui', 'paldea']

// PokeAPI returns no abilities for some Champions-only Megas. Fill them only
// when PokeAPI's list is empty. Source: Pokemon Champions Patch 1.3.0 datamine
// (https://pastebin.com/McUAE4Mf).
const ABILITY_OVERRIDES = {
  'heatran-mega': ['water-compaction'],
  'tatsugiri-curly-mega': ['special-order'],
  'tatsugiri-droopy-mega': ['special-order'],
  'tatsugiri-stretchy-mega': ['special-order'],
}

async function getJson(url) {
  for (let attempt = 1; ; attempt += 1) {
    const res = await fetch(url, { headers: HEADERS })
    if (res.ok) return res.json()
    if (attempt >= 3) throw new Error(`${res.status} ${url}`)
    await new Promise((r) => setTimeout(r, 500 * attempt))
  }
}

async function exists(url) {
  const res = await fetch(url, { method: 'HEAD', headers: HEADERS })
  return res.ok
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length)
  let next = 0
  await Promise.all(Array.from({ length: limit }, async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i], i)
    }
  }))
  return out
}

const stat = (stats, name) => stats.find((s) => s.stat.name === name)?.base_stat ?? 0

async function main() {
  const manifestPath = join(DATA_DIR, 'format-manifest.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  const index = JSON.parse(await readFile(join(DATA_DIR, `pokemon_index_${manifest.pokemonIndexHash}.json`), 'utf8'))
  const speciesByDex = new Map(Object.values(index).map((e) => [e.nationalDex, e]))

  const list = await getJson(`${API}/pokemon?limit=2000`)
  const candidates = list.results
    .map((r) => ({ name: r.name, id: Number(r.url.split('/').slice(-2, -1)[0]) }))
    .filter((r) => r.id > 10000 && !EXCLUDE.some((re) => re.test(r.name)))

  console.log(`Fetching ${candidates.length} forms...`)
  const forms = await mapLimit(candidates, 8, async ({ name, id }) => {
    const data = await getJson(`${API}/pokemon/${id}`)
    const dex = Number(data.species.url.split('/').slice(-2, -1)[0])
    const base = speciesByDex.get(dex)
    if (!base) throw new Error(`No base species #${dex} for ${name}`)
    const stats = {
      hp: stat(data.stats, 'hp'),
      attack: stat(data.stats, 'attack'),
      defense: stat(data.stats, 'defense'),
      specialAttack: stat(data.stats, 'special-attack'),
      specialDefense: stat(data.stats, 'special-defense'),
      speed: stat(data.stats, 'speed'),
    }
    stats.total = stats.hp + stats.attack + stats.defense + stats.specialAttack + stats.specialDefense + stats.speed
    const parts = name.split('-')
    const [showdown, artwork] = await Promise.all([
      exists(`${SPRITES}/showdown/${id}.gif`),
      exists(`${SPRITES}/official-artwork/${id}.png`),
    ])
    return {
      pokeapiId: id,
      name,
      nationalDex: dex,
      baseName: data.species.name,
      types: data.types.map((t) => t.type.name),
      stats,
      abilities: data.abilities.length ? data.abilities.map((a) => a.ability.name) : (ABILITY_OVERRIDES[name] ?? []),
      flags: {
        ...base.flags,
        isMega: parts.includes('mega') || parts.includes('primal'),
        isRegionalForm: parts.some((p) => REGIONS.includes(p)),
        isGmax: false,
      },
      sprites: { showdown, artwork },
    }
  })

  forms.sort((a, b) => a.pokeapiId - b.pokeapiId)
  const json = JSON.stringify(forms)
  const hash = createHash('sha256').update(json).digest('hex').slice(0, 8)

  for (const file of await readdir(DATA_DIR)) {
    if (/^pokemon_forms_[0-9a-f]+\.json$/.test(file) && file !== `pokemon_forms_${hash}.json`) {
      await unlink(join(DATA_DIR, file))
    }
  }
  await writeFile(join(DATA_DIR, `pokemon_forms_${hash}.json`), json)
  manifest.pokemonFormsHash = hash
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2))

  const noGif = forms.filter((f) => !f.sprites.showdown).length
  console.log(`Wrote pokemon_forms_${hash}.json: ${forms.length} forms (${noGif} without a showdown gif)`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
