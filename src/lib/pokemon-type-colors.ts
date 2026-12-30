/** Colours for the slanted two-tone type panels. Pure; the base colours are TYPE_COLORS (src/utils/pokemon.ts). */
import { getTypeColor } from '@/utils/pokemon'
import { contrastRatio } from '@/utils/team-colors'

export const INK = '#161B2E'
const WHITE = '#ffffff'
/** Shown until the types are known, so the panel never changes size. */
const UNKNOWN = { upper: '#5B6478', lower: '#454D61' }

/** White or navy ink, whichever reads better on a #rrggbb colour. At least 4.5:1 on all 18 type colours. */
export const panelTextColor = (hex: string): string =>
  contrastRatio(hex, WHITE) >= contrastRatio(hex, INK) ? WHITE : INK

/** A darker second tone of one colour, for Pokemon with a single type. */
export function tonalShade(hex: string, amount = 0.28): string {
  const channel = (h: string, i: number) => parseInt(h.slice(i, i + 2), 16)
  return '#' + [1, 3, 5]
    .map(i => Math.round(channel(hex, i) * (1 - amount) + channel(INK, i) * amount).toString(16).padStart(2, '0'))
    .join('')
}

export interface PanelColors { upper: string; lower: string; text: string }

/** Type 1 above the diagonal, type 2 below it. The text sits on the lower band, so its colour follows that one. */
export function panelColors(types: readonly string[] = []): PanelColors {
  if (!types.length) return { ...UNKNOWN, text: panelTextColor(UNKNOWN.lower) }
  const first = getTypeColor(types[0])
  const lower = types[1] ? getTypeColor(types[1]) : first
  return { upper: types[1] ? first : tonalShade(first), lower, text: panelTextColor(lower) }
}
