import { it, expect } from 'vitest'
import { computeTeamRecords } from '@/lib/league-standings'
import { fixtureTime } from '@/components/league/FixtureClock'

it('keeps overdue fixtures open and separates week markers from match times', () => {
  const now = Date.parse('2026-12-18T12:00:00Z')
  expect(fixtureTime('2026-12-14T00:00:00Z', now)).toContain('Week open')
  expect(fixtureTime('2026-12-17T20:00:00Z', now)).toContain('Still open')
  expect(fixtureTime('2026-12-18T13:10:00Z', now)).toContain('1h 10m')
  expect(fixtureTime(null,now)).toContain('agreed')
})
it('uses reported series for differential without inventing individual games or counting open fixtures', () => {
  const match = { id:'a',homeTeamId:'h',awayTeamId:'a',homeScore:10,awayScore:6,winnerTeamId:'h',status:'completed',notes:'{"reportedSeries":[2,1]}' }
  const records = computeTeamRecords(['h','a'],[match,{...match,id:'b',status:'scheduled'}])
  expect(records.get('h')).toMatchObject({played:1,wins:1,gameDiff:1,koDiff:4,gameDiffEstimated:false})
})
