import { Pokemon } from '@/types'

// Pokemon type colors based on official colors
export const TYPE_COLORS: Record<string, string> = {
  normal: '#A8A878',
  fire: '#F08030',
  water: '#6890F0',
  electric: '#F8D030',
  grass: '#78C850',
  ice: '#98D8D8',
  fighting: '#C03028',
  poison: '#A040A0',
  ground: '#E0C068',
  flying: '#A890F0',
  psychic: '#F85888',
  bug: '#A8B820',
  rock: '#B8A038',
  ghost: '#705898',
  dragon: '#7038F8',
  dark: '#705848',
  steel: '#B8B8D0',
  fairy: '#EE99AC',
}

export const getTypeColor = (typeName: string): string => {
  return TYPE_COLORS[typeName.toLowerCase()] || '#68A090'
}

/** WCAG-friendly foreground for the official type color. */
export const getTypeTextColor = (typeName: string): string => {
  const whiteTextTypes = new Set(['fighting', 'poison', 'ghost', 'dragon', 'dark'])
  return whiteTextTypes.has(typeName.toLowerCase()) ? '#ffffff' : '#111827'
}

// Official spellings the generic rule below gets wrong (keys: catalogue slugs).
const DISPLAY_NAME_OVERRIDES: Record<string, string> = {
  farfetchd: "Farfetch'd",
  sirfetchd: "Sirfetch'd",
  'mr-mime': 'Mr. Mime',
  'mr-rime': 'Mr. Rime',
  'mime-jr': 'Mime Jr.',
  'type-null': 'Type: Null',
  'jangmo-o': 'Jangmo-o',
  'hakamo-o': 'Hakamo-o',
  'kommo-o': 'Kommo-o',
  'nidoran-f': 'Nidoran\u2640',
  'nidoran-m': 'Nidoran\u2642',
  flabebe: 'Flab\u00e9b\u00e9',
}
// Two-word species (Great Tusk, Tapu Koko, Iron Valiant) are written with a space.
const HYPHEN_KEPT = new Set(['ho-oh', 'porygon-z', 'wo-chien', 'chien-pao', 'ting-lu', 'chi-yu'])

const titleCase = (name: string): string =>
  name.toLowerCase().replace(/(^|[-\s])([a-z])/g, (_, sep: string, letter: string) => sep + letter.toUpperCase())

const REGIONAL_PREFIX: Record<string, string> = { alola: 'Alolan', galar: 'Galarian', hisui: 'Hisuian', paldea: 'Paldean' }
// Form parts that name the default form, so they are not shown.
const SILENT_FORM_PARTS = new Set(['male', 'standard', 'combat', 'breed', 'shield'])

/**
 * Display name for a catalogue slug or a stored pick name: "mr-mime" ->
 * "Mr. Mime", "kommo-o" -> "Kommo-o", "great-tusk" -> "Great Tusk",
 * "basculegion-male" -> "Basculegion", "indeedee-female" -> "Indeedee (F)",
 * "charizard-mega-y" -> "Mega Charizard Y", "zoroark-hisui" -> "Hisuian Zoroark",
 * "rotom-wash" -> "Rotom-Wash". Do not also apply CSS `capitalize`
 * (it turns "Kommo-o" back into "Kommo-O").
 */
export const formatPokemonName = (name: string): string => {
  if (!name) return 'Unknown'
  const slug = name.trim().toLowerCase()
  const species = HYPHENATED_SPECIES.find((s) => slug === s || slug.startsWith(s + '-'))
  const [first, ...parts] = species ? [species, ...slug.slice(species.length + 1).split('-')] : slug.split('-')
  const base = DISPLAY_NAME_OVERRIDES[first] ?? titleCase(species && !HYPHEN_KEPT.has(species) ? first.replace(/-/g, ' ') : first)
  let prefix = ''
  let suffix = ''
  let female = ''
  for (const part of parts) {
    if (part === 'mega' || part === 'primal') prefix = titleCase(part) + ' ' + prefix
    else if (REGIONAL_PREFIX[part]) prefix += REGIONAL_PREFIX[part] + ' '
    else if (part === 'female') female = ' (F)'
    else if (part && !SILENT_FORM_PARTS.has(part)) suffix += '-' + titleCase(part)
  }
  // "charizard-mega-y": the letter belongs to the Mega, not to a form.
  if (prefix.startsWith('Mega ')) suffix = suffix.replace(/^-([XYZ])$/, ' $1')
  return prefix + base + suffix + female
}

export const calculateStatTotal = (stats: Pokemon['stats']): number => {
  return stats.hp + stats.attack + stats.defense +
         stats.specialAttack + stats.specialDefense + stats.speed
}

