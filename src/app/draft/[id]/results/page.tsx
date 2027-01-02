'use client'

import { useState, useEffect, useMemo, useCallback } from 'react'
import dynamic from 'next/dynamic'
import { loadFailed } from '@/components/ui/load-failed'
import { useParams, useRouter } from 'next/navigation'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { ArrowLeft, Home, ChevronRight, ClipboardCopy, MessageSquare } from 'lucide-react'
import { isFeatureEnabled } from '@/lib/env'
import { DraftService, type DraftState as DBDraftState } from '@/lib/draft-service'
import { useAuth } from '@/contexts/AuthContext'
import { LeagueService } from '@/lib/league-service'
import DraftResults from '@/components/draft/DraftResults'
import { copyText } from '@/lib/copy-text'
import { notify } from '@/lib/notifications'
import { LoadingScreen } from '@/components/ui/loading-states'
import Link from 'next/link'
import { SeasonActions } from '@/components/draft/SeasonActions'
import { PostDraftLaunchpad } from '@/components/draft/PostDraftLaunchpad'
import { PokePasteExportButton } from '@/components/draft/PokePasteExport'
import { ResultsAnalysis } from '@/components/draft/ResultsAnalysis'
import { DraftRecap } from '@/components/draft/DraftRecap'
import { useDraftRecapData, type RecapInput } from '@/hooks/useDraftRecapData'
import { useSeasonStart } from '@/hooks/useSeasonStart'
import { freeAgentsHref } from '@/lib/free-agent-needs'
import { recapSteps, shortRosters } from '@/lib/post-draft-launchpad'
import { createLogger } from '@/lib/logger'

// Only for the host and the commissioner, who can create a season.
const CreateLeagueModal = dynamic(() => import('@/components/league/CreateLeagueModal').then(m => m.CreateLeagueModal, loadFailed))
const CreateTournamentModal = dynamic(() => import('@/components/league/CreateTournamentModal').then(m => m.CreateTournamentModal, loadFailed))

const log = createLogger('DraftResultsPage')

interface LeagueLookup {
  key: string
  league: { id: string; knockout: boolean; commissionerId: string | null } | null
  failed: boolean
}

