/**
 * Shape of public/data/prep_<hash>.json (Matchup Prep movepools), built by
 * scripts/build-prep-data.ts and loaded with loadPrepData() (src/lib/pokemon-api.ts).
 */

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
  /** App names with no movepool at all. */
  unresolved: string[]
  /** Moves in a movepool that Showdown's move table does not have (dropped). */
  unknownMoves: string[]
}
