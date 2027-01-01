import { describe, it, expect } from 'vitest'
import { readLeagueRules, teraCaptainRulesSchema } from '@/lib/league-rules/schema'
import { canReplaceCaptain, captainIneligibleReason, captainsHeadline, captainWindow, checkCaptainChange, checkCaptains } from '@/lib/league-rules/tera-captains'
import { setViolations } from '@/lib/league-rules/legality'

// Smogon DCL style: two captains, 25 points or less combined; Terapagos may not be a captain.
const rules = teraCaptainRulesSchema.parse({ enabled: true, ineligiblePokemon: ['Terapagos'], teraBannedTypes: ['Stellar'] })
const roster = [
  { id: 'p1', name: 'Garchomp', cost: 15 },
  { id: 'p2', name: 'Rotom-Wash', cost: 8 },
  { id: 'p3', name: 'Incineroar', cost: 12 },
  { id: 'p4', name: 'Terapagos', cost: 4 },
]

describe('readLeagueRules', () => {
  it('turns every rule off when the keys are absent (existing drafts)', () => {
    for (const settings of [undefined, null, {}, { formatId: 'vgc-reg-md', timeLimit: 60 }]) {
      const read = readLeagueRules(settings)
      expect(read.teraCaptains.enabled).toBe(false)
      expect(read.formePricing.mode).toBe('shared')
      expect(read.complexBans).toEqual([])
      expect(read.teraCaptainDeclarations).toEqual({})
    }
  })

  it('treats malformed rules as off instead of throwing', () => {
    const read = readLeagueRules({
      teraCaptains: { enabled: 'yes' },
      formePricing: { mode: 'weird' },
      complexBans: [{ scope: 'all' }],
      teraCaptainDeclarations: { t1: { pickIds: 'p1' }, t2: { pickIds: ['p1'], declaredAt: '2026-12-27T10:00:00Z' } },
    })
    expect(read.teraCaptains.enabled).toBe(false)
    expect(read.formePricing.mode).toBe('shared')
    expect(read.complexBans).toEqual([])
    expect(Object.keys(read.teraCaptainDeclarations)).toEqual(['t2'])
  })

  it('fills the spec defaults: 2 captains, 25 points combined', () => {
    const read = readLeagueRules({ teraCaptains: { enabled: true } }).teraCaptains
    expect(read).toMatchObject({ enabled: true, captainsPerTeam: 2, maxCombinedPoints: 25, maxPointsEach: null })
  })
})

describe('checkCaptains', () => {
  it('accepts two captains within the combined cap', () => {
    expect(checkCaptains(rules, roster, ['p1', 'p2'])).toEqual({ total: 23, errors: [] })
  })

  it('rejects a pair over 25 points combined', () => {
    const { total, errors } = checkCaptains(rules, roster, ['p1', 'p3'])
    expect(total).toBe(27)
    expect(errors).toContain('Your captains cost 27 pts together; the cap is 25.')
  })

  it('rejects the wrong count', () => {
    expect(checkCaptains(rules, roster, ['p2']).errors).toContain('Choose 2 Tera Captains (1 chosen).')
    expect(checkCaptains(rules, roster, ['p1', 'p2', 'p3']).errors).toContain('Choose 2 Tera Captains (3 chosen).')
  })

  it('rejects an ineligible Pokemon with the reason', () => {
    expect(checkCaptains(rules, roster, ['p2', 'p4']).errors).toEqual(['Terapagos may not be a Tera Captain.'])
  })

  it('rejects picks that are not on the roster and duplicates', () => {
    expect(checkCaptains(rules, roster, ['p1', 'someone-elses-pick']).errors).toContain('Choose captains from your own roster.')
    expect(checkCaptains(rules, roster, ['p2', 'p2']).errors).toContain('Choose each Pokémon once.')
  })

  it('applies a per-captain cap', () => {
    const each = { ...rules, maxCombinedPoints: null, maxPointsEach: 10 }
    expect(captainIneligibleReason(each, roster[0])).toBe('Garchomp costs 15 pts; a captain may cost 10 or less.')
    expect(captainIneligibleReason(each, roster[1])).toBeNull()
  })

  it('says the rule is off when it is off', () => {
    expect(checkCaptains(readLeagueRules({}).teraCaptains, roster, ['p1', 'p2']).errors).toEqual(['Tera Captains are off in this league.'])
  })

  it('writes the banner headline from the rules', () => {
    expect(captainsHeadline(rules)).toBe('Declare your 2 Tera Captains (25 pts or less combined)')
  })
})

describe('Tera legality in sets', () => {
  const league = readLeagueRules({ teraCaptains: rules })
  const set = { species: 'Garchomp', moves: ['Earthquake'], teraType: 'Fire' }

  it('lets a declared captain Terastallize', () => {
    expect(setViolations(league, set, true)).toEqual([])
  })

  it('flags a non-captain that Terastallizes', () => {
    expect(setViolations(league, set, false)).toEqual(['Garchomp is not a declared Tera Captain, so it may not Terastallize.'])
  })

  it('flags a banned Tera type even on a captain', () => {
    expect(setViolations(league, { ...set, teraType: 'Stellar' }, true)).toEqual(['Tera Stellar is banned in this league.'])
  })

  it('ignores Tera when the rule is off or the set has no Tera type', () => {
    expect(setViolations(readLeagueRules({}), set, false)).toEqual([])
    expect(setViolations(league, { ...set, teraType: '' }, false)).toEqual([])
  })
})

describe('captains after the deadline', () => {
  const late = { ...rules, declarationDeadline: '2026-12-01T00:00:00Z' }
  const now = Date.parse('2026-12-02T00:00:00Z')

  it('opens only the slots of captains that left', () => {
    expect(captainWindow(late, roster, ['p1', 'gone'], Date.parse('2026-11-30T00:00:00Z')).state).toBe('open')
    expect(captainWindow(late, roster, ['p1', 'gone'], now)).toEqual({ state: 'replace', kept: ['p1'], departed: ['gone'], slots: 1 })
    expect(captainWindow(late, roster, ['p1', 'p2'], now).state).toBe('closed')
    expect(captainWindow(late, roster, [], now).state).toBe('closed')
    expect(captainWindow(late, [], ['p1', 'p2'], now).state).toBe('closed')
  })

  it('follows a captain count the commissioner changed after the declaration', () => {
    expect(captainWindow({ ...late, captainsPerTeam: 1 }, roster, ['p1', 'gone'], now).state).toBe('closed')
    expect(captainWindow({ ...late, captainsPerTeam: 3 }, roster, ['p1', 'gone'], now).slots).toBe(1)
  })

  it('can fill two slots one at a time, and the second stays open', () => {
    const first = checkCaptainChange(late, roster, ['gone1', 'gone2'], ['p1'], now)
    expect(first).toMatchObject({ errors: [], pickIds: ['p1', 'gone1'] })
    expect(captainWindow(late, roster, first.pickIds, now)).toMatchObject({ state: 'replace', kept: ['p1'], slots: 1 })
    expect(checkCaptainChange(late, roster, ['gone1', 'gone2'], ['p1', 'p2'], now)).toMatchObject({ errors: [], pickIds: ['p1', 'p2'] })
  })

  it('says when nobody fits next to the captains that stay', () => {
    expect(canReplaceCaptain(late, roster, ['p1'])).toBe(true)
    expect(canReplaceCaptain({ ...late, maxCombinedPoints: 20 }, roster, ['p1'])).toBe(false)
  })
})
