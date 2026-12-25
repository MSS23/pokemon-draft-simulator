import { describe, expect, it } from 'vitest'
import { formatSpread, parsePokePaste, teamToPokePaste, toPokePaste } from '@/lib/pokepaste-parser'

describe('PokePaste Stat Points', () => {
  it.each(['SPs', 'SP'])('reads %s and round-trips its unit without rescaling the spread', label => {
    const [set] = parsePokePaste(`Garchomp\n${label}: 32 Atk / 2 SpD / 32 Spe\nIVs: 0 SpA\n- Protect`)
    expect(set.statSystem).toBe('sp')
    expect(set.evs).toEqual({ atk: 32, spd: 2, spe: 32 })
    expect(set.ivs).toEqual({ spa: 0 })
    expect(formatSpread(set)).toBe('SPs: 32 Atk / 2 SpD / 32 Spe')
    const paste = toPokePaste(set)
    expect(paste).toContain(formatSpread(set))
    expect(parsePokePaste(paste)).toEqual([set])
  })

  it('keeps a small legacy EV spread unmarked beside an explicit zero-SP set', () => {
    const team = parsePokePaste('Incineroar\nEVs: 4 Atk\n\nDondozo\nSP: 0 Spe')
    expect(team[0]).not.toHaveProperty('statSystem')
    expect(formatSpread(team[0])).toBe('EVs: 4 Atk')
    expect(formatSpread(team[1])).toBe('SPs: 0 Spe')
    expect(parsePokePaste(teamToPokePaste(team))).toEqual(team)
  })

  it('does not merge incompatible units if a set contains both spread labels', () => {
    const [set] = parsePokePaste('Garchomp\nEVs: 252 Atk\nSPs: 32 Spe')
    expect(formatSpread(set)).toBe('SPs: 32 Spe')
    const [legacy] = parsePokePaste('Garchomp\nSPs: 32 Spe\nEVs: 252 Atk')
    expect(legacy).not.toHaveProperty('statSystem')
    expect(formatSpread(legacy)).toBe('EVs: 252 Atk')
  })
})
