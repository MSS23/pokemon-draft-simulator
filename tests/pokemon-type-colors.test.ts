import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { INK, panelColors, panelTextColor, tonalShade } from '@/lib/pokemon-type-colors'
import { TYPE_COLORS } from '@/utils/pokemon'
import { contrastRatio } from '@/utils/team-colors'

const types = Object.keys(TYPE_COLORS)
const css = readFileSync(path.join(__dirname, '..', 'src/app/globals.css'), 'utf8')

function hslToRgb(h: number, s: number, l: number): number[] {
  const a = (s / 100) * Math.min(l / 100, 1 - l / 100)
  return [0, 8, 4].map(n => {
    const k = (n + h / 30) % 12
    return Math.round(255 * (l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))))
  })
}

it('covers the 18 types', () => expect(types).toHaveLength(18))

describe.each(types)('%s', type => {
  it('has text that reads at 4.5:1 or better on its panel and on both bands', () => {
    expect(contrastRatio(TYPE_COLORS[type], panelTextColor(TYPE_COLORS[type]))).toBeGreaterThanOrEqual(4.5)
    // The name sits on the lower band.
    const { lower, text } = panelColors([type])
    expect(contrastRatio(lower, text)).toBeGreaterThanOrEqual(4.5)
  })

  it('has one CSS token with the same colour in both themes', () => {
    const tokens = [...css.matchAll(new RegExp(`--type-${type}:\\s*([\\d.]+)\\s+([\\d.]+)%\\s+([\\d.]+)%`, 'g'))]
    expect(tokens).toHaveLength(1)
    const rgb = hslToRgb(...(tokens[0].slice(1).map(Number) as [number, number, number]))
    const want = [1, 3, 5].map(i => parseInt(TYPE_COLORS[type].slice(i, i + 2), 16))
    rgb.forEach((v, i) => expect(Math.abs(v - want[i])).toBeLessThanOrEqual(1))
  })
})

it('splits two types with the first on top, and shades a single type', () => {
  expect(panelColors(['fire', 'flying'])).toMatchObject({ upper: TYPE_COLORS.fire, lower: TYPE_COLORS.flying })
  expect(panelColors(['water'])).toMatchObject({ upper: tonalShade(TYPE_COLORS.water), lower: TYPE_COLORS.water })
  expect(tonalShade(TYPE_COLORS.water)).not.toBe(TYPE_COLORS.water)
})

it('gives an unknown or missing type a neutral panel that still reads', () => {
  for (const { lower, text } of [panelColors(undefined), panelColors([]), panelColors(['shadow'])]) expect(contrastRatio(lower, text)).toBeGreaterThanOrEqual(4.5)
  expect(INK).toMatch(/^#[0-9a-f]{6}$/i)
})
