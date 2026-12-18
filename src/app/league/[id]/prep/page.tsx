'use client'

import { useCallback, useEffect, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { LeagueNav } from '@/components/league/LeagueNav'
import { PrepWorkspace, type PrepPick } from '@/components/prep/PrepWorkspace'
import { Button } from '@/components/ui/button'
import { LoadingScreen } from '@/components/ui/loading-states'
import { useAuth } from '@/contexts/AuthContext'
import { LeagueService } from '@/lib/league-service'
import { createLogger } from '@/lib/logger'
import { supabase } from '@/lib/supabase'
import { UserSessionService } from '@/lib/user-session'
import type { League, Team } from '@/types'

const log = createLogger('PrepPage')

type Schedule = Awaited<ReturnType<typeof LeagueService.getFullSchedule>>

// Offline: the service worker never caches Supabase rows, so the last league and
// rosters this browser loaded are kept here and used when the network fails.
const readSnapshot = <T,>(key: string): T | null => {
  try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) as T : null } catch { return null }
}
const writeSnapshot = (key: string, value: unknown) => {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* full or blocked storage */ }
}
type LeagueSnapshot = { league: League & { teams: Team[] }; schedule: Schedule; userId: string | null; formatId?: string | null }

/** The format of the league's draft. An error throws, so the page never preps under the wrong rules. */
async function loadFormatId(league: League): Promise<string | null> {
  const own = (league.settings as { formatId?: string } | undefined)?.formatId ?? null
  if (!supabase || !league.draftId) return own
  const { data, error } = await supabase.from('drafts').select('settings, ruleset').eq('id', league.draftId).maybeSingle()
  if (error) throw error
  return (data?.settings as { formatId?: string } | null)?.formatId || data?.ruleset || own
}

/** The first unfinished match of this team, in week order: its opponent. */
function nextOpponent(schedule: Schedule, teamId: string): string | undefined {
  for (const week of schedule) {
    for (const m of week.matches) {
      if (m.status !== 'scheduled' && m.status !== 'in_progress') continue
      if (m.homeTeamId === teamId) return m.awayTeamId
      if (m.awayTeamId === teamId) return m.homeTeamId
    }
  }
  return undefined
}

export default function PrepPage() {
  const params = useParams()
  const router = useRouter()
  const leagueId = params.id as string
  const { user } = useAuth()

  const [league, setLeague] = useState<(League & { teams: Team[] }) | null>(null)
  const [schedule, setSchedule] = useState<Schedule>([])
  const [formatId, setFormatId] = useState<string | null>(null)
  const [userId, setUserId] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      try {
        let uid = user?.id
        if (!uid) {
          try { uid = (await UserSessionService.getOrCreateSession()).userId } catch { /* guest without a session */ }
        }
        const [leagueData, scheduleData] = await Promise.all([
          LeagueService.getLeague(leagueId),
          LeagueService.getFullSchedule(leagueId),
        ])
        if (cancelled) return
        // getLeague answers null when offline too: only a real miss leaves the page.
        if (!leagueData && navigator.onLine) { setNotFound(true); return }
        if (!leagueData) throw new Error('Offline')
        const draftFormat = await loadFormatId(leagueData)
        if (cancelled) return
        setUserId(uid ?? null)
        setLeague(leagueData)
        setSchedule(scheduleData)
        setFormatId(draftFormat)
        writeSnapshot(`prep:${leagueId}:snapshot`, { league: leagueData, schedule: scheduleData, userId: uid ?? null, formatId: draftFormat })
      } catch (err) {
        const snap = readSnapshot<LeagueSnapshot>(`prep:${leagueId}:snapshot`)
        if (snap && !cancelled) {
          log.warn('League unavailable; using the copy saved on the last visit', err)
          setLeague(snap.league)
          setSchedule(snap.schedule)
          setFormatId(snap.formatId ?? null)
          // Offline, Clerk cannot say who is signed in: reuse the last user so their saved sets load.
          setUserId(snap.userId)
        } else {
          log.error('Failed to load league for prep:', err)
        }
      } finally {
        if (!cancelled) setIsLoading(false)
      }
    }
    void load()
    return () => { cancelled = true }
  }, [leagueId, router, user?.id, attempt])

  const loadPicks = useCallback(async (teamId: string, opponentId: string): Promise<PrepPick[]> => {
    const key = `prep:${leagueId}:picks:${teamId}:${opponentId}`
    if (!supabase) return readSnapshot<PrepPick[]>(key) ?? []
    const { data, error } = await supabase
      .from('picks')
      .select('id, team_id, pokemon_id, pokemon_name, pick_order, cost')
      .in('team_id', [teamId, opponentId])
      .order('pick_order', { ascending: true })
    if (error || !data) {
      log.error('Failed to load rosters for prep:', error)
      return readSnapshot<PrepPick[]>(key) ?? []
    }
    const rows = data.map(p => ({ id: p.id, teamId: p.team_id, pokemonId: p.pokemon_id, pokemonName: p.pokemon_name, cost: p.cost }))
    writeSnapshot(key, rows)
    return rows
  }, [leagueId])

  const defaultOpponent = useCallback((teamId: string) => nextOpponent(schedule, teamId), [schedule])

  if (isLoading) return <LoadingScreen title="Loading Matchup Prep..." description="Fetching rosters and movepools." />
  if (!league) {
    return (
      <div className="container mx-auto max-w-md px-4 py-16 text-center space-y-4">
        <h1 className="text-xl font-bold">{notFound ? 'League not found' : 'Failed to load league'}</h1>
        <p className="text-sm text-muted-foreground">
          {notFound ? 'It may have been deleted, or you may need to sign in to see it.' : 'Check your connection and try again.'}
        </p>
        <div className="flex justify-center gap-2">
          {!notFound && <Button onClick={() => { setIsLoading(true); setAttempt(a => a + 1) }}>Retry</Button>}
          <Button variant={notFound ? 'default' : 'outline'} onClick={() => router.push('/')}>Go home</Button>
        </div>
      </div>
    )
  }

  const myTeam = league.teams.find(t => !!userId && t.ownerId === userId)

  return (
    <div className="min-h-screen bg-background">
      <LeagueNav
        settings={league?.settings}
        leagueName={league.name}
        currentWeek={league.currentWeek || 1}
        totalWeeks={league.totalWeeks}
        teamCount={league.teams.length}
        isMember={!!myTeam}
      />
      <PrepWorkspace
        formatId={formatId}
        bestOf={league.settings?.matchFormat === 'best_of_1' ? 1 : 3}
        fixtures={schedule.flatMap(w => w.matches.map(m => ({
          id: m.id, week: m.weekNumber, home: m.homeTeamId, away: m.awayTeamId,
          format: m.battleFormat || league.settings?.matchFormat || 'best_of_3', status: m.status,
        })))}
        teams={league.teams}
        myTeamId={myTeam?.id}
        storeKey={`prep:${leagueId}:${userId ?? 'guest'}`}
        defaultOpponent={defaultOpponent}
        loadPicks={loadPicks}
        basePath={`/league/${leagueId}/prep`}
        needTeamsText="This league needs two teams to prep a matchup."
      />
    </div>
  )
}