export const getStatColor = (stat: number): string => {
  if (stat >= 130) return '#FF6B6B' // Red for very high
  if (stat >= 100) return '#4ECDC4' // Teal for high
  if (stat >= 80) return '#45B7D1'  // Blue for good
  if (stat >= 60) return '#96CEB4'  // Green for average
  if (stat >= 40) return '#FFEAA7'  // Yellow for below average
  return '#DDD'                     // Gray for low
}

// Species whose (PokeAPI-style) name contains hyphens that belong to the
// species itself — Showdown collapses these entirely (ho-oh → hooh,
// great-tusk → greattusk), unlike forme hyphens (urshifu-rapid-strike →
// urshifu-rapidstrike, which keeps ONE dash between species and forme).
export const HYPHENATED_SPECIES = [
  'nidoran-f', 'nidoran-m', 'mr-mime', 'mime-jr', 'mr-rime', 'ho-oh',
  'porygon-z', 'type-null', 'jangmo-o', 'hakamo-o', 'kommo-o',
  'tapu-koko', 'tapu-lele', 'tapu-bulu', 'tapu-fini',
  'great-tusk', 'scream-tail', 'brute-bonnet', 'flutter-mane', 'slither-wing',
  'sandy-shocks', 'iron-treads', 'iron-bundle', 'iron-hands', 'iron-jugulis',
  'iron-moth', 'iron-thorns', 'wo-chien', 'chien-pao', 'ting-lu', 'chi-yu',
  'roaring-moon', 'iron-valiant', 'walking-wake', 'iron-leaves',
  'gouging-fire', 'raging-bolt', 'iron-boulder', 'iron-crown',
]

