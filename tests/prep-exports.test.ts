/**
 * What leaves Matchup Prep: both teams for an outside damage calc, the private Switch
 * Rental Team code check, and the printable team sheet rows.
 */
import { describe, expect, it } from 'vitest'
import { toSpeedMon } from '@/components/league/prep/PrepSpeedTab'
import { getPrepRules } from '@/lib/prep/format-rules'
import { calcHandoffText, teamSheetRows } from '@/lib/prep/exports'
import { emptyBuild, formatRentalCode, parseRentalCode, readBuild } from '@/lib/prep/team-builder'
import { parsePokePaste } from '@/lib/pokepaste-parser'
import type { PrepData, PrepMon } from '@/lib/prep/types'

const VGC = getPrepRules('vgc-reg-h')
const CHAMPIONS = getPrepRules('vgc-reg-md')

const stats = { hp: 95, atk: 115, def: 90, spa: 80, spd: 90, spe: 60 }
const incineroar: PrepMon = {
  pickId: 'm1', pokemonId: '727', name: 'incineroar', types: ['fire', 'dark'], abilities: ['Blaze', 'Intimidate'], stats,
  set: { name: 'Incineroar', item: 'Sitrus Berry', ability: 'Intimidate', nature: 'Careful', evs: { hp: 252, spd: 252 }, ivs: {}, moves: ['Fake Out', 'Knock Off'] },
}
const garchomp: PrepMon = { pickId: 'm2', pokemonId: '445', name: 'garchomp', types: ['dragon', 'ground'], abilities: ['Rough Skin'], stats: { ...stats, spe: 102 } }
// The opponent's own prep must never leak, even if a caller hands over a PrepMon with a set.
const theirSecret: PrepMon = {
  pickId: 't1', pokemonId: '987', name: 'flutter-mane', types: ['ghost', 'fairy'], abilities: ['Protosynthesis'], stats: { ...stats, atk: 55, spa: 135 },
  set: { name: 'Flutter Mane', item: 'Secret Item', ability: 'Protosynthesis', evs: { spa: 252 }, ivs: {}, moves: ['Secret Move'] },
}
const dondozo: PrepMon = { pickId: 't2', pokemonId: '977', name: 'dondozo', types: ['water'], abilities: ['Unaware'], stats }

describe('calcHandoffText', () => {
  it('writes my sets in full and species with level for my Pokemon without one', () => {
    const { mine } = calcHandoffText([incineroar, garchomp], [], {}, VGC)
    const [inc, chomp] = parsePokePaste(mine)
    expect(inc).toMatchObject({ name: 'Incineroar', item: 'Sitrus Berry', ability: 'Intimidate', nature: 'Careful', moves: ['Fake Out', 'Knock Off'], level: 50 })
    expect(inc.evs).toEqual({ hp: 252, spd: 252 })
    expect(chomp).toMatchObject({ name: 'Garchomp', level: 50, moves: [] })
  })

  it('their side is species, level and only my own read, never their set', () => {
    const { theirs, both } = calcHandoffText([incineroar], [theirSecret, dondozo], { t1: { invest: 252, nature: 'plus', item: 'Booster Energy' } }, VGC)
    expect(theirs).not.toContain('Secret')
    const [flutter, zozo] = parsePokePaste(theirs)
    expect(flutter).toMatchObject({ name: 'Flutter-Mane', item: 'Booster Energy', nature: 'Timid', evs: { spe: 252 }, moves: [] })
    expect(zozo).toMatchObject({ name: 'Dondozo', level: 50, moves: [] })
    expect(zozo.item).toBeUndefined()
    expect(parsePokePaste(both).map(s => s.name)).toEqual(['Incineroar', 'Flutter-Mane', 'Dondozo'])
  })

  it('Champions: Showdown EVs by default, Stat Points on request', () => {
    const sp: PrepMon = { ...incineroar, set: { ...incineroar.set!, evs: { hp: 32, spd: 32, spe: 2 } } }
    expect(calcHandoffText([sp], [], {}, CHAMPIONS).mine).toContain('EVs: 252 HP / 252 SpD / 12 Spe')
    expect(calcHandoffText([sp], [], {}, CHAMPIONS, 'sp').mine).toMatch(/SPs?: 32 HP \/ 32 SpD \/ 2 Spe/)
  })
})

describe('Rental Team code', () => {
  it('accepts the code however it is spaced or cased', () => {
    expect(parseRentalCode(' abcd-1234 efgh ')).toEqual({ code: 'ABCD1234EFGH' })
    expect(formatRentalCode('ABCD1234EFGH')).toBe('ABCD 1234 EFGH')
  })

  it('refuses codes that are too short or have symbols', () => {
    expect(parseRentalCode('12AB')).toHaveProperty('error')
    expect(parseRentalCode('ABCD!1234')).toHaveProperty('error')
  })

  it('a stored code survives reading the Build back; a bad one is dropped', () => {
    expect(readBuild({ ...emptyBuild(VGC), rental: 'ABCD1234EFGH' }, VGC).rental).toBe('ABCD1234EFGH')
    expect(readBuild({ ...emptyBuild(VGC), rental: '<script>' }, VGC).rental).toBeUndefined()
  })
})

