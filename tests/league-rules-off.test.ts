import { expect, it } from 'vitest'
import { LEAGUE_RULES_OFF } from '@/lib/league-rules/off'
import { readLeagueRules } from '@/lib/league-rules/schema'

it('the written-out "off" rules are what an empty draft reads as', () => {
  expect(LEAGUE_RULES_OFF).toEqual(readLeagueRules({}))
})
