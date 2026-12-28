import { queryOptions } from '@tanstack/react-query'
import { LeagueService } from '@/lib/league-service'

/**
 * Match reports for Best performers and the playoffs MVP, shared by both. Always stale: opening either view reads
 * them again, because a result can change on another page (admin override, report approval) or by another coach.
 */
export const leagueMvpQuery = (leagueId: string) => queryOptions({
  queryKey: ['league-mvp', leagueId],
  queryFn: () => LeagueService.getLeagueScoutingData(leagueId),
  staleTime: 0,
  refetchOnWindowFocus: false,
})
