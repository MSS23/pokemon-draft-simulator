import { useEffect, useState } from 'react'
import { LeagueService } from '@/lib/league-service'
import { firstMatch, type FirstMatch } from '@/lib/post-draft-launchpad'

export interface SeasonStart { weeks: number; first: FirstMatch | null }

/** Weeks scheduled and this team's first match, for the results page; null without a season or while loading. */
export function useSeasonStart(seasonId: string | null, teamId: string | null): SeasonStart | null {
  const [start, setStart] = useState<SeasonStart | null>(null)
  useEffect(() => {
    let active = true
    setStart(null)
    if (!seasonId) return
    LeagueService.getFullSchedule(seasonId)
      .then(weeks => { if (active) setStart({ weeks: weeks.filter(w => w.matches.length > 0).length, first: firstMatch(weeks, teamId) }) })
      .catch(() => { if (active) setStart({ weeks: 0, first: null }) })
    return () => { active = false }
  }, [seasonId, teamId])
  return start
}
