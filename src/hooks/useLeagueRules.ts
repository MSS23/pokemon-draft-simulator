import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import type { LeagueRules } from '@/lib/league-rules/schema'

/** Only the keys readLeagueRules reads: the rest of `settings` holds the team sheets, which never need to reach the viewer here. */
const RULE_COLUMNS = 'teraCaptains:settings->teraCaptains, teraCaptainDeclarations:settings->teraCaptainDeclarations, formePricing:settings->formePricing, complexBans:settings->complexBans'
/** What readLeagueRules({}) gives, written out: the reader brings zod, which the league pages must not wait for. */
export const NO_RULES: LeagueRules = {
  teraCaptains: {
    enabled: false, captainsPerTeam: 2, maxCombinedPoints: 25, maxPointsEach: null, ineligiblePokemon: [],
    teraBannedTypes: [], teraBannedPokemon: [], declarationDeadline: null,
  },
  formePricing: { mode: 'shared', exclusive: false, prices: {}, groups: {} },
  complexBans: [],
  teraCaptainDeclarations: {},
}

export const leagueRulesQueryKey = (draftId: string | null | undefined) => ['league-rules', draftId] as const

/**
 * The power-rules of a draft (and the league made from it), read from drafts.settings with the
 * viewer's own access (RLS). Every rule is off until it loads, when the draft cannot be read,
 * or offline; nothing waits on it.
 */
export function useLeagueRules(draftId: string | null | undefined): { rules: LeagueRules; isLoading: boolean } {
  const query = useQuery({
    queryKey: leagueRulesQueryKey(draftId),
    enabled: !!draftId && !!supabase,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase!.from('drafts').select(RULE_COLUMNS).eq('id', draftId!).maybeSingle()
      if (error) throw error
      const { readLeagueRules } = await import('@/lib/league-rules/schema')
      return readLeagueRules(data)
    },
  })
  return { rules: query.data ?? NO_RULES, isLoading: query.isLoading }
}
