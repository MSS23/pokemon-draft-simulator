import { describe, expect, it } from 'vitest'
import { readReport } from '@/lib/discord-dispatch'

const VOD = 'https://youtu.be/dQw4w9WgXcQ'
const REPLAY = 'https://replay.pokemonshowdown.com/gen9-1'
const score = { homeScore: 4, awayScore: 2, winnerTeamId: 't1' }
const detailed = (name = 'Garchomp') => ({ ...score, report: { games: [{ youtube: { url: VOD }, kills: [{ name, direct: 3, passive: 1 }] }] } })
const read = (submissions: object, over: object = {}) => readReport(JSON.stringify({ confirmationStatus: 'confirmed', submissions, ...over }))
const nothing = { replayUrls: [], vodUrls: [], topPerformer: null }

describe('the report a Discord result post uses', () => {
  it.each([
    ['away', { home: score, away: detailed() }],
    ['home', { home: detailed(), away: score }],
  ])('is the only detailed one when the coaches agreed: %s', (_, subs) => {
    expect(read(subs)).toMatchObject({ vodUrls: [VOD], topPerformer: expect.stringContaining('Garchomp — 4 KO') })
  })
  it('is home first when both sent details', () => {
    expect(read({ home: detailed('Garchomp'), away: detailed('Pelipper') }).topPerformer).toContain('Garchomp')
  })
  it('still carries the replay links of an agreed score-only side', () => {
    expect(read({ home: { ...score, replayUrls: { 1: REPLAY } }, away: detailed() })).toMatchObject({ replayUrls: [REPLAY], vodUrls: [VOD] })
  })
  it.each([['home', 'away'], ['away', 'home']])('has the replay links of both agreed sides, and for the same game that of the detailed one (%s)', (detailedSide, other) => {
    const link = (id: string) => `https://replay.pokemonshowdown.com/${id}`
    const read2 = (theirs: object, over = {}) => read({ [detailedSide]: { ...detailed(), replayUrls: { 2: link('kept-2') } }, [other]: { ...score, replayUrls: theirs } }, over).replayUrls
    expect(read2({ 1: link('other-1') })).toEqual([link('other-1'), link('kept-2')])
    expect(read2({ 1: link('other-1'), 2: link('other-2') })).toEqual([link('other-1'), link('kept-2')])
    expect(read2({ 1: link('other-1') }, { approvedSide: detailedSide })).toEqual([link('kept-2')])
    expect(read2({ 1: link('other-1') }, { approvedSide: null })).toEqual([])
    expect(read2({ 1: link('other-1') }, { confirmationStatus: 'disputed' })).toEqual([])
  })
  it.each([
    ['an approved side that sent only a score', { approvedSide: 'home' }],
    ['an approval of neither side', { approvedSide: null }],
    ['an open dispute', { confirmationStatus: 'disputed' }],
  ])('is never the other report under %s', (_, over) => {
    expect(read({ home: score, away: detailed() }, over)).toEqual(nothing)
  })
})
