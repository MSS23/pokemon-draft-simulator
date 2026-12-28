/** Formats, pool shape and Showdown export for 1v1 Picks & Bans (client and server). */
import { POKEMON_FORMATS } from '@/lib/formats'
import { formatPokemonName } from '@/utils/pokemon'
import type { MockPokemon } from '@/lib/mock-draft/engine'
import type { Pokemon } from '@/types'

/** Every VGC / Champions regulation DraftPokemon lists: Champions first, newest first. */
export const PB_FORMATS = POKEMON_FORMATS
  .filter((f) => f.category === 'vgc')
  .sort((a, b) => Number(b.id.startsWith('vgc-reg-m')) - Number(a.id.startsWith('vgc-reg-m')) || b.id.localeCompare(a.id))

export const isPbFormat = (formatId: string): boolean => PB_FORMATS.some((f) => f.id === formatId)

export const PB_NAME_MAX = 24
/** Request header that carries a room seat token (never in the URL). */
export const PB_TOKEN_HEADER = 'x-pb-token'

/** fetchPokemonForFormat output in the shape the mock draft bot scores. */
export const toPbPool = (pokemon: Pokemon[]): MockPokemon[] =>
  pokemon.map((p) => ({
    id: p.id, name: p.name, types: p.types.map((t) => t.name), cost: p.cost, bst: p.stats?.total ?? 0,
    speed: p.stats?.speed, abilities: p.abilities ?? [],
    attack: p.stats?.attack, specialAttack: p.stats?.specialAttack,
    bulk: p.stats && p.stats.hp + p.stats.defense + p.stats.specialDefense,
  }))

/** Species-only Showdown paste: one species line per Pokemon, blank line between. The pool holds species, never forms. */
export const showdownPaste = (names: string[]): string => names.map(formatPokemonName).join('\n\n') + '\n'
