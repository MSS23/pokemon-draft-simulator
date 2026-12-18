'use client'

import { useState, useEffect } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { ArrowLeft, Home, Trophy, ChevronRight, Shield, Swords, ClipboardCopy, MessageSquare } from 'lucide-react'
import { isFeatureEnabled } from '@/lib/env'
import { DraftService, type DraftState as DBDraftState } from '@/lib/draft-service'
import { useAuth } from '@/contexts/AuthContext'
import { LeagueService } from '@/lib/league-service'
import DraftResults from '@/components/draft/DraftResults'
import { CreateLeagueModal } from '@/components/league/CreateLeagueModal'
import { CreateTournamentModal } from '@/components/league/CreateTournamentModal'
import { notify } from '@/lib/notifications'
import { LoadingScreen } from '@/components/ui/loading-states'
import Link from 'next/link'
import { getPokemonAnimatedUrl, advancePokemonImage, formatPokemonName } from '@/utils/pokemon'
import { PokePasteExportButton } from '@/components/draft/PokePasteExport'
import { ResultsAnalysis } from '@/components/draft/ResultsAnalysis'
import { createLogger } from '@/lib/logger'

const log = createLogger('DraftResultsPage')

export default function DraftResultsPage() {
  const params = useParams()
  const router = useRouter()
  const roomCode = (params.id as string)?.toUpperCase()

  const [draftState, setDraftState] = useState<DBDraftState | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState('')
  const [existingLeagueId, setExistingLeagueId] = useState<string | null>(null)
  const [existingLeagueType, setExistingLeagueType] = useState<string | null>(null)
  const [isLeagueModalOpen, setIsLeagueModalOpen] = useState(false)
  const [isTournamentModalOpen, setIsTournamentModalOpen] = useState(false)
  const [isCheckingLeague, setIsCheckingLeague] = useState(false)
  const { user: authUser } = useAuth()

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

        // Check if league/tournament already exists for this draft
        setIsCheckingLeague(true)
        try {
          const league = await LeagueService.getLeagueByDraftId(dbState.draft.id)
          if (league) {
            setExistingLeagueId(league.id)
            setExistingLeagueType(league.leagueType)
          }
        } catch (err) {
          log.error('Error checking for existing league:', err)
        } finally {
          setIsCheckingLeague(false)
        }
      } catch (err) {
        log.error('Error loading draft state:', err)
        setError('Failed to load draft results')
      } finally {
        setIsLoading(false)
      }
    }

    loadDraftState()
  }, [roomCode])

  // No longer auto-open — user chooses between league and tournament

  const handleLeagueSuccess = (leagueId: string) => {
    notify.success('League Created!', 'Your league has been created successfully')
    setExistingLeagueId(leagueId)
    setExistingLeagueType('single')
    router.push(`/league/${leagueId}`)
  }

  const handleTournamentSuccess = (leagueId: string) => {
    notify.success('Tournament Created!', 'Your knockout bracket is ready')
    setExistingLeagueId(leagueId)
    setExistingLeagueType('knockout')
    router.push(`/tournament/${leagueId}`)
  }

  if (isLoading) {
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

  // Find user's team and check if host
  const userParticipant = draftState.participants.find(p => p.user_id === authUser?.id)
  const userTeamId = userParticipant?.team_id || null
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
    <div className="min-h-screen bg-background pokemon-bg transition-colors duration-500">
      <div className="container mx-auto px-4 py-6">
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
              {draftState.draft.name || 'Draft Results'}
            </span>
          </nav>
        </div>

        {/* Header */}
        <div className="relative text-center mb-6">
          <div className="mb-3 flex justify-start lg:mb-0 lg:absolute lg:top-0 lg:left-0">
            <Button
              variant="outline"
              onClick={() => router.push('/history')}
              className="flex items-center gap-2"
            >
              <ArrowLeft className="h-4 w-4" />
              Back to Draft History
            </Button>
          </div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight brand-gradient-text mb-2">
            Draft Results: {roomCode}
          </h1>
          <Badge variant="secondary" className="text-green-700 bg-green-100 border-green-300">
            Draft Completed
          </Badge>
          {isFeatureEnabled('teamChat') && (
            <div className="mt-3">
              {/* The chat panel itself shows only for players and the host. */}
              <Button variant="outline" size="sm" asChild>
                <Link href={`/draft/${roomCode}?chat=open`}>
                  <MessageSquare className="mr-2 h-4 w-4" />
                  Draft chat
                </Link>
              </Button>
            </div>
          )}
        </div>

        {/* Post-Draft: League or Tournament */}
        {!isCheckingLeague && (existingLeagueId || isHost) && (
          <Card className="mb-6 border-2 border-yellow-500/50 bg-gradient-to-r from-yellow-50 to-orange-50 dark:from-yellow-950/20 dark:to-orange-950/20">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Trophy className="h-5 w-5 text-yellow-600 dark:text-yellow-400" />
                {existingLeagueId
                  ? (existingLeagueType === 'knockout' ? 'Tournament Created' : 'League Created')
                  : 'Continue to Competition'}
              </CardTitle>
              <CardDescription>
                {existingLeagueId
                  ? existingLeagueType === 'knockout'
                    ? 'A knockout tournament bracket has been created. View the bracket and record match results.'
                    : 'A league has been created from this draft. View standings, fixtures, and match results.'
                  : 'Choose how you want to compete — a round-robin league season or a single-elimination knockout tournament.'}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {existingLeagueId ? (
                <Button
                  onClick={() => router.push(
                    existingLeagueType === 'knockout'
                      ? `/tournament/${existingLeagueId}`
                      : `/league/${existingLeagueId}`
                  )}
                  className="w-full"
                >
                  {existingLeagueType === 'knockout'
                    ? <><Swords className="mr-2 h-4 w-4" />View Tournament</>
                    : <><Trophy className="mr-2 h-4 w-4" />View League</>
                  }
                </Button>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    onClick={() => setIsLeagueModalOpen(true)}
                    className="p-4 border-2 rounded-lg text-left hover:border-primary hover:bg-primary/5 transition-colors"
                  >
                    <div className="flex items-center gap-2 mb-1.5">
                      <Trophy className="h-5 w-5 text-yellow-500" />
                      <span className="font-semibold">League Season</span>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Round-robin schedule with weekly fixtures, standings, and optional playoffs.
                    </p>
                  </button>
                  <button
                    onClick={() => setIsTournamentModalOpen(true)}
                    className="p-4 border-2 rounded-lg text-left hover:border-red-500 hover:bg-red-500/5 transition-colors"
                  >
                    <div className="flex items-center gap-2 mb-1.5">
                      <Swords className="h-5 w-5 text-red-500" />
                      <span className="font-semibold">Knockout Tournament</span>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Single elimination bracket — lose once and you&apos;re out. Up to 32 players.
                    </p>
                  </button>
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {/* Your Team Roster */}
        {userTeamId && (() => {
          const userTeam = teams.find(t => t.id === userTeamId)
          const userPicks = picks
            .filter(p => p.team_id === userTeamId)
            .sort((a, b) => a.pick_order - b.pick_order)
          const totalCost = userPicks.reduce((sum, p) => sum + p.cost, 0)

          if (!userTeam || userPicks.length === 0) return null

          return (
            <Card className="mb-6 border-2 border-blue-500/30 bg-gradient-to-r from-blue-50 to-indigo-50 dark:from-blue-950/20 dark:to-indigo-950/20">
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-lg">
                  <Shield className="h-5 w-5 text-blue-500" />
                  Your Team &mdash; {userTeam.name}
                </CardTitle>
                <CardDescription>
                  {userPicks.length} Pokemon &middot; {totalCost} pts spent &middot; {userTeam.budgetRemaining ?? 0} pts remaining
                </CardDescription>
                <div className="flex gap-2 mt-2">
                  <PokePasteExportButton
                    pokemonNames={userPicks.map(p => p.pokemon_name)}
                    teamName={userTeam.name}
                  />
                </div>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
                  {userPicks.map((pick) => (
                    <div
                      key={pick.id}
                      className="flex flex-col items-center gap-1.5 p-3 rounded-lg bg-white/60 dark:bg-white/5 border border-blue-200/50 dark:border-blue-800/30"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={getPokemonAnimatedUrl(pick.pokemon_id, pick.pokemon_name)}
                        alt={pick.pokemon_name}
                        className="w-16 h-16 object-contain object-center"
                        loading="lazy"
                        onError={(e) => { advancePokemonImage(e.currentTarget, pick.pokemon_id, pick.pokemon_name) }}
                      />
                      <span className="text-xs font-semibold text-center truncate w-full">
                        {formatPokemonName(pick.pokemon_name)}
                      </span>
                      <Badge variant="secondary" size="sm" className="h-4">
                        {pick.cost} pts
                      </Badge>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )
        })()}

        {/* Per-Team PokePaste Export */}
        <Card className="mb-6">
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
          leagueId={existingLeagueType === 'knockout' ? null : existingLeagueId}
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
          onShare={() => {
            const shareUrl = `${window.location.origin}/draft/${roomCode}/results`
            navigator.clipboard.writeText(shareUrl)
            notify.success('Share Link Copied!', 'Draft results link copied to clipboard')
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
        {draftState && (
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
        {draftState && (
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