import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { LEAGUE_RULES_OFF } from '@/lib/league-rules/off'
import type { LeagueRules } from '@/lib/league-rules/schema'

/** Only the keys readLeagueRules reads: the rest of `settings` holds the team sheets, which never need to reach the viewer here. */
const RULE_COLUMNS = 'teraCaptains:settings->teraCaptains, teraCaptainDeclarations:settings->teraCaptainDeclarations, formePricing:settings->formePricing, complexBans:settings->complexBans'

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
      // Most drafts have no power-rules: only the others load the parser (zod, 27 KB).
      if (!data || Object.values(data).every(value => value == null)) return LEAGUE_RULES_OFF
      return (await import('@/lib/league-rules/schema')).readLeagueRules(data)
    },
  })
  return { rules: query.data ?? LEAGUE_RULES_OFF, isLoading: query.isLoading }
}
