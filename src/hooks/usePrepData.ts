import { useQuery } from '@tanstack/react-query'
import { loadPrepData } from '@/lib/pokemon-api'
import type { PrepData } from '@/lib/prep/types'

/**
 * Matchup Prep movepools (about 410 KB), loaded once on demand and kept for the session.
 * Does nothing while enabled is false, so callers can defer it until a panel opens.
 */
export function usePrepData(enabled: boolean): { data: PrepData | null; isLoading: boolean; error: Error | null } {
  const query = useQuery({
    queryKey: ['prep-data'],
    queryFn: loadPrepData,
    enabled,
    staleTime: Infinity,
    gcTime: Infinity,
    retry: 1,
  })
  return { data: query.data ?? null, isLoading: enabled && query.isLoading, error: query.error ?? null }
}
