/**
 * Resolves a typed Pokémon name ("Mega Charizard Y", "Hisuian Zoroark",
 * "Basculegion-F", "Aegislash", "Joey") to one species (pokemon_index_*.json)
 * or alternate-form (pokemon_forms_*.json) entry.
 *
 * Identity: a species is its National Dex number, a form its PokeAPI id
 * (> 10000). The canonical pricing key of an entry is
 * normalizePokemonName(entry.name), which is what the server's name match in
 * resolve_draft_pick_rule compares against the title-cased pick name.
 */
import type { PokemonIndexEntry } from '@/lib/pokemon-api'
import { normalizePokemonName } from '@/lib/pokemon-key'
import { HYPHENATED_SPECIES } from '@/utils/pokemon'

export interface PokemonFormEntry extends PokemonIndexEntry {
  /** PokeAPI pokemon id (> 10000); the form's draft identity */
  pokeapiId: number
  /** Base species slug, e.g. "charizard" */
  baseName: string
  flags: PokemonIndexEntry['flags'] & { isMega?: boolean; isRegionalForm?: boolean }
  /** Which PokeAPI sprite files exist for this form id */
  sprites: { showdown: boolean; artwork: boolean }
}

export type PokemonCatalogueEntry = PokemonIndexEntry | PokemonFormEntry

export const isFormEntry = (entry: PokemonCatalogueEntry): entry is PokemonFormEntry =>
  typeof (entry as PokemonFormEntry).pokeapiId === 'number'

/** Draft id of an entry: PokeAPI id for forms, National Dex number for species. */
export const pokemonEntryId = (entry: PokemonCatalogueEntry): string =>
  String(isFormEntry(entry) ? entry.pokeapiId : entry.nationalDex)

/** Pricing key the server matches picks against. */
export const canonicalPokemonKey = (entry: PokemonCatalogueEntry): string =>
  normalizePokemonName(entry.name)

// Explicit aliases (normalised key -> entry slug) for names the generic rules miss.
const EXPLICIT_ALIASES: Record<string, string> = {
  joey: 'slowking',
  joeygalar: 'slowking-galar',
  galarianjoey: 'slowking-galar',
  taurospaldea: 'tauros-paldea-combat-breed',
  paldeantauros: 'tauros-paldea-combat-breed',
  taurospaldeacombat: 'tauros-paldea-combat-breed',
  taurospaldeaaqua: 'tauros-paldea-aqua-breed',
  taurospaldeawater: 'tauros-paldea-aqua-breed',
  taurospaldeablaze: 'tauros-paldea-blaze-breed',
  taurospaldeafire: 'tauros-paldea-blaze-breed',
  megameowstic: 'meowstic-male-mega',
  meowsticmega: 'meowstic-male-mega',
  megameowsticf: 'meowstic-female-mega',
  megatatsugiri: 'tatsugiri-curly-mega',
  tatsugirimega: 'tatsugiri-curly-mega',
  megafloetteeternal: 'floette-mega',
  floetteeternalmega: 'floette-mega',
  necrozmaduskmane: 'necrozma-dusk',
  necrozmadawnwings: 'necrozma-dawn',
  calyrexicerider: 'calyrex-ice',
  calyrexshadowrider: 'calyrex-shadow',
}

// Nicknames swapped token-by-token before matching ("Joey Galar" -> slowking galar).
const NICKNAMES: Record<string, string> = { joey: 'slowking' }

const REGION_ADJECTIVES: Record<string, string> = {
  alolan: 'alola', galarian: 'galar', hisuian: 'hisui', paldean: 'paldea',
}
const REGION_TO_ADJECTIVE = Object.fromEntries(
  Object.entries(REGION_ADJECTIVES).map(([adjective, region]) => [region, adjective]),
)
const GENDER_TOKENS: Record<string, string> = { f: 'female', female: 'female', m: 'male', male: 'male' }
// Suffixes users usually leave off: squawkabilly-blue(-plumage), ogerpon-wellspring(-mask)...
const DROPPABLE_SUFFIXES = ['plumage', 'breed', 'mask', 'standard']