// Convert a Pokemon name to Pokemon Showdown's sprite naming convention.
// Verified against live sprite URLs: greattusk.gif, hooh.gif, mrmime.gif,
// urshifu-rapidstrike.gif all 200; the hyphenated variants 404.
export const toShowdownName = (pokemonName: string): string => {
  const name = pokemonName
    .toLowerCase()
    .replace(/♀/g, 'f')
    .replace(/♂/g, 'm')
    .replace(/[.':\s]+/g, '')       // Strip dots, apostrophes, colons, spaces
    .replace(/é/g, 'e')             // Flabébé -> flabebe

  if (!name.includes('-')) return name

  // Species-internal hyphens collapse fully; a trailing forme keeps one dash
  for (const species of HYPHENATED_SPECIES) {
    if (name === species) return name.replace(/-/g, '')
    if (name.startsWith(species + '-')) {
      const forme = name.slice(species.length + 1).replace(/-/g, '')
      return name.slice(0, species.length).replace(/-/g, '') + (forme ? `-${forme}` : '')
    }
  }

  // Otherwise the first hyphen separates species from forme; forme hyphens collapse
  const [base, ...rest] = name.split('-')
  const forme = rest.join('')
  return forme ? `${base}-${forme}` : base
}

// Pokemon GIF and sprite URL functions with fallback chain
export const getPokemonAnimatedUrl = (pokemonId: string, pokemonName?: string): string => {
  const formattedName = pokemonName
    ? toShowdownName(pokemonName)
    : parseInt(pokemonId).toString()

  // Primary: Pokemon Showdown animated sprites (best quality GIFs)
  return `https://play.pokemonshowdown.com/sprites/ani/${formattedName}.gif`
}

export const getPokemonAnimatedBackupUrl = (pokemonId: string): string => {
  const id = parseInt(pokemonId)

  // Backup: PokeAPI animated sprites
  return `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/showdown/${id}.gif`
}

export const getPokemonSpriteUrl = (pokemonId: string): string => {
  const id = parseInt(pokemonId)
  // Fallback: Static PNG sprite
  return `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/${id}.png`
}

export const getOfficialArtworkUrl = (pokemonId: string): string => {
  const id = parseInt(pokemonId)
  // High quality official artwork
  return `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/${id}.png`
}

// Get the best available Pokemon image with fallback chain
export const getBestPokemonImageUrl = (pokemonId: string, pokemonName?: string, preferStatic: boolean = false): string => {
  if (preferStatic) {
    return getOfficialArtworkUrl(pokemonId)
  }
  return getPokemonAnimatedUrl(pokemonId, pokemonName)
}

/**
 * Every image URL worth trying for a Pokémon, best first. Works for species
 * (id = dex number) and forms (id = PokeAPI id > 10000, name "Charizard-Mega-Y"):
 * Showdown gif by name -> PokeAPI showdown gif -> official artwork -> static
 * sprite -> base species Showdown gif -> Showdown dex png. Some Champions Megas
 * have no gif at all, so artwork and the base species keep them from breaking.
 */
export const getPokemonImageChain = (pokemonId: string, pokemonName?: string): string[] => {
  const chain: string[] = []
  const hasId = /^\d+$/.test(pokemonId) && Number(pokemonId) > 0
  const showdownName = pokemonName ? toShowdownName(pokemonName) : ''
  if (showdownName) chain.push(`https://play.pokemonshowdown.com/sprites/ani/${showdownName}.gif`)
  if (hasId) {
    chain.push(getPokemonAnimatedBackupUrl(pokemonId), getOfficialArtworkUrl(pokemonId), getPokemonSpriteUrl(pokemonId))
  }
  if (showdownName.includes('-')) {
    chain.push(`https://play.pokemonshowdown.com/sprites/ani/${showdownName.split('-')[0]}.gif`)
  }
  if (showdownName) chain.push(`https://play.pokemonshowdown.com/sprites/dex/${showdownName}.png`)
  return [...new Set(chain)]
}

/** Local neutral Poké Ball shown when every remote image has failed (no network needed). */
export const POKEMON_PLACEHOLDER_SRC = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">' +
  '<circle cx="32" cy="32" r="28" fill="#e5e7eb" stroke="#9ca3af" stroke-width="4"/>' +
  '<path d="M4 32h56" stroke="#9ca3af" stroke-width="4"/>' +
  '<circle cx="32" cy="32" r="9" fill="#f9fafb" stroke="#9ca3af" stroke-width="4"/></svg>',
)

/**
 * <img onError> helper: moves the image to the next URL in its fallback chain,
 * then to POKEMON_PLACEHOLDER_SRC once every URL has failed (returns false then).
 */
export const advancePokemonImage = (img: HTMLImageElement, pokemonId: string, pokemonName?: string): boolean => {
  const chain = getPokemonImageChain(pokemonId, pokemonName)
  const target = `${pokemonId}|${pokemonName ?? ''}`
  // React may reuse the element for another Pokémon; restart the chain then.
  const step = img.dataset.fallbackFor === target ? Number(img.dataset.fallbackStep) : chain.indexOf(img.src)
  const next = step + 1
  img.dataset.fallbackFor = target
  img.dataset.fallbackStep = String(next)
  if (next >= chain.length) {
    if (img.src !== POKEMON_PLACEHOLDER_SRC) img.src = POKEMON_PLACEHOLDER_SRC
    return false
  }
  img.src = chain[next]
  return true
}

// Utility to check if image URL is valid
export const checkImageUrl = async (url: string): Promise<boolean> => {
  try {
    const response = await fetch(url, { method: 'HEAD' })
    return response.ok
  } catch {
    return false
  }
}

export const filterPokemonByType = (pokemon: Pokemon[], type: string): Pokemon[] => {
  return pokemon.filter(p =>
    p.types.some(t => t.name.toLowerCase() === type.toLowerCase())
  )
}

export const filterPokemonByStats = (
  pokemon: Pokemon[],
  minStat: number,
  statType: keyof Pokemon['stats']
): Pokemon[] => {
  return pokemon.filter(p => p.stats[statType] >= minStat)
}

export const sortPokemonByName = (pokemon: Pokemon[]): Pokemon[] => {
  return [...pokemon].sort((a, b) => a.name.localeCompare(b.name))
}

export const sortPokemonByCost = (pokemon: Pokemon[]): Pokemon[] => {
  return [...pokemon].sort((a, b) => b.cost - a.cost)
}

export const sortPokemonByStatTotal = (pokemon: Pokemon[]): Pokemon[] => {
  return [...pokemon].sort((a, b) => b.stats.total - a.stats.total)
}

// Legacy support for Regulation H (now handled by format system)
// This comprehensive list includes ALL Pokemon banned in VGC 2024 Regulation H
export const REGULATION_H_BANNED_POKEMON = [
  // ALL Paradox Pokemon (Ancient and Future forms)
  'great-tusk', 'scream-tail', 'brute-bonnet', 'flutter-mane', 'slither-wing',
  'sandy-shocks', 'iron-treads', 'iron-bundle', 'iron-hands', 'iron-jugulis',
  'iron-moth', 'iron-thorns', 'roaring-moon', 'iron-valiant', 'walking-wake',
  'iron-leaves', 'gouging-fire', 'raging-bolt', 'iron-boulder', 'iron-crown',

  // Generation 9 Legendary Pokemon
  'koraidon', 'miraidon', 'wo-chien', 'chien-pao', 'ting-lu', 'chi-yu',
  'okidogi', 'munkidori', 'fezandipiti', 'ogerpon', 'ogerpon-wellspring',
  'ogerpon-hearthflame', 'ogerpon-cornerstone', 'terapagos', 'terapagos-terastal', 'terapagos-stellar',

  // Generation 9 Mythical Pokemon
  'pecharunt',

  // ALL Legendary Pokemon from previous generations (transferable via HOME)
  'mewtwo', 'mew', 'lugia', 'ho-oh', 'celebi', 'kyogre', 'groudon', 'rayquaza',
  'jirachi', 'deoxys', 'deoxys-attack', 'deoxys-defense', 'deoxys-speed',
  'dialga', 'dialga-origin', 'palkia', 'palkia-origin', 'heatran', 'regigigas',
  'giratina', 'giratina-origin', 'cresselia', 'phione', 'manaphy', 'darkrai',
  'shaymin', 'shaymin-sky', 'arceus', 'victini', 'cobalion', 'terrakion', 'virizion',
  'tornadus', 'tornadus-therian', 'thundurus', 'thundurus-therian', 'reshiram', 'zekrom',
  'landorus', 'landorus-therian', 'kyurem', 'kyurem-black', 'kyurem-white',
  'keldeo', 'keldeo-resolute', 'meloetta', 'meloetta-pirouette', 'genesect',
  'xerneas', 'yveltal', 'zygarde', 'zygarde-10', 'zygarde-complete',
  'diancie', 'diancie-mega', 'hoopa', 'hoopa-unbound', 'volcanion',
  'cosmog', 'cosmoem', 'solgaleo', 'lunala', 'necrozma', 'necrozma-dusk-mane',
  'necrozma-dawn-wings', 'necrozma-ultra', 'magearna', 'marshadow', 'zeraora',
  'meltan', 'melmetal', 'zacian', 'zacian-crowned', 'zamazenta', 'zamazenta-crowned',
  'eternatus', 'eternatus-eternamax', 'kubfu', 'urshifu', 'urshifu-rapid-strike',
  'regieleki', 'regidrago', 'glastrier', 'spectrier', 'calyrex', 'calyrex-ice', 'calyrex-shadow',

  // Galarian Birds (Legendary forms)
  'articuno-galar', 'zapdos-galar', 'moltres-galar'
]

// @deprecated Use format system instead
export const isRegulationHLegal = (pokemonName: string): boolean => {
  const name = pokemonName.toLowerCase().replace(/[^a-z-]/g, '')
  return !REGULATION_H_BANNED_POKEMON.includes(name)
}

// @deprecated Use format-specific cost calculation instead
export const getDefaultPokemonTier = (pokemon: Pokemon): number => {
  const total = pokemon.stats.total

  // Tier system based on base stat total
  if (total >= 600) return 30    // Pseudo-legendaries
  if (total >= 550) return 25    // Very strong
  if (total >= 500) return 20    // Strong
  if (total >= 450) return 15    // Above average
  if (total >= 400) return 10    // Average
  if (total >= 350) return 8     // Below average
  if (total >= 300) return 5     // Weak
  return 3                       // Very weak
}

// Get CSS class for Pokemon type-based card styling
export const getPokemonCardClass = (pokemon: Pokemon): string => {
  const primaryType = pokemon.types[0]?.name?.toLowerCase()
  return `pokemon-card-${primaryType}`
}

// Get rarity class based on Pokemon cost/tier
export const getPokemonRarityClass = (cost: number): string => {
  if (cost >= 25) return 'holographic'
  if (cost >= 20) return 'shimmer'
  return ''
}

// Check if Pokemon is "shiny" (rare/special)
export const isPokemonShiny = (pokemon: Pokemon): boolean => {
  return pokemon.cost >= 25 || pokemon.stats.total >= 600
}

/**
 * Generate a Pokemon Showdown compatible paste for a team.
 * Since we only have Pokemon names from the draft (not full sets),
 * we export the names in Showdown paste format so users can import
 * and then customize their movesets in Showdown.
 */
export const generateShowdownPaste = (team: {
  pokemonNames: string[]
  teamName?: string
}): string => {
  const lines: string[] = []
  if (team.teamName) {
    lines.push(`=== ${team.teamName} ===`)
    lines.push('')
  }
  for (const name of team.pokemonNames) {
    // Format name for Showdown (capitalize properly)
    const formattedName = formatPokemonName(name)
    lines.push(formattedName)
    lines.push('Ability: ')
    lines.push('EVs: 252 HP / 252 Atk / 4 Spe')
    lines.push('Adamant Nature')
    lines.push('- ')
    lines.push('')
  }
  return lines.join('\n')
}
