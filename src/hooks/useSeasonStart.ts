import { useEffect, useState } from 'react'
import { LeagueService } from '@/lib/league-service'
import { prepTarget, seasonStarted, type PrepTarget } from '@/lib/league-schedule-view'

export interface SeasonStart {
  /** Weeks with at least one match. */
  weeks: number
  /** Any match is being or has been played. */
  started: boolean
  /** What this team preps next. */
  next: PrepTarget | null
}

/** The season as the draft's own pages need it; null without a season or while loading. */
export function useSeasonStart(seasonId: string | null, teamId: string | null): SeasonStart | null {
  const [start, setStart] = useState<SeasonStart | null>(null)
  useEffect(() => {
    let active = true
    setStart(null)
    if (!seasonId) return
    LeagueService.getFullSchedule(seasonId)
      .then(weeks => { if (active) setStart({ weeks: weeks.filter(w => w.matches.length > 0).length, started: seasonStarted(weeks), next: prepTarget(weeks, teamId) }) })
      .catch(() => { if (active) setStart({ weeks: 0, started: false, next: null }) })
    return () => { active = false }
  }, [seasonId, teamId])
  return start
}
