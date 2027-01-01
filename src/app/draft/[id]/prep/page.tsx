'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { PrepWorkspace, type PrepPick } from '@/components/prep/PrepWorkspace'
import { Button } from '@/components/ui/button'
import { LoadingScreen } from '@/components/ui/loading-states'
import { useAuth } from '@/contexts/AuthContext'
import { usePokemonIndexById } from '@/hooks/usePokemon'
import { DraftService, type DraftState } from '@/lib/draft-service'
import { createLogger } from '@/lib/logger'
import { UserSessionService } from '@/lib/user-session'

const log = createLogger('DraftPrepPage')

/**
 * Matchup Prep for any draft, league or not. Loads the draft the way /draft/[id]/results does
 * (DraftService.getDraftState by id or room code), so RLS decides who can see it; the opponent
 * is chosen from a dropdown (no schedule).
 */
export default function DraftPrepPage() {
  const params = useParams()
  const id = (params.id as string) ?? ''
  const { user } = useAuth()
  // Starts the catalogue now: the workspace needs it as soon as the rest has loaded.
  usePokemonIndexById()

  const [state, setState] = useState<DraftState | null>(null)
  const [sessionId, setUserId] = useState<string | null>(null)
  const userId = user?.id ?? (sessionId?.startsWith("user_") ? null : sessionId)
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      try {
        let uid = user?.id
        if (!uid) {
          try { uid = (await UserSessionService.getOrCreateSession()).userId } catch { /* guest without a session */ }
        }
        const dbState = await DraftService.getDraftState(id.toLowerCase())
        if (cancelled) return
        // getDraftState answers null on a network error too: offline is a load error, not "not found".
        if (!dbState && !navigator.onLine) throw new Error('Offline')
        setUserId(uid ?? null)
        setState(dbState)
        setLoadError(false)
      } catch (err) {
        log.error('Failed to load draft for prep:', err)
        if (!cancelled) setLoadError(true)
      } finally {
        if (!cancelled) setIsLoading(false)
      }
    }
    void load()
    return () => { cancelled = true }
  }, [id, user?.id, attempt])

  const teams = useMemo(
    () => [...(state?.teams ?? [])].sort((a, b) => a.draft_order - b.draft_order).map(t => ({ id: t.id, name: t.name, ownerId: t.owner_id })),
    [state?.teams],
  )
  const allPicks = useMemo<PrepPick[]>(
    () => [...(state?.picks ?? [])]
      .sort((a, b) => a.pick_order - b.pick_order)
      .map(p => ({ id: p.id, teamId: p.team_id, pokemonId: p.pokemon_id, pokemonName: p.pokemon_name, cost: p.cost })),
    [state?.picks],
  )
  const loadPicks = useCallback(
    async (teamId: string, opponentId: string) => allPicks.filter(p => p.teamId === teamId || p.teamId === opponentId),
    [allPicks],
  )

  if (isLoading) return <LoadingScreen title="Loading Matchup Prep..." description="Fetching rosters and movepools." />
  if (loadError) {
    return (
      <div className="container mx-auto max-w-md px-4 py-16 text-center space-y-4">
        <h1 className="page-title">Failed to load draft</h1>
        <p className="text-sm text-muted-foreground">Check your connection and try again.</p>
        <div className="flex justify-center gap-2">
          <Button onClick={() => { setIsLoading(true); setAttempt(a => a + 1) }}>Retry</Button>
          <Button asChild variant="outline"><Link href="/">Go home</Link></Button>
        </div>
      </div>
    )
  }
  if (!state) {
    return (
      <div className="container mx-auto max-w-md px-4 py-16 text-center space-y-4">
        <h1 className="page-title">Draft room not found</h1>
        <p className="text-sm text-muted-foreground">It may have been deleted, or you may need to sign in to see it.</p>
        <Button asChild><Link href="/">Go home</Link></Button>
      </div>
    )
  }

  const myTeam = teams.find(t => !!userId && t.ownerId === userId)

  return (
    <div className="min-h-screen bg-background">
      <div className="page-wide pb-0 sm:pb-0 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="page-title">Matchup Prep</h1>
          <p className="text-sm text-muted-foreground">{state.draft.name}</p>
        </div>
        <Button asChild variant="outline" size="sm" className="h-11 md:h-8">
          <Link href={state.draft.status === 'completed' ? `/draft/${id}/results` : `/draft/${id}`}>
            <ArrowLeft className="h-4 w-4 mr-1" />
            {state.draft.status === 'completed' ? 'Back to results' : 'Back to draft'}
          </Link>
        </Button>
      </div>
      <PrepWorkspace
        formatId={state.draft.settings?.formatId || state.draft.ruleset}
        leagueDraftId={state.draft.id}
        teams={teams}
        myTeamId={myTeam?.id}
        storeKey={`prep:draft:${state.draft.id}:${userId ?? 'guest'}`}
        loadPicks={loadPicks}
        basePath={`/draft/${id}/prep`}
        needTeamsText="This draft needs two teams to prep a matchup."
      />
    </div>
  )
}
