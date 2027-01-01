import { normalizePokemonName } from '@/lib/pokemon-key'
import { formatPokemonName } from '@/utils/pokemon'

/**
 * One key per Pokemon however it is written: "Mega Charizard X", "Charizard-Mega-X",
 * "charizard-mega-x" and "Charizard Mega X" match, as do "Hisuian Zoroark" / "Zoroark-Hisui",
 * "Mimikyu" / "mimikyu-disguised" and "Indeedee-F" / "Indeedee-Female". Built from the app's
 * display name (formatPokemonName) and the CSV pool key (normalizePokemonName).
 */
export const ruleNameKey = (name: string): string =>
  normalizePokemonName(formatPokemonName(name.trim().replace(/\s+/g, '-')))

/** Moves, abilities, items and types: letters and digits only ("U-turn" = "uturn", "Quick Claw" = "quickclaw"). */
export const ruleValueKey = (value: string): string =>
  value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '')

/** True when `name` is one of `names` under ruleNameKey. */
export const nameListed = (names: readonly string[], name: string): boolean => {
  const key = ruleNameKey(name)
  return names.some(n => ruleNameKey(n) === key)
}
