/**
 * Live check: the first image URL the app requests for every species and form
 * in the static dex must exist (no 404 before a fallback). Run after the dex
 * files or a Champions regulation change:
 *   node node_modules/tsx/dist/cli.mjs scripts/check-sprites.ts
 * A failure means toShowdownName's SHOWDOWN_SPRITE_NAMES or NO_GIF_IDS
 * (src/utils/pokemon.ts) needs a new entry.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { getPokemonImageChain } from '../src/utils/pokemon'
import { CHAMPIONS_MD_DEX_IDS } from '../src/data/champions-regulations'

const dataDir = join(process.cwd(), 'public', 'data')
const manifest = JSON.parse(readFileSync(join(dataDir, 'format-manifest.json'), 'utf8'))
const load = (file: string) => Object.values(JSON.parse(readFileSync(join(dataDir, file), 'utf8'))) as Array<{ name: string; nationalDex: number; pokeapiId?: number }>
const title = (name: string) => name.split('-').map(part => part.charAt(0).toUpperCase() + part.slice(1)).join('-')

const entries = [
  ...load(`pokemon_index_${manifest.pokemonIndexHash}.json`).map(e => ({ id: String(e.nationalDex), name: title(e.name) })),
  ...load(`pokemon_forms_${manifest.pokemonFormsHash}.json`).map(e => ({ id: String(e.pokeapiId), name: title(e.name) })),
]

async function exists(url: string): Promise<boolean> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { range: 'bytes=0-0' } })
      return res.ok
    } catch {
      await new Promise(resolve => setTimeout(resolve, 500))
    }
  }
  return false
}

async function main() {
  // SPRITE_URLS_OUT=<file>: write every entry's whole fallback chain as JSON and stop
  // (input for a browser render check; `md` marks Regulation M-D species).
  if (process.env.SPRITE_URLS_OUT) {
    const md = new Set(CHAMPIONS_MD_DEX_IDS)
    writeFileSync(process.env.SPRITE_URLS_OUT, JSON.stringify(entries.map(e => ({ ...e, md: md.has(e.id), chain: getPokemonImageChain(e.id, e.name) }))))
    console.log(`${entries.length} entries written`)
    return
  }
  const queue = [...entries]
  const broken: string[] = []
  await Promise.all(Array.from({ length: 16 }, async () => {
    for (let entry = queue.pop(); entry; entry = queue.pop()) {
      const first = getPokemonImageChain(entry.id, entry.name)[0]
      if (!(await exists(first))) broken.push(`${entry.name} (${entry.id}): ${first}`)
    }
  }))
  console.log(`${entries.length} entries checked, ${broken.length} with a missing first image`)
  if (broken.length) {
    console.log(broken.sort().join('\n'))
    process.exit(1)
  }
}

main()
