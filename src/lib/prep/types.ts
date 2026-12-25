/**
 * Shape of public/data/prep_<hash>.json (Matchup Prep movepools), built by
 * scripts/build-prep-data.ts and loaded with loadPrepData() (src/lib/pokemon-api.ts).
 */

/** One movepool file per source; a format's rules pick which (format-rules.ts). Manifest: prepData[source]. */
export type PrepDataSource = 'champions' | 'gen9' | 'gen6'

/** What an older generation had different from the catalogue (Gen 6 Gengar: Levitate). */
export interface PrepSpeciesOverride {
  stats?: import('@/lib/matchup-calc').BaseStats
  abilities?: string[]
}

export interface PrepMove {
  name: string
  type: string
  /** Physical, Special and Status stay distinct: folding Special into Status broke every special calc in the offline tool. */
  category: 'Physical' | 'Special' | 'Status'
  basePower: number
  /** null = never misses. */
  accuracy: number | null
  priority: number
  /** Hits both foes or every adjacent Pokemon in doubles (spread damage x0.75). */
  spread: boolean
  contact: boolean
  /** [min, max] hits for multi-hit moves. */
  multihit?: [number, number]
  shortDesc: string
}

export interface PrepLearnset {
  /** Where the movepool came from: the Champions mod, or the main learnsets of that generation. */
  from: 'champions' | `gen${number}`
  /** Showdown species id the movepool was read from. */
  sdId: string
  moves: string[]
  /** Set when the form has its own Showdown movepool but only a related form's could be used. */
  approximated?: true
}

export interface PrepData {
  version: 1
  moves: Record<string, PrepMove>
  /** Keyed by the app's catalogue name (pokemon_index key or forms `name`, e.g. "charizard-mega-y"). */
  learnsets: Record<string, PrepLearnset>
  /** Gen 6 only: stats and abilities that differ from the catalogue, by app name. */
  species?: Record<string, PrepSpeciesOverride>
  /** App names with no movepool at all. */
  unresolved: string[]
  /** Moves in a movepool that Showdown's move table does not have (dropped). */
  unknownMoves: string[]
}

/** One rostered Pokemon on the prep page: catalogue data plus the coach's pasted set, if any. */
export interface PrepMon {
  pickId: string
  pokemonId: string
  /** Catalogue name, lower case: the learnsets key ("charizard-mega-y"). */
  name: string
  types: string[]
  stats: import('@/lib/matchup-calc').BaseStats | null
  /** Display names ("Sand Stream"). */
  abilities: string[]
  set?: import('@/lib/pokepaste-parser').PokemonSet
  /** The set comes from the Build tab (wins over a pasted set); the tabs tag it "From your Build". */
  fromBuild?: true
  buildSpreadInvalid?: true
}
