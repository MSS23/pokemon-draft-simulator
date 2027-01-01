import { useQuery } from '@tanstack/react-query'
import type { FormePricing } from '@/lib/league-rules/schema'

const SHARED: FormePricing = { mode: 'shared', exclusive: false, prices: {}, groups: {} }

/**
 * The draft room's Mega / forme pricing from the `drafts.settings.formePricing` it already holds (fixed at
 * creation). The schema, and zod with it, loads only for a draft that stores the rule; shared until then.
 */
export function useFormePricing(stored: unknown): FormePricing {
  const key = stored ? JSON.stringify(stored) : null
  const { data } = useQuery({
    queryKey: ['forme-pricing', key],
    enabled: !!key,
    staleTime: Infinity,
    queryFn: async () => (await import('@/lib/league-rules/schema')).readLeagueRules({ formePricing: JSON.parse(key!) }).formePricing,
  })
  return data ?? SHARED
}
