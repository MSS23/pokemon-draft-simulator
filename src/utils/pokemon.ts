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

// PokeAPI names the default form of these species ("mimikyu-disguised"); players just say the species.
const DEFAULT_FORM_SPECIES: Record<string, string> = Object.fromEntries(
  [
    'mimikyu-disguised', 'toxtricity-amped', 'gourgeist-average', 'pumpkaboo-average', 'morpeko-full-belly',
    'palafin-zero', 'tatsugiri-curly', 'squawkabilly-green-plumage', 'maushold-family-of-four', 'lycanroc-midday',
    'eiscue-ice', 'wishiwashi-solo', 'minior-red-meteor', 'dudunsparce-two-segment', 'basculin-red-striped',
    'oricorio-baile', 'wormadam-plant', 'shaymin-land', 'keldeo-ordinary', 'meloetta-aria', 'deoxys-normal',
    'giratina-altered', 'zygarde-50', 'urshifu-single-strike', 'enamorus-incarnate', 'landorus-incarnate',
    'thundurus-incarnate', 'tornadus-incarnate',
  ].map((slug) => [slug, slug.split('-')[0]]),
)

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
  const raw = name.trim().toLowerCase()
  const slug = DEFAULT_FORM_SPECIES[raw] ?? raw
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

// PokeAPI names whose Showdown sprite id is not the mechanical conversion:
// PokeAPI suffixes the default form ("mimikyu-disguised"), Showdown does not.
// Every value was checked against play.pokemonshowdown.com/sprites/ani on
// 2026-12-11; recheck with scripts/check-sprites.ts when the dex files change.
const SHOWDOWN_SPRITE_NAMES: Record<string, string> = {
  'aegislash-shield': 'aegislash', 'basculegion-male': 'basculegion', 'basculegion-female': 'basculegion-f',
  'basculin-red-striped': 'basculin', 'darmanitan-standard': 'darmanitan', 'darmanitan-galar-standard': 'darmanitan-galar',
  'deoxys-normal': 'deoxys', 'dudunsparce-two-segment': 'dudunsparce', 'eiscue-ice': 'eiscue',
  'enamorus-incarnate': 'enamorus', 'giratina-altered': 'giratina', 'gourgeist-average': 'gourgeist',
  'greninja-battle-bond': 'greninja', 'indeedee-male': 'indeedee', 'indeedee-female': 'indeedee-f',
  'keldeo-ordinary': 'keldeo', 'landorus-incarnate': 'landorus', 'lycanroc-midday': 'lycanroc',
  'maushold-family-of-four': 'maushold-four', 'meloetta-aria': 'meloetta', 'meowstic-male': 'meowstic',
  'meowstic-female': 'meowstic-f', 'mimikyu-disguised': 'mimikyu', 'minior-red-meteor': 'minior-meteor',
  'minior-red': 'minior', 'morpeko-full-belly': 'morpeko', 'oinkologne-male': 'oinkologne',
  'oinkologne-female': 'oinkologne-f', 'oricorio-baile': 'oricorio', 'palafin-zero': 'palafin',
  'pumpkaboo-average': 'pumpkaboo', 'rockruff-own-tempo': 'rockruff', 'shaymin-land': 'shaymin',
  'squawkabilly-green-plumage': 'squawkabilly', 'squawkabilly-blue-plumage': 'squawkabilly-blue',
  'squawkabilly-white-plumage': 'squawkabilly-white', 'squawkabilly-yellow-plumage': 'squawkabilly-yellow',
  'tatsugiri-curly': 'tatsugiri', 'thundurus-incarnate': 'thundurus', 'tornadus-incarnate': 'tornadus',
  'toxtricity-amped': 'toxtricity', 'urshifu-single-strike': 'urshifu', 'wishiwashi-solo': 'wishiwashi',
  'wormadam-plant': 'wormadam', 'zygarde-50': 'zygarde', 'zygarde-10-power-construct': 'zygarde-10',
  'zygarde-50-power-construct': 'zygarde', 'tauros-paldea-combat-breed': 'tauros-paldeacombat',
  'tauros-paldea-blaze-breed': 'tauros-paldeablaze', 'tauros-paldea-aqua-breed': 'tauros-paldeaaqua',
  'necrozma-dawn': 'necrozma-dawnwings', 'necrozma-dusk': 'necrozma-duskmane',
}

/**
 * Ids (dex number, or PokeAPI id for forms) with no animated gif on Showdown
 * or in the PokeAPI sprite repo: late Gen 9 species and the Champions Megas.
 * Their image chain starts at official artwork so no request 404s. Measured
 * with scripts/check-sprites.ts on 2026-12-11.
 */
export const NO_GIF_IDS: ReadonlySet<number> = new Set([
  990, 991, 992, 993, 994, 995, 1006, 1008, 1010, 1017, 1022, 1023, 1024, 1025,
  10273, 10274, 10275, 10276, 10277, 10301, 10307, 10309, 10310, 10311, 10312,
  10314, 10316, 10317, 10319, 10322, 10323, 10324, 10325, 10326,
])
/** No Showdown gif, but the PokeAPI gif exists (Dialga and Palkia Origin). */
const NO_SHOWDOWN_GIF_IDS: ReadonlySet<number> = new Set([10245, 10246])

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
  if (SHOWDOWN_SPRITE_NAMES[name]) return SHOWDOWN_SPRITE_NAMES[name]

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
/** The first image worth requesting: chain[0] of getPokemonImageChain. */
export const getPokemonAnimatedUrl = (pokemonId: string, pokemonName?: string): string =>
  getPokemonImageChain(pokemonId, pokemonName)[0]
    ?? `https://play.pokemonshowdown.com/sprites/ani/${pokemonName ? toShowdownName(pokemonName) : pokemonId}.gif`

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
 * Showdown gif by name -> PokeAPI showdown gif (both skipped for NO_GIF_IDS,
 * so chain[0] always exists) -> official artwork -> static
 * sprite -> base species Showdown gif -> Showdown dex png. Some Champions Megas
 * have no gif at all, so artwork and the base species keep them from breaking.
 */
export const getPokemonImageChain = (pokemonId: string, pokemonName?: string): string[] => {
  const chain: string[] = []
  const hasId = /^\d+$/.test(pokemonId) && Number(pokemonId) > 0
  const showdownName = pokemonName ? toShowdownName(pokemonName) : ''
  const id = hasId ? Number(pokemonId) : 0
  const noGif = NO_GIF_IDS.has(id)
  if (showdownName && !noGif && !NO_SHOWDOWN_GIF_IDS.has(id)) {
    chain.push(`https://play.pokemonshowdown.com/sprites/ani/${showdownName}.gif`)
  }
  if (hasId) {
    if (!noGif) chain.push(getPokemonAnimatedBackupUrl(pokemonId))
    chain.push(getOfficialArtworkUrl(pokemonId), getPokemonSpriteUrl(pokemonId))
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
