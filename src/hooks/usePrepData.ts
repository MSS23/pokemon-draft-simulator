import { useQuery } from '@tanstack/react-query'
import { loadPrepData } from '@/lib/pokemon-api'
import type { PrepData, PrepDataSource } from '@/lib/prep/types'

async function loadSource(source: PrepDataSource): Promise<PrepData> {
  if (source === 'champions') return loadPrepData()
  const manifestResponse = await fetch('/data/format-manifest.json')
  if (!manifestResponse.ok) throw new Error('Pokemon catalogue manifest unavailable')
  const manifest = await manifestResponse.json() as { prepData?: Partial<Record<PrepDataSource, string>> }
  const hash = manifest.prepData?.[source]
  if (!hash) throw new Error('Matchup prep data has not been built')
  const prepResponse = await fetch(`/data/prep_${hash}.json`)
  if (!prepResponse.ok) throw new Error('Matchup prep data unavailable')
  return await prepResponse.json() as PrepData
}

/**
 * Matchup Prep movepools of one source (400 KB to 1 MB), loaded once on demand and kept for the session.
 * The source comes from the format's rules (getPrepRules); the default is Champions.
 * Does nothing while enabled is false, so callers can defer it until a panel opens.
 */
export function usePrepData(enabled: boolean, source: PrepDataSource = 'champions'): { data: PrepData | null; isLoading: boolean; error: Error | null; refetch: () => void } {
  const query = useQuery({
    queryKey: ['prep-data', source],
    queryFn: () => loadSource(source),
    enabled,
    staleTime: Infinity,
    gcTime: Infinity,
    retry: 1,
  })
  return { data: query.data ?? null, isLoading: enabled && query.isLoading, error: query.error ?? null, refetch: () => void query.refetch() }
}
