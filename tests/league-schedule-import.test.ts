import { describe, it, expect } from 'vitest'
import { parseScheduleImport, planScheduleReplacement, fixtureDate, isValidIsoDate, type ExistingMatch } from '@/lib/league-schedule-import'

const teams = [
  { id: 'ata', name: 'Atlanta Arcanines', abbreviation: 'ATA' },
  { id: 'bos', name: 'Boston Blastoise', abbreviation: 'BOS' },
  { id: 'chi', name: 'Chicago Charizards', abbreviation: 'CHI' },
  { id: 'den', name: 'Denver Dragonites', abbreviation: 'DEN' },
  { id: 'el', name: 'El Paso Eevees', abbreviation: null },
]

describe('parseScheduleImport', () => {
  it('reads week,home,away rows with a header, abbreviations and dates', () => {
    const r = parseScheduleImport('week,home,away,date\n1,ATA,bos\n1;chi;Denver Dragonites\n2\tbos\tCHI\t2027-01-10\n2,den,ata', teams)
    expect(r.errors).toEqual([])
    expect(r.totalWeeks).toBe(2)
    expect(r.fixtures.map(f => [f.week, f.homeTeamId, f.awayTeamId, f.date])).toEqual([
      [1, 'ata', 'bos', null], [1, 'chi', 'den', null], [2, 'bos', 'chi', '2027-01-10'], [2, 'den', 'ata', null],
    ])
  })

  it('reads the sheet layout: Week N then Home v Away or Home,Away', () => {
    const r = parseScheduleImport('Week 1\nATA v BOS\nchi vs. den\n\nWeek 2:\nBOS,CHI\natlanta arcanines vs Denver Dragonites', teams)
    expect(r.errors).toEqual([])
    expect(r.fixtures.map(f => [f.week, f.homeTeamId, f.awayTeamId])).toEqual([
      [1, 'ata', 'bos'], [1, 'chi', 'den'], [2, 'bos', 'chi'], [2, 'ata', 'den'],
    ])
  })

  it('flags a team twice in one week', () => {
    const r = parseScheduleImport('1,ATA,BOS\n1,ATA,CHI', teams)
    expect(r.errors).toHaveLength(1)
    expect(r.errors[0]).toMatchObject({ line: 2 })
    expect(r.errors[0].message).toContain('Atlanta Arcanines already plays in week 1')
  })

  it('flags unknown teams, missing weeks, self-play and bad dates', () => {
    const r = parseScheduleImport('1,ATA,XYZ\n3,BOS,BOS\n3,CHI,DEN,10/01/2027', teams)
    const msgs = r.errors.map(e => e.message)
    expect(msgs).toContain('unknown team "XYZ"')
    expect(msgs).toContain('a team cannot play itself')
    expect(msgs.some(m => m.includes('not YYYY-MM-DD'))).toBe(true)
    expect(r.errors.find(e => e.message.includes('unknown'))?.line).toBe(1)
  })

  it('rejects impossible calendar dates that Date.parse accepts', () => {
    expect(['2027-02-31', '2027-04-31', '2026-02-29', '2027-13-01', '2027-00-10'].filter(isValidIsoDate)).toEqual([])
    expect(['2027-02-28', '2028-02-29', '2027-12-31'].every(isValidIsoDate)).toBe(true)
    const r = parseScheduleImport('1,ATA,BOS,2027-02-31\n1,CHI,DEN,2027-02-28', teams)
    expect(r.errors).toEqual([{ line: 1, message: 'date "2027-02-31" is not YYYY-MM-DD (or not a real date)' }])
    expect(r.fixtures.map(f => f.date)).toEqual(['2027-02-28'])
  })

  it('flags week gaps and fixtures before a week header', () => {
    expect(parseScheduleImport('ATA v BOS', teams).errors[0].message).toContain('before any "Week N"')
    const gap = parseScheduleImport('1,ATA,BOS\n3,CHI,DEN', teams)
    expect(gap.errors.map(e => e.message)).toContain('week 2 has no fixtures (weeks must run 1-3)')
  })

  it('flags an ambiguous name', () => {
    const r = parseScheduleImport('1,X,BOS', [...teams, { id: 'x1', name: 'X' }, { id: 'x2', name: 'Other', abbreviation: 'x' }])
    expect(r.errors[0].message).toContain('more than one team')
  })
})

describe('planScheduleReplacement', () => {
  const m = (id: string, week: number, home: string, away: string, status = 'scheduled'): ExistingMatch =>
    ({ id, weekNumber: week, homeTeamId: home, awayTeamId: away, status, scheduledDate: null })

  it('keeps played matches, keeps identical unplayed rows, replaces the rest', () => {
    const existing = [m('p1', 1, 'ata', 'bos', 'completed'), m('s1', 2, 'bos', 'chi'), m('s2', 2, 'ata', 'den'), m('s3', 1, 'chi', 'den')]
    const { fixtures } = parseScheduleImport('1,BOS,ATA\n1,CHI,DEN\n2,DEN,ATA\n2,BOS,CHI', teams)
    const plan = planScheduleReplacement(existing, fixtures)
    expect(plan.errors).toEqual([])
    expect(plan.alreadyPlayed.map(f => f.homeTeamId)).toEqual(['bos'])
    expect(plan.keep.map(k => k.id).sort()).toEqual(['s1', 's3'])
    expect(plan.insert.map(f => [f.homeTeamId, f.awayTeamId])).toEqual([['den', 'ata']])
    expect(plan.deleteIds).toEqual(['s2'])
  })

  it('refuses to overwrite a played match with different teams', () => {
    const existing = [m('p1', 1, 'ata', 'bos', 'completed'), m('p2', 1, 'chi', 'den', 'in_progress')]
    const { fixtures } = parseScheduleImport('1,ATA,CHI\n1,BOS,DEN', teams)
    const plan = planScheduleReplacement(existing, fixtures, id => id.toUpperCase())
    expect(plan.errors).toHaveLength(2)
    expect(plan.errors[0].message).toBe('week 1: ATA v CHI would replace the played match ATA v BOS')
  })
})

describe('fixtureDate', () => {
  it('uses league start + 7 days per week unless a date is given', () => {
    expect(fixtureDate({ week: 3, date: null }, '2027-01-01T00:00:00.000Z')).toBe('2027-01-15T00:00:00.000Z')
    expect(fixtureDate({ week: 3, date: '2027-02-01' }, '2027-01-01')).toBe('2027-02-01T12:00:00.000Z')
    expect(fixtureDate({ week: 1, date: null }, null)).toBeNull()
  })
})