describe('teamSheetRows', () => {
  const build = {
    ...emptyBuild(VGC),
    chosen: ['m2', 'm1'],
    sets: { m1: { item: 'Safety Goggles', ability: 'Intimidate', nature: 'Adamant', invest: { hp: 252 }, tera: 'Grass', moves: ['fakeout', 'flareblitz'] } },
  }
  const data = { version: 1, moves: { fakeout: { name: 'Fake Out' }, flareblitz: { name: 'Flare Blitz' } }, learnsets: {}, unresolved: [], unknownMoves: [] } as unknown as PrepData

  it('lists the chosen team in bring order with four move slots and the level', () => {
    const rows = teamSheetRows(build, [incineroar, garchomp], data, VGC)
    expect(rows.map(r => r.species)).toEqual(['Garchomp', 'Incineroar'])
    expect(rows[1]).toMatchObject({ item: 'Safety Goggles', ability: 'Intimidate', tera: 'Grass', moves: ['Fake Out', 'Flare Blitz', '', ''], level: 50 })
  })

  it('leaves Tera off in formats without it', () => {
    const rows = teamSheetRows({ ...build, statSystem: 'sp' }, [incineroar, garchomp], null, CHAMPIONS)
    expect(rows[1]).not.toHaveProperty('tera')
  })
})

describe('scouted sets in the calc text', () => {
  const scouted = { t1: { item: 'Choice Specs', ability: 'Protosynthesis', tera: 'Fairy', moves: ['Moonblast', 'Shadow Ball'], seen: { moves: [], abilities: [] } } }

  it('writes only what was revealed, named Scouted, for the Pokemon put in prep', () => {
    const { theirs } = calcHandoffText([], [theirSecret, dondozo], {}, VGC, 'ev', scouted)
    const [flutter, zozo] = parsePokePaste(theirs)
    expect(theirs).toMatch(/^Scouted \(Flutter.Mane\) @ Choice Specs/)
    expect(flutter).toMatchObject({ item: 'Choice Specs', ability: 'Protosynthesis', teraType: 'Fairy', moves: ['Moonblast', 'Shadow Ball'] })
    expect(theirs).not.toContain('Secret')
    expect(theirs).not.toContain('EVs')
    expect(zozo).toMatchObject({ name: 'Dondozo', moves: [] })
    expect(theirs.match(/Scouted/g)).toHaveLength(1)
  })

  it('no stored value can add a line to an exported set', () => {
    const evil = (s: string) => `${s}\r\n- Injected\u2028Ability: Injected`
    const clean = calcHandoffText([], [theirSecret], {}, VGC, 'ev', scouted).theirs
    const { theirs } = calcHandoffText([], [theirSecret], {}, VGC, 'ev', {
      t1: { ...scouted.t1, item: evil('Choice Specs'), ability: evil('Protosynthesis'), tera: evil('Fairy'), moves: [evil('Moonblast'), '- Shadow Ball'] },
    })
    expect(theirs.split(/[\r\n\u2028]/)).toHaveLength(clean.split('\n').length)
    expect(parsePokePaste(theirs)[0].moves).toHaveLength(2)
    expect(theirs).toContain('\n- Shadow Ball')
    const read = calcHandoffText([], [dondozo], { t2: { invest: 0, nature: 'neutral', item: evil('Leftovers') } }, VGC).theirs
    expect(parsePokePaste(read)[0]).toMatchObject({ name: 'Dondozo', moves: [] })
  })

  it('a read with the item left blank keeps the scouted item, as the speed ladder does', () => {
    const read = { t1: { invest: 252, nature: 'plus' as const, item: ' ' } }
    const { theirs } = calcHandoffText([], [theirSecret], read, VGC, 'ev', scouted)
    expect(parsePokePaste(theirs)[0].item).toBe('Choice Specs')
    expect(toSpeedMon('them', read, scouted)({ ...theirSecret, set: undefined }).item).toBe('Choice Specs')
  })

  it('my read wins on item, and Tera stays out of a format without it', () => {
    const read = { t1: { invest: 32, nature: 'plus' as const, item: 'Booster Energy' } }
    const { theirs } = calcHandoffText([], [theirSecret], read, CHAMPIONS, 'ev', scouted)
    expect(theirs).toMatch(/^Scouted \+ my read \(Flutter.Mane\) @ Booster Energy/)
    expect(theirs).not.toContain('Tera Type')
  })
})