/** Species part of a slug: "mr-mime-galar" -> "mr-mime", "aegislash-shield" -> "aegislash". */
function speciesBase(slug: string): string {
  const hyphenated = HYPHENATED_SPECIES.find(s => slug === s || slug.startsWith(`${s}-`))
  return hyphenated ?? slug.split('-')[0]
}

/** Alternative spellings an entry should answer to (normalised keys). */
function aliasKeys(entry: PokemonCatalogueEntry): string[] {
  const slug = entry.name
  const base = speciesBase(slug)
  const rest = slug === base ? [] : slug.slice(base.length + 1).split('-')
  const keys: string[] = []
  const add = (...parts: string[]) => keys.push(normalizePokemonName(parts.join(' ')))

  // Default form of a species that PokeAPI suffixes ("aegislash-shield" -> "aegislash").
  if (!isFormEntry(entry) && rest.length > 0) add(base)

  const last = rest[rest.length - 1]
  if (last === 'female') add(base, ...rest.slice(0, -1), 'f')
  if (last === 'male') add(base, ...rest.slice(0, -1), 'm')
  if (last && DROPPABLE_SUFFIXES.includes(last)) add(base, ...rest.slice(0, -1))

  const region = rest.find(part => part in REGION_TO_ADJECTIVE)
  if (region) {
    const others = rest.filter(part => part !== region)
    add(REGION_TO_ADJECTIVE[region], base, ...others)
    add(base, REGION_TO_ADJECTIVE[region], ...others)
  }

  const megaAt = rest.findIndex(part => part === 'mega' || part === 'primal')
  if (megaAt >= 0) {
    const others = [...rest.slice(0, megaAt), ...rest.slice(megaAt + 1)]
    add(rest[megaAt], base, ...others)
  }
  return keys
}

/**
 * Lookup keyed by normalised name, alias and id (dex number for species,
 * PokeAPI id for forms). Exact names always win over aliases.
 */
export function buildPokemonNameIndex(
  species: PokemonIndexEntry[],
  forms: PokemonFormEntry[] = [],
): Map<string, PokemonCatalogueEntry> {
  const index = new Map<string, PokemonCatalogueEntry>()
  const all: PokemonCatalogueEntry[] = [...species, ...forms]
  for (const entry of all) {
    index.set(normalizePokemonName(entry.name), entry)
    index.set(pokemonEntryId(entry), entry)
  }

  const bySlug = new Map(all.map(entry => [entry.name, entry]))
  const addAlias = (key: string, entry: PokemonCatalogueEntry | undefined) => {
    if (key && entry && !index.has(key)) index.set(key, entry)
  }
  for (const [key, slug] of Object.entries(EXPLICIT_ALIASES)) addAlias(key, bySlug.get(slug))
  for (const entry of all) for (const key of aliasKeys(entry)) addAlias(key, entry)
  return index
}

/** Slug-ish candidates for a typed name, most specific first. */
function candidateNames(name: string): string[] {
  let tokens = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/♀/g, ' f')
    .replace(/♂/g, ' m')
    .replace(/[.'’:]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map(token => NICKNAMES[token] ?? token)
  if (tokens.length === 0) return []

  let prefix: string | null = null
  if (tokens[0] === 'mega' || tokens[0] === 'primal') {
    prefix = tokens[0]
    tokens = tokens.slice(1)
  }
  const region = tokens.find(token => token in REGION_ADJECTIVES)
  if (region) {
    tokens = tokens.filter(token => token !== region)
    tokens.splice(1, 0, REGION_ADJECTIVES[region])
  }
  tokens = tokens.map((token, i) => (i > 0 && GENDER_TOKENS[token]) || token)
  if (tokens.length === 0) return []

  if (!prefix) return [tokens.join('-')]
  const [species, ...rest] = tokens
  return [
    [species, prefix, ...rest].join('-'),
    [...tokens, prefix].join('-'),
    [species, prefix].join('-'),
  ]
}

/** Resolves a typed name (or saved pricing key) to its catalogue entry. */
export function resolvePokemonName(
  name: string,
  index: Map<string, PokemonCatalogueEntry>,
): PokemonCatalogueEntry | undefined {
  const exact = index.get(normalizePokemonName(name))
  if (exact) return exact
  for (const candidate of candidateNames(name)) {
    const entry = index.get(normalizePokemonName(candidate))
    if (entry) return entry
  }
  return undefined
}
