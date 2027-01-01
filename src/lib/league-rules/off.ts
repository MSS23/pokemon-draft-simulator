import type { LeagueRules } from './schema'

/** Every power-rule off: readLeagueRules({}) written out, so a page without rules does not load zod. */
export const LEAGUE_RULES_OFF: LeagueRules = {
  teraCaptains: {
    enabled: false, captainsPerTeam: 2, maxCombinedPoints: 25, maxPointsEach: null,
    ineligiblePokemon: [], teraBannedTypes: [], teraBannedPokemon: [], declarationDeadline: null,
  },
  formePricing: { mode: 'shared', exclusive: false, prices: {}, groups: {} },
  complexBans: [],
  teraCaptainDeclarations: {},
}
