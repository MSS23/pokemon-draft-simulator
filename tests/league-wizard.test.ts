import { describe, expect, it } from 'vitest'
import { getFormatById, isFormatOffered } from '@/lib/formats'
import { newWizard, readWizard, wizardRequest, wizardRoster, WIZARD_FORMATS } from '@/lib/league-wizard'
import { createDraftRequestSchema } from '@/lib/schemas'

describe('saved wizard state', () => {
  it('comes back exactly as it was saved', () => {
    const state = { ...newWizard(), step: 3 as const, formatId: 'vgc-reg-md', platform: 'switch' as const, draftType: 'auction' as const, teams: 5, roster: 11, budget: 120, timer: 45, leagueName: 'Rage', coachName: 'Ash', teamName: 'Kanto', webhook: 'https://discord.com/api/webhooks/1/x', room: { code: 'ABC123', draftId: 'd1' } }
    expect(readWizard(JSON.stringify(state))).toEqual(state)
  })
  it('never offers a hidden format, nor keeps one saved earlier', () => {
    expect(WIZARD_FORMATS.length).toBeGreaterThan(0)
    expect(WIZARD_FORMATS.every(f => isFormatOffered(f.id))).toBe(true)
    expect(readWizard(JSON.stringify({ formatId: 'gen9-ou' })).formatId).toBe('vgc-reg-md')
  })
  it('starts fresh from nothing or broken JSON', () => {
    for (const raw of [null, '', '{', '"text"', '[]', 'null']) expect(readWizard(raw)).toEqual(newWizard())
  })
  it('keeps a bid timer an auction can use and replaces one it cannot', () => {
    const timer = (draftType: string, seconds: number) => readWizard(JSON.stringify({ draftType, timer: seconds })).timer
    expect([timer('auction', 90), timer('auction', 0), timer('auction', 86400)]).toEqual([90, 60, 60])
    expect([timer('points', 0), timer('points', 86400), timer('points', 90)]).toEqual([0, 86400, 60])
  })
  it('replaces only the fields that are not valid', () => {
    const read = readWizard(JSON.stringify({ step: 9, formatId: 'nope', platform: 'pc', draftType: 'tiered', teams: 400, roster: 40, budget: 'lots', timer: 7, coachName: 'x'.repeat(80), teamName: 5, room: { code: '<b>', draftId: 'd' } }))
    expect(read).toEqual({ ...newWizard(), coachName: 'x'.repeat(50) })
  })
})

describe('create request', () => {
  it('is accepted by the API for every format, with one round robin of weeks', () => {
    for (const { id } of WIZARD_FORMATS) {
      expect(getFormatById(id)).toBeDefined()
      const body = wizardRequest({ ...newWizard(), formatId: id, coachName: ' Ash ', teamName: 'Kanto', platform: 'switch' }, 200)
      expect(createDraftRequestSchema.safeParse(body).success).toBe(true)
      expect(body).toMatchObject({ name: "Ash's League", hostName: 'Ash', isPublic: false, settings: { formatId: id, budgetPerTeam: 200, leagueWeeks: 7, matchPlatform: 'switch', pokemonPerTeam: wizardRoster({ formatId: id, roster: null }) } })
    }
    expect(wizardRequest({ ...newWizard(), roster: 12 }, 100).settings.pokemonPerTeam).toBe(12)
    expect(wizardRequest({ ...newWizard(), teams: 5, leagueName: 'Rage' }, 100)).toMatchObject({ name: 'Rage', settings: { leagueWeeks: 5 } })
  })
  it('drafts 8 a team in doubles and 10 in singles', () => {
    expect(['vgc-reg-md', 'gen9-ou'].map(formatId => wizardRoster({ formatId, roster: null }))).toEqual([8, 10])
  })
})
