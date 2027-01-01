// Keys saved before accents were stripped: the old normaliser dropped "é", so
// "Flabébé" was stored as "flabb". Map them so saved custom formats still match.
const LEGACY_KEYS: Record<string, string> = { flabb: 'flabebe' }

/**
 * Normalizes Pokemon names for consistent matching
 * - Strips accents ("Flabébé" -> "flabebe") and converts to lowercase
 * - Removes spaces, hyphens, special characters
 * - Handles common variations (e.g., "Mr. Mime" -> "mrmime")
 * Output is [a-z0-9] only, so the SQL normaliser in make_draft_pick leaves it unchanged.
 */
export function normalizePokemonName(name: string): string {
  const key = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
    .replace(/♀/g, 'f')
    .replace(/♂/g, 'm')
    .replace(/[^a-z0-9]+/g, '')
  return LEGACY_KEYS[key] ?? key
}