export default function DraftResultsPage() {
  const params = useParams()
  const router = useRouter()
  const roomCode = (params.id as string)?.toUpperCase()

  const [draftState, setDraftState] = useState<DBDraftState | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState('')
  // The league or knockout made from this draft, for the viewer in `key`. `failed` = could not be read, so one may exist.
  const [lookup, setLookup] = useState<LeagueLookup | null>(null)
  const [isResolving, setIsResolving] = useState(false)
  // The draft a season was created for on this visit: it exists even while, or if, it cannot be read back.
  const [createdFor, setCreatedFor] = useState<string | null>(null)
  const league = lookup?.league ?? null
  const [isLeagueModalOpen, setIsLeagueModalOpen] = useState(false)
  const [isTournamentModalOpen, setIsTournamentModalOpen] = useState(false)
  const { user: authUser } = useAuth()

  const formatId = (draftState?.draft.settings as { formatId?: string } | undefined)?.formatId || draftState?.draft.ruleset || undefined
  const recapInput = useMemo<RecapInput[]>(() => (draftState?.teams ?? []).map(team => ({
    id: team.id,
    name: team.name,
    coach: (team as typeof team & { coach_display_name?: string | null }).coach_display_name?.trim() || draftState?.participants.find(p => p.team_id === team.id)?.display_name || undefined,
    picks: (draftState?.picks ?? []).filter(p => p.team_id === team.id).sort((a, b) => a.pick_order - b.pick_order)
      .map(p => ({ pokemonId: p.pokemon_id, name: p.pokemon_name, cost: p.cost })),
  })), [draftState])
  const recap = useDraftRecapData(recapInput, formatId, draftState?.draft.custom_format_id || undefined)

  const seasonId = league && !league.knockout ? league.id : null
  const userTeamId = draftState?.participants.find(p => p.user_id === authUser?.id)?.team_id || null
  const season = useSeasonStart(seasonId, userTeamId)

  // Looked up per team: in a split season each conference is its own league. The page waits for
  // the lookup, so it never offers a second season or another conference's links meanwhile.
  const draftUuid = draftState?.draft.id ?? null
  const hostId = draftState?.draft.host_id ?? null
  const lookupKey = `${draftUuid}:${userTeamId}`
  const findLeague = useCallback(async (): Promise<LeagueLookup> => {
    try {
      const found = draftUuid ? await LeagueService.getLeagueByDraftId(draftUuid, userTeamId) : null
      const commissionerId = (found?.settings as { commissionerId?: string } | null | undefined)?.commissionerId ?? hostId
      return { key: lookupKey, league: found && { id: found.id, knockout: found.leagueType === 'knockout', commissionerId }, failed: false }
    } catch (err) {
      log.error('Error looking up the league:', err)
      return { key: lookupKey, league: null, failed: true }
    }
  }, [draftUuid, hostId, lookupKey, userTeamId])
  // A result for a viewer who has since changed must not replace the current one.
  const applyLookup = (next: LeagueLookup) => setLookup(cur => (cur?.key === next.key ? next : cur))

  useEffect(() => {
    if (!draftUuid) return
    let active = true
    findLeague().then(next => { if (active) setLookup(next) })
    return () => { active = false }
  }, [draftUuid, findLeague])

  // A season exists, or may exist, that is not loaded: never offer to create one.
  const leagueUnknown = !league && (!!lookup?.failed || (draftUuid !== null && createdFor === draftUuid))

  const resolveLeague = async () => {
    setIsResolving(true)
    const next = await findLeague()
    applyLookup(next)
    setIsResolving(false)
    return next.league
  }

  useEffect(() => {
    const loadDraftState = async () => {
      if (!roomCode) return

      try {
        setIsLoading(true)
        const dbState = await DraftService.getDraftState(roomCode.toLowerCase())

        if (!dbState) {
          setError('Draft room not found')
          return
        }

        if (dbState.draft.status !== 'completed') {
          setError('Draft is not yet completed')
          return
        }

        setDraftState(dbState)
      } catch (err) {
        log.error('Error loading draft state:', err)
        setError('Failed to load draft results')
      } finally {
        setIsLoading(false)
      }
    }

    loadDraftState()
  }, [roomCode])

  // Stay on the results page after creating: the launchpad then shows the schedule and the next steps.
  // The modal's id is Conference A in a split season and the host may play in Conference B,
  // so only the lookup's league is ever linked.
  const handleLeagueSuccess = async () => {
    setCreatedFor(draftUuid) // before the lookup: the modal closes without waiting for it
    const mine = await resolveLeague()
    if (!mine) {
      notify.success('League Created!', 'Your league could not be loaded yet. Use Try again on this page.')
      return
    }
    notify.success('League Created!', 'The schedule is ready. Your next steps are below.', {
      action: { label: 'Open league', onClick: () => router.push(`/league/${mine.id}`) },
    })
  }

  const handleTournamentSuccess = (leagueId: string) => {
    setCreatedFor(draftUuid)
    setLookup({ key: lookupKey, league: { id: leagueId, knockout: true, commissionerId: hostId }, failed: false })
    notify.success('Tournament Created!', 'Your knockout bracket is ready', {
      action: { label: 'Open bracket', onClick: () => router.push(`/tournament/${leagueId}`) },
    })
  }

  if (isLoading || (draftUuid && lookup?.key !== lookupKey)) {
    return (
      <LoadingScreen
        title="Loading Draft Results..."
        description="Fetching draft data and calculating statistics."
      />
    )
  }

  if (error || !draftState) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Card className="max-w-md">
          <CardHeader>
            <CardTitle>Error</CardTitle>
            <CardDescription>{error}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <Button onClick={() => router.push(`/draft/${roomCode}`)} className="w-full">
              <ArrowLeft className="h-4 w-4 mr-2" />
              Back to Draft
            </Button>
            <Button onClick={() => router.push('/')} variant="outline" className="w-full">
              <Home className="h-4 w-4 mr-2" />
              Go Home
            </Button>
          </CardContent>
        </Card>
      </div>
    )
  }

  const _reloadDraftState = async () => {
    if (!roomCode) return
    try {
      const dbState = await DraftService.getDraftState(roomCode.toLowerCase())
      if (dbState) setDraftState(dbState)
    } catch (err) {
      log.error('Failed to reload:', err)
    }
  }

  const isHost = authUser?.id === draftState.draft.host_id

  // Transform data for the results component
  const teams = draftState.teams.map(team => {
    const participant = draftState.participants.find(p => p.team_id === team.id)
    const teamPicks = draftState.picks
      .filter(pick => pick.team_id === team.id)
      .sort((a, b) => a.pick_order - b.pick_order)
      .map(pick => pick.pokemon_id)

    return {
      id: team.id,
      name: team.name,
      userName: (team as typeof team & { coach_display_name?: string | null }).coach_display_name?.trim() || participant?.display_name || 'Unknown',
      draftOrder: team.draft_order,
      picks: teamPicks,
      budgetRemaining: team.budget_remaining
    }
  })

  const draftType = (() => {
    const dt = (draftState.draft.settings as { draftType?: string })?.draftType
    if (dt === 'tiered' || dt === 'points' || dt === 'auction') return dt
    return draftState.draft.format === 'auction' ? 'auction'
      : (draftState.draft.settings as { scoringSystem?: string })?.scoringSystem === 'tiered' ? 'tiered'
      : 'points'
  })()
  const pokemonPerTeam = draftState.draft.settings?.pokemonPerTeam || 6

  const canRunSeason = isHost || (!!authUser && league?.commissionerId === authUser.id)
  const rosterAlert = canRunSeason
    ? shortRosters(teams.map(t => ({ id: t.id, name: t.name, picks: t.picks.length })), pokemonPerTeam)
    : null

  const myTeam = teams.find(t => t.id === userTeamId)
  const myRoster = myTeam
    ? { teamName: myTeam.name, pokemonNames: draftState.picks.filter(p => p.team_id === myTeam.id).sort((a, b) => a.pick_order - b.pick_order).map(p => p.pokemon_name) }
    : null

  const picks = draftState.picks.map(pick => ({
    id: pick.id,
    team_id: pick.team_id,
    pokemon_id: pick.pokemon_id,
    pokemon_name: pick.pokemon_name,
    cost: pick.cost,
    pick_order: pick.pick_order,
    round: pick.round,
    created_at: pick.created_at
  }))

  return (
    <div className="min-h-screen bg-background transition-colors duration-500">
      <div className="page-wide">
        {/* Breadcrumb Navigation */}
        <div className="mb-4">
          <nav className="flex items-center text-sm text-muted-foreground">
            <Link href="/" aria-label="Home" className="hover:text-blue-600 dark:hover:text-blue-400 transition-colors">
              <Home className="h-4 w-4" />
            </Link>
            <ChevronRight className="h-4 w-4 mx-2" />
            <Link href="/history" className="hover:text-blue-600 dark:hover:text-blue-400 transition-colors">
              History
            </Link>
            <ChevronRight className="h-4 w-4 mx-2" />
            <span className="text-foreground font-medium">
              {draftState.draft.name || 'Draft Recap'}
            </span>
          </nav>
        </div>

        <div className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="min-w-0">
            <h1 className="page-title break-words">Draft Recap: {draftState.draft.name || roomCode}</h1>
            <p className="text-xs text-muted-foreground">Room <span className="font-mono slashed-zero">{roomCode}</span> · Draft completed</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {(isHost || userTeamId) && <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" asChild><a href="#next-steps">Next steps</a></Button>}
            {isFeatureEnabled('teamChat') && (
              // The chat panel itself shows only for players and the host.
              <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" asChild>
                <Link href={`/draft/${roomCode}?chat=open`}><MessageSquare className="mr-2 h-4 w-4" />Draft chat</Link>
              </Button>
            )}
          </div>
        </div>

        {leagueUnknown && (
          <div role={isResolving ? 'status' : 'alert'} className="mb-4 flex flex-col gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
            <p>{isResolving ? 'Loading your season…' : 'Your season could not be loaded.'} Prep links below use the draft until it is loaded.</p>
            <Button variant="outline" size="sm" className="min-h-11 sm:min-h-9" disabled={isResolving} onClick={() => void resolveLeague()}>Try again</Button>
          </div>
        )}
        <DraftRecap
          draftName={draftState.draft.name || roomCode}
          {...recap}
          formatId={formatId}
          draftType={draftType}
          budget={draftState.draft.budget_per_team}
          viewerTeamId={userTeamId}
          steps={userTeamId ? recapSteps(roomCode, league, userTeamId, season?.next ?? null) : null}
          freeAgentsHref={seasonId ? gaps => freeAgentsHref(seasonId, gaps) : null}
        />

        {rosterAlert && (
          <div role="alert" className="mb-4 flex flex-col gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
            <p><strong>Incomplete rosters.</strong> {rosterAlert}</p>
            <Button variant="outline" size="sm" className="min-h-11 sm:min-h-9" asChild><a href="#team-rosters">Review rosters</a></Button>
          </div>
        )}
        <PostDraftLaunchpad
          draftId={draftState.draft.id}
          room={roomCode}
          userId={authUser?.id ?? null}
          isHost={isHost}
          league={league}
          leagueUnknown={leagueUnknown}
          season={season}
          myTeamId={userTeamId}
          teams={teams.map(t => ({ id: t.id, name: t.name, picks: t.picks.length, pickIds: draftState.picks.filter(p => p.team_id === t.id).map(p => p.id) }))}
          minRoster={pokemonPerTeam}
          draftSettings={draftState.draft.settings}
          myRoster={myRoster}
          onCreateSeason={kind => (kind === 'league' ? setIsLeagueModalOpen(true) : setIsTournamentModalOpen(true))}
        />
        <SeasonActions draftId={draftState.draft.id} teamId={userTeamId} room={roomCode} resolved={{ league, season }} />

        {/* Per-Team PokePaste Export */}
        <Card id="team-rosters" className="mb-6 scroll-mt-16">
          <CardHeader className="pb-3">
            <CardTitle className="text-lg flex items-center gap-2">
              <ClipboardCopy className="h-5 w-5" />
              Export Teams
            </CardTitle>
            <CardDescription>
              Export any team&apos;s roster in PokePaste format for Pokemon Showdown
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {teams.map((team) => {
                const teamPicks = picks
                  .filter(p => p.team_id === team.id)
                  .sort((a, b) => a.pick_order - b.pick_order)
                return (
                  <div key={team.id} className="flex items-center justify-between p-3 rounded-lg border bg-card">
                    <div>
                      <div className="font-semibold text-sm">{team.name}</div>
                      <div className="text-xs text-muted-foreground">{team.userName} &middot; {teamPicks.length} Pokemon</div>
                    </div>
                    <PokePasteExportButton
                      pokemonNames={teamPicks.map(p => p.pokemon_name)}
                      teamName={team.name}
                      size="sm"
                    />
                  </div>
                )
              })}
            </div>
          </CardContent>
        </Card>

        {/* Read-only Team HQ for any team, and the way into Matchup Prep */}
        <ResultsAnalysis
          teams={teams}
          picks={picks}
          viewerTeamId={userTeamId}
          maxPicks={pokemonPerTeam}
          budgetPerTeam={draftType === 'tiered' ? null : draftState.draft.budget_per_team}
          leagueId={seasonId}
          draftKey={roomCode}
        />

        <DraftResults
          draftName={draftState.draft.name}
          teams={teams}
          picks={picks}
          draftSettings={{
            maxTeams: draftState.draft.max_teams,
            pokemonPerTeam,
            draftType,
            timeLimit: draftState.draft.settings?.timeLimit || 60,
            budgetPerTeam: draftState.draft.budget_per_team
          }}
          startTime={draftState.draft.created_at}
          endTime={draftState.draft.updated_at}
          onShare={async () => {
            const shareUrl = `${window.location.origin}/draft/${roomCode}/results`
            if (await copyText(shareUrl, 'the link')) notify.success('Share Link Copied!', 'Draft results link copied to clipboard')
          }}
          onExport={() => {
            const dataStr = JSON.stringify({
              draft: draftState.draft,
              teams: teams,
              picks: picks,
              exportedAt: new Date().toISOString()
            }, null, 2)
            const dataBlob = new Blob([dataStr], { type: 'application/json' })
            const url = URL.createObjectURL(dataBlob)
            const link = document.createElement('a')
            link.href = url
            link.download = `${roomCode}-draft-results.json`
            link.click()
            URL.revokeObjectURL(url)
            notify.success('Export Complete!', 'Draft data exported to JSON file')
          }}
        />

        {/* League Creation Modal */}
        {canRunSeason && (
          <CreateLeagueModal
            isOpen={isLeagueModalOpen}
            onClose={() => setIsLeagueModalOpen(false)}
            draftId={draftState.draft.id}
            draftName={draftState.draft.name}
            teamCount={draftState.teams.length}
            defaultWeeks={Number(draftState.draft.settings?.leagueWeeks) || undefined}
            onSuccess={handleLeagueSuccess}
          />
        )}

        {/* Tournament Creation Modal */}
        {canRunSeason && (
          <CreateTournamentModal
            isOpen={isTournamentModalOpen}
            onClose={() => setIsTournamentModalOpen(false)}
            draftId={draftState.draft.id}
            draftName={draftState.draft.name}
            teamCount={draftState.teams.length}
            onSuccess={handleTournamentSuccess}
          />
        )}
      </div>
    </div>
  )
}