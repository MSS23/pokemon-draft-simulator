import { describe, expect, it } from 'vitest'
import {
  applyReschedule, openProposal, readReschedule, rescheduleOptions, RESCHEDULE_ERRORS,
  type RescheduleContext, type RescheduleState,
} from '@/lib/match-reschedule'

const now = Date.parse('2026-12-27T12:00:00Z')
const ctx = (userId: string | null, over: Partial<RescheduleContext> = {}): RescheduleContext => ({
  userId, homeTeamId: 'home', awayTeamId: 'away', homeOwnerId: 'ash', awayOwnerId: 'misty', commissionerId: 'oak', matchStatus: 'scheduled', now, ...over,
})
let n = 0
const id = () => `p${++n}`
const empty: RescheduleState = { proposals: [] }
const times = ['2027-01-02T20:00:00Z', '2027-01-03T18:00:00Z']

function propose(by = 'ash', t = times): RescheduleState {
  const r = applyReschedule(empty, { kind: 'propose', times: t }, ctx(by), id)
  if (!r.ok) throw new Error(r.error)
  return r.state
}

describe('reschedule proposals', () => {
  it('lets a coach propose up to 3 future times', () => {
    const state = propose()
    const open = openProposal(state)!
    expect(open).toMatchObject({ byTeamId: 'home', byUserId: 'ash', status: 'proposed', times: ['2027-01-02T20:00:00.000Z', '2027-01-03T18:00:00.000Z'] })
    const four = ['2027-01-02T20:00:00Z', '2027-01-03T20:00:00Z', '2027-01-04T20:00:00Z', '2027-01-05T20:00:00Z']
    expect(applyReschedule(empty, { kind: 'propose', times: four }, ctx('ash'), id)).toEqual({ ok: false, error: RESCHEDULE_ERRORS.count })
    expect(applyReschedule(empty, { kind: 'propose', times: [] }, ctx('ash'), id)).toEqual({ ok: false, error: RESCHEDULE_ERRORS.count })
    expect(applyReschedule(empty, { kind: 'propose', times: ['2026-12-01T20:00:00Z'] }, ctx('ash'), id)).toEqual({ ok: false, error: RESCHEDULE_ERRORS.past })
  })

  it('refuses a non-participant', () => {
    expect(applyReschedule(empty, { kind: 'propose', times }, ctx('brock'), id)).toEqual({ ok: false, error: RESCHEDULE_ERRORS.notCoach })
    const state = propose()
    const open = openProposal(state)!
    expect(applyReschedule(state, { kind: 'accept', proposalId: open.id, time: times[0] }, ctx('brock'), id)).toEqual({ ok: false, error: RESCHEDULE_ERRORS.notOther })
    expect(applyReschedule(state, { kind: 'accept', proposalId: open.id, time: times[0] }, ctx(null), id)).toEqual({ ok: false, error: RESCHEDULE_ERRORS.signIn })
  })

  it('refuses accepting your own proposal', () => {
    const state = propose()
    const open = openProposal(state)!
    expect(applyReschedule(state, { kind: 'accept', proposalId: open.id, time: times[0] }, ctx('ash'), id)).toEqual({ ok: false, error: RESCHEDULE_ERRORS.own })
    // Owning both teams does not get around it.
    expect(applyReschedule(state, { kind: 'accept', proposalId: open.id, time: times[0] }, ctx('ash', { awayOwnerId: 'ash' }), id)).toEqual({ ok: false, error: RESCHEDULE_ERRORS.own })
  })

  it('lets the other coach accept one proposed time, which sets the match date', () => {
    const state = propose()
    const open = openProposal(state)!
    expect(applyReschedule(state, { kind: 'accept', proposalId: open.id, time: '2027-01-09T20:00:00Z' }, ctx('misty'), id)).toEqual({ ok: false, error: RESCHEDULE_ERRORS.notOffered })
    const r = applyReschedule(state, { kind: 'accept', proposalId: open.id, time: '2027-01-03T18:00:00.000Z' }, ctx('misty'), id)
    expect(r.ok && r.scheduledDate).toBe('2027-01-03T18:00:00.000Z')
    expect(r.ok && r.state.proposals[0]).toMatchObject({ status: 'accepted', acceptedTime: '2027-01-03T18:00:00.000Z' })
    expect(r.ok && openProposal(r.state)).toBeNull()
  })

  it('supersedes the open proposal when either coach proposes again', () => {
    const first = propose('ash')
    const r = applyReschedule(first, { kind: 'propose', times: ['2027-01-04T19:00:00Z'] }, ctx('misty'), id)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.state.proposals.map(p => p.status)).toEqual(['superseded', 'proposed'])
    const stale = first.proposals[0].id
    expect(applyReschedule(r.state, { kind: 'accept', proposalId: stale, time: times[0] }, ctx('misty'), id)).toEqual({ ok: false, error: RESCHEDULE_ERRORS.notOpen })
  })

  it('lets only the commissioner set the time directly, closing open proposals', () => {
    const state = propose()
    expect(applyReschedule(state, { kind: 'set', time: '2027-01-05T20:00:00Z' }, ctx('misty'), id)).toEqual({ ok: false, error: RESCHEDULE_ERRORS.notCommissioner })
    const r = applyReschedule(state, { kind: 'set', time: '2027-01-05T20:00:00Z' }, ctx('oak'), id)
    expect(r.ok && r.scheduledDate).toBe('2027-01-05T20:00:00.000Z')
    expect(r.ok && r.state.proposals[0].status).toBe('set_by_commissioner')
  })

  it('refuses every action on a played match', () => {
    const played = ctx('oak', { matchStatus: 'completed' })
    expect(applyReschedule(empty, { kind: 'set', time: '2027-01-05T20:00:00Z' }, played, id)).toEqual({ ok: false, error: RESCHEDULE_ERRORS.played })
  })
})

describe('rescheduleOptions and readReschedule', () => {
  it('shows each viewer only the actions that will succeed', () => {
    const state = propose()
    expect(rescheduleOptions(state, ctx('ash'))).toEqual({ canPropose: true, canAccept: false, canSet: false, waitingOnOther: true })
    expect(rescheduleOptions(state, ctx('misty'))).toEqual({ canPropose: true, canAccept: true, canSet: false, waitingOnOther: false })
    expect(rescheduleOptions(state, ctx('oak'))).toEqual({ canPropose: false, canAccept: false, canSet: true, waitingOnOther: false })
    expect(rescheduleOptions(state, ctx('brock'))).toEqual({ canPropose: false, canAccept: false, canSet: false, waitingOnOther: false })
  })

  it('reads stored proposals and drops malformed ones', () => {
    const state = propose()
    const notes = { submissions: {}, reschedule: { proposals: [...state.proposals, { id: 'x' }, { ...state.proposals[0], status: 'bogus' }] } }
    expect(readReschedule(JSON.parse(JSON.stringify(notes))).proposals).toHaveLength(1)
    expect(readReschedule({ note: 'Cross-conference' })).toEqual({ proposals: [] })
    expect(readReschedule(null)).toEqual({ proposals: [] })
  })
})
