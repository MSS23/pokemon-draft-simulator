import { describe, it, expect } from 'vitest'
import { sqlPickKey, pickNameFromSlug, canonicalCustomPool } from '@/lib/custom-pool-keys'

describe('sqlPickKey (mirror of the SQL normaliser)', () => {
  it('drops accented letters instead of stripping accents, like the SQL regexp', () => {
    expect(sqlPickKey('Flabébé')).toBe('flabb')
    expect(sqlPickKey('Flabebe')).toBe('flabebe')
  })

  it('maps gender symbols before lowercasing', () => {
    expect(sqlPickKey('Nidoran♀')).toBe('nidoranf')
    expect(sqlPickKey('Nidoran♂')).toBe('nidoranm')
    expect(sqlPickKey('Nidoran-F')).toBe('nidoranf')
  })

  it('removes punctuation and spaces', () => {
    expect(sqlPickKey('Mr. Mime')).toBe('mrmime')
    expect(sqlPickKey("Farfetch'd")).toBe('farfetchd')
    expect(sqlPickKey('Chi-Yu')).toBe('chiyu')
  })
})

describe('canonicalCustomPool', () => {
  const catalogue = new Map<string, { id: string; name: string }>()
  for (const [id, name] of [['25', 'pikachu'], ['669', 'flabebe'], ['29', 'nidoran-f'], ['10035', 'charizard-mega-y']] as const) {
    catalogue.set(name.replace(/-/g, ''), { id, name })
    catalogue.set(id, { id, name })
  }
  const lookup = (key: string) => catalogue.get(key)

  it('keeps keys whose SQL key matches the pick name, with the pick id and name', () => {
    expect(canonicalCustomPool({ 'Nidoran♀': 2, 'Charizard-Mega-Y': 9 }, lookup)).toEqual([
      { key: 'Nidoran♀', id: '29', name: 'Nidoran-F', cost: 2 },
      { key: 'Charizard-Mega-Y', id: '10035', name: 'Charizard-Mega-Y', cost: 9 },
    ])
  })

  it('drops numeric keys, legacy aliases and unknown names', () => {
    // "flabb" is the legacy key normalizePokemonName maps to flabebe; SQL cannot match it.
    expect(canonicalCustomPool({ '25': 1, flabb: 1, 'Flabébé': 1, nope: 1 }, lookup)).toEqual([])
  })

  it('counts duplicate keys once, keeping the first in jsonb key order', () => {
    expect(canonicalCustomPool({ pikachu: 4, Pikachu: 3 }, lookup)).toEqual([
      { key: 'Pikachu', id: '25', name: 'Pikachu', cost: 3 },
    ])
  })

  it('pickNameFromSlug title-cases each hyphen part', () => {
    expect(pickNameFromSlug('chi-yu')).toBe('Chi-Yu')
  })
})
