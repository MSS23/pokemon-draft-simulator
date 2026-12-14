import { describe, it, expect } from 'vitest'
import { LEAGUE_PRESETS } from '@/app/create-draft/league-rules'
import { DRAFT_TEMPLATE_PRESETS } from '@/lib/draft-template-presets'
import { checkDraftFeasibility } from '@/lib/draft-feasibility'
import { DEFAULT_FORMAT } from '@/lib/formats'
import { getServerFormatPool } from '@/lib/server-format-pool'
import { DEFAULT_TIER_CONFIG, fitTierConfigToRosterSize } from '@/lib/tier-utils'

// A preset that fails this check leaves "Next" disabled on create-draft
// (League of Rage did: 100 points, but 10 picks cost at least 106 in the default pool).
describe('built-in draft presets', () => {
  it.each([...LEAGUE_PRESETS, ...DRAFT_TEMPLATE_PRESETS])('$name passes its own feasibility check', async (preset) => {
    const { settings } = preset
    const rosterSize = parseInt(settings.pokemonPerTeam)
    const pool = await getServerFormatPool(settings.formatId ?? DEFAULT_FORMAT)
    const result = checkDraftFeasibility({
      draftType: settings.draftType,
      maxTeams: parseInt(settings.maxTeams),
      rosterSize,
      budgetPerTeam: parseInt(settings.budgetPerTeam ?? '100'),
      poolCosts: pool.entries.map((entry) => entry.cost),
      tiers: fitTierConfigToRosterSize(DEFAULT_TIER_CONFIG, rosterSize),
    })
    expect(result.issues).toEqual([])
  })
})
