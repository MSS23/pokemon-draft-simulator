'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Calendar, Trophy, Users, ArrowRight, Clock, Trash2 } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { LoadingScreen } from '@/components/ui/loading-states'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { LeagueService } from '@/lib/league-service'
import { matchScore } from '@/lib/league-standings'
import { supabase, type Database } from '@/lib/supabase'
import { SidebarLayout } from '@/components/layout/SidebarLayout'
import { useAuth } from '@/contexts/AuthContext'
import { AuthModal } from '@/components/auth/AuthModal'
import { notify } from '@/lib/notifications'
import { friendlyError } from '@/lib/friendly-error'
import type { Match, League, Team, Draft } from '@/types'
import { cn } from '@/lib/utils'
import { createLogger } from '@/lib/logger'
import { isTournamentPlaceholder } from '@/utils/draft'
import { getFormatById } from '@/lib/formats'
import { InviteShareButton } from '@/components/draft/InviteShareButton'

const log = createLogger('MyDraftsPage')

interface MatchWithDetails extends Match {
  league: League
  homeTeam: Team
  awayTeam: Team
  isUserHome: boolean
  opponentTeam: Team
  userTeam: Team
}

interface DraftWithTeam extends Draft {
  team: Team
  teamsJoined: number
}

export default function MyDraftsPage() {
  const router = useRouter()
  const { user, loading: authLoading } = useAuth()
  const [matches, setMatches] = useState<MatchWithDetails[]>([])
  const [drafts, setDrafts] = useState<DraftWithTeam[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [authModalOpen, setAuthModalOpen] = useState(false)
  const [deletingDraftId, setDeletingDraftId] = useState<string | null>(null)

  const handleDeleteDraft = async (draft: DraftWithTeam) => {
    if (!user) return
    try {
      const { DraftService } = await import('@/lib/draft-service')
      await DraftService.deleteDraft((draft.roomCode || draft.id).toLowerCase(), user.id)
      setDrafts(prev => prev.filter(d => d.id !== draft.id))
      notify.success('Draft Deleted', 'The draft has been removed.')
    } catch (err) {
      notify.error('Failed to Delete', friendlyError(err, 'Could not delete draft'))
    } finally {
      setDeletingDraftId(null)
    }
  }

  useEffect(() => {
    // Wait for auth to finish loading
    if (authLoading) return

    // Redirect if not authenticated
    if (!user) {
      setIsLoading(false)
      return
    }

    const loadData = async () => {
      try {
        const userId = user.id

        // Load matches
        const { matches: userMatches } = await LeagueService.getUserMatches(userId)

        // Enrich matches with user context
        const enrichedMatches: MatchWithDetails[] = userMatches.map(match => {
          const isUserHome = match.homeTeam.ownerId === userId
          return {
            ...match,
            isUserHome,
            userTeam: isUserHome ? match.homeTeam : match.awayTeam,
            opponentTeam: isUserHome ? match.awayTeam : match.homeTeam
          }
        })

        setMatches(enrichedMatches)

        // Load drafts user is participating in
        if (supabase) {
          const { data: userTeams, error } = await supabase
            .from('teams')
            .select(`
              *,
              draft:drafts!inner(*, teams(count))
            `)
            .eq('owner_id', userId)
            .is('draft.deleted_at', null) // Filter out soft-deleted drafts
            .order('created_at', { ascending: false }) // newest first if the row limit ever cuts the list
          if (error) throw error

          if (userTeams) {
            type DraftRow = Database['public']['Tables']['drafts']['Row'] & { teams?: { count: number }[] }
            type TeamWithDraft = Database['public']['Tables']['teams']['Row'] & {
              draft: DraftRow | DraftRow[]
            }
            const draftsWithTeams: DraftWithTeam[] = (userTeams as unknown as TeamWithDraft[])
              .filter((t) => t.draft && !isTournamentPlaceholder((Array.isArray(t.draft) ? t.draft[0] : t.draft)?.settings))
              .map((t) => {
                const draftData = Array.isArray(t.draft) ? t.draft[0] : t.draft
                return {
                  id: draftData.id,
                  name: draftData.name,
                  hostId: draftData.host_id,
                  format: draftData.format,
                  ruleset: draftData.ruleset,
                  budgetPerTeam: draftData.budget_per_team,
                  maxTeams: draftData.max_teams,
                  status: draftData.status,
                  currentTurn: draftData.current_turn,
                  currentRound: draftData.current_round,
                  settings: draftData.settings || {},
                  roomCode: draftData.room_code ?? null,
                  isPublic: draftData.is_public ?? false,
                  spectatorCount: draftData.spectator_count ?? 0,
                  description: draftData.description ?? null,
                  tags: draftData.tags ?? null,
                  hasPassword: draftData.has_password ?? false,
                  customFormatId: draftData.custom_format_id ?? null,
                  turnStartedAt: draftData.turn_started_at ?? null,
                  deletedAt: draftData.deleted_at ?? null,
                  deletedBy: draftData.deleted_by ?? null,
                  createdAt: draftData.created_at,
                  updatedAt: draftData.updated_at,
                  teamsJoined: draftData.teams?.[0]?.count ?? 1, // the user's own team at least
                  team: {
                    id: t.id,
                    draftId: t.draft_id,
                    name: t.name,
                    ownerId: t.owner_id,
                    budgetRemaining: t.budget_remaining,
                    draftOrder: t.draft_order,
                    undosRemaining: t.undos_remaining ?? 0,
                    picks: []
                  }
                }
              })
            setDrafts(draftsWithTeams)
          }
        }
      } catch (error) {
        log.error('Failed to load data:', error)
        setLoadFailed(true)
      } finally {
        setIsLoading(false)
      }
    }

    setLoadFailed(false)
    loadData()
  }, [user, authLoading, attempt])

  const upcomingMatches = matches.filter(m =>
    m.status === 'scheduled' &&
    (!m.scheduledDate || new Date(m.scheduledDate).getTime() >= new Date().setHours(0, 0, 0, 0))
  )

  const completedMatches = matches.filter(m => m.status === 'completed')
  const inProgressMatches = matches.filter(m => m.status === 'in_progress')

  const handleMatchClick = (matchId: string) => {
    router.push(`/match/${matchId}`)
  }

  // Show loading while auth is loading
  if (authLoading || isLoading) {
    return (
      <SidebarLayout>
        <LoadingScreen title="Loading your drafts..." waitingForSignIn={authLoading} />
      </SidebarLayout>
    )
  }

  // Show login prompt if not authenticated
  if (!user) {
    return (
      <SidebarLayout>
        <div className="min-h-full">
          <div className="page-reading">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Trophy className="h-6 w-6 text-yellow-500" />
                  Login Required
                </CardTitle>
                <CardDescription>
                  You need to be logged in to view your drafts and league matches
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <p className="text-sm text-muted-foreground">
                  Your drafts page shows all your active and completed drafts, as well as your league matches and standings.
                  Please log in to access these features.
                </p>
                <Button
                  className="w-full max-w-xs"
                  onClick={() => setAuthModalOpen(true)}
                >
                  Sign In
                </Button>
              </CardContent>
            </Card>
          </div>
        </div>
        <AuthModal
          isOpen={authModalOpen}
          onClose={() => setAuthModalOpen(false)}
          redirectTo="/my-drafts"
        />
      </SidebarLayout>
    )
  }

  const handleDraftClick = (draft: DraftWithTeam) => {
    // Use room code if available (draft page expects room code in URL), fallback to UUID
    const identifier = draft.roomCode || draft.id
    router.push(`/draft/${identifier}`)
  }

  if (loadFailed) {
    return (
      <SidebarLayout>
        <div className="page-reading space-y-4">
          <h1 className="page-title">My Drafts</h1>
          <p role="alert" className="text-sm text-muted-foreground">Your drafts could not be loaded. Nothing was changed.</p>
          <Button onClick={() => { setIsLoading(true); setAttempt(n => n + 1) }}>Try again</Button>
        </div>
      </SidebarLayout>
    )
  }

  if (matches.length === 0 && drafts.length === 0) {
    return (
      <SidebarLayout>
        <div className="min-h-full">
          <div className="page-reading">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Trophy className="h-6 w-6 text-yellow-500" />
                  My Drafts
                </CardTitle>
                <CardDescription>
                  You haven&apos;t joined any drafts yet. Create or join a draft to get started!
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Button onClick={() => router.push('/')}>
                  Go to Home
                </Button>
              </CardContent>
            </Card>
          </div>
        </div>
      </SidebarLayout>
    )
  }

  return (
    <SidebarLayout>
      <div className="min-h-full">
        <div className="page-wide space-y-4 sm:space-y-6">
          {/* Header */}
          <div className="flex items-center justify-between">
            <div>
              <h1 className="page-title flex items-center gap-3">
                <Trophy className="h-8 w-8 text-yellow-500" />
                My Drafts and Matches
              </h1>
              <p className="text-slate-600 dark:text-slate-400 mt-1">
                Your drafts, upcoming games and results
              </p>
            </div>
          </div>

        {/* Drafts Section */}
        {drafts.length > 0 && (
          <div className="space-y-4">
            <h2 className="section-heading flex items-center gap-2">
              <Users className="h-6 w-6 text-blue-500" />
              My Drafts
            </h2>
            <div className="grid gap-4">
              {[...drafts]
                .sort((a, b) => {
                  // Active drafts first, then setup, then completed; the most recent first within each
                  const statusOrder: Record<string, number> = { active: 0, setup: 1, paused: 2, completed: 3 }
                  return (statusOrder[a.status] ?? 4) - (statusOrder[b.status] ?? 4) || b.updatedAt.localeCompare(a.updatedAt)
                })
                .map(draft => (
                  <DraftCard
                    key={draft.id}
                    draft={draft}
                    onClick={() => handleDraftClick(draft)}
                    isHost={draft.hostId === user?.id}
                    onDelete={() => setDeletingDraftId(draft.id)}
                  />
                ))}
            </div>
          </div>
        )}

        {/* Tabs for filtering matches */}
        {matches.length > 0 && (
          <Tabs defaultValue="upcoming" className="w-full">
          <TabsList className="grid w-full grid-cols-3 max-w-md max-sm:h-auto max-sm:[&>button]:px-0 max-sm:[&>button]:whitespace-normal max-sm:[&>button]:min-h-11">
            <TabsTrigger value="upcoming">
              Upcoming ({upcomingMatches.length})
            </TabsTrigger>
            <TabsTrigger value="live">
              Live ({inProgressMatches.length})
            </TabsTrigger>
            <TabsTrigger value="completed">
              Completed ({completedMatches.length})
            </TabsTrigger>
          </TabsList>

          {/* Upcoming Matches */}
          <TabsContent value="upcoming" className="space-y-4 mt-6">
            {upcomingMatches.length === 0 ? (
              <Card>
                <CardContent className="pt-6">
                  <p className="text-center text-slate-500">No upcoming matches</p>
                </CardContent>
              </Card>
            ) : (
              upcomingMatches.map(match => (
                <MatchCard key={match.id} match={match} onClick={() => handleMatchClick(match.id)} />
              ))
            )}
          </TabsContent>

          {/* Live Matches */}
          <TabsContent value="live" className="space-y-4 mt-6">
            {inProgressMatches.length === 0 ? (
              <Card>
                <CardContent className="pt-6">
                  <p className="text-center text-slate-500">No matches in progress</p>
                </CardContent>
              </Card>
            ) : (
              inProgressMatches.map(match => (
                <MatchCard key={match.id} match={match} onClick={() => handleMatchClick(match.id)} />
              ))
            )}
          </TabsContent>

          {/* Completed Matches */}
          <TabsContent value="completed" className="space-y-4 mt-6">
            {completedMatches.length === 0 ? (
              <Card>
                <CardContent className="pt-6">
                  <p className="text-center text-slate-500">No completed matches</p>
                </CardContent>
              </Card>
            ) : (
              completedMatches.map(match => (
                <MatchCard key={match.id} match={match} onClick={() => handleMatchClick(match.id)} />
              ))
            )}
          </TabsContent>
        </Tabs>
        )}
        </div>
      </div>

      {/* Delete draft confirmation */}
      <AlertDialog open={!!deletingDraftId} onOpenChange={() => setDeletingDraftId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Draft?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete the draft and all its picks. All participants will be notified. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                const draft = drafts.find(d => d.id === deletingDraftId)
                if (draft) handleDeleteDraft(draft)
              }}
            >
              Delete Draft
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SidebarLayout>
  )
}

function DraftCard({ draft, onClick, isHost, onDelete }: { draft: DraftWithTeam; onClick: () => void; isHost?: boolean; onDelete?: () => void }) {
  const ready = draft.status === 'setup' && isHost && draft.teamsJoined >= 2
  const getStatusColor = (status: string) => {
    switch (status) {
      case 'setup': return 'bg-gray-500'
      case 'active': return 'bg-green-600'
      case 'completed': return 'bg-blue-500'
      case 'paused': return 'bg-yellow-700'
      default: return 'bg-gray-500'
    }
  }

  const getStatusText = (status: string) => {
    switch (status) {
      case 'setup': return 'Waiting for Players'
      case 'active': return 'Draft In Progress'
      case 'completed': return 'Draft Complete'
      case 'paused': return 'Paused'
      default: return status
    }
  }

  return (
    <Card
      className="relative hover:shadow-lg transition-shadow"
    >
      <CardContent className="p-[var(--card-pad)]">
        <div className="flex items-center justify-between">
          <div className="flex-1 min-w-0 [overflow-wrap:anywhere]">
            <div className="flex flex-wrap items-center gap-2 mb-2">
              <h3 className="text-base sm:text-lg font-semibold">
                <button type="button" className="text-left after:absolute after:inset-0" onClick={onClick}>
                  {draft.name}
                </button>
              </h3>
              <Badge className={`${getStatusColor(draft.status)} text-white`}>
                {getStatusText(draft.status)}
              </Badge>
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-600 dark:text-slate-400">
                <span className="flex items-center gap-1">
                  <Users className="h-4 w-4 shrink-0" />
                  Your Team: <span className="font-semibold text-slate-900 dark:text-white">{draft.team.name}</span>
                </span>
                <span className="hidden sm:inline">•</span>
                <span className="capitalize">{draft.format} Draft</span>
                {draft.status === 'active' && (
                  <>
                    <span className="hidden sm:inline">•</span>
                    {/* Turns after the last regular round (skips, make-up picks) are not a new round. */}
                    <span>Round {Math.min(draft.currentRound || 1, draft.settings?.maxPokemonPerTeam ?? draft.settings?.pokemonPerTeam ?? Infinity)}</span>
                  </>
                )}
              </div>

              {draft.status === 'setup' && (
                <div className="space-y-2">
                  <p className="text-sm text-muted-foreground">
                    <span className="font-semibold tabular-nums text-foreground">{draft.teamsJoined}/{draft.maxTeams} joined</span>
                    {' · '}
                    {ready ? 'Ready to start' : draft.teamsJoined >= 2 ? 'Waiting for the host to start' : 'The host can start once 2 or more teams have joined'}
                  </p>
                  {/* relative: above the link that covers the whole card */}
                  {ready ? (
                    <Button size="sm" className="relative min-h-11 sm:min-h-9" onClick={onClick}>Open</Button>
                  ) : isHost && draft.roomCode && (
                    <div className="relative w-fit max-w-full">
                      <InviteShareButton
                        draftId={draft.id}
                        roomCode={draft.roomCode}
                        formatName={draft.settings?.formatId ? getFormatById(draft.settings.formatId)?.name : undefined}
                        draftType={draft.format}
                        maxTeams={draft.maxTeams}
                        seatsFilled={draft.teamsJoined}
                      />
                    </div>
                  )}
                </div>
              )}

              {draft.status === 'active' && (
                <p className="text-sm text-green-600 dark:text-green-400 font-medium">
                  Continue drafting
                </p>
              )}

            </div>
          </div>

          <div className="ml-1 sm:ml-4 flex items-center gap-2">
            {isHost && onDelete && (
              <button
                className="relative z-10 p-3 rounded hover:bg-destructive/10 text-muted-foreground hover:text-destructive transition-colors"
                aria-label={`Delete ${draft.name}`} title="Delete draft"
                onClick={(e) => { e.stopPropagation(); onDelete() }}
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
            <ArrowRight className="hidden sm:block h-6 w-6 text-slate-400" />
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

function MatchCard({ match, onClick }: { match: MatchWithDetails; onClick: () => void }) {
  const isCompleted = match.status === 'completed'
  const isLive = match.status === 'in_progress'
  const userWon = isCompleted && match.winnerTeamId === match.userTeam.id
  const userLost = isCompleted && match.winnerTeamId === match.opponentTeam.id

  return (
    <Card
      className={cn(
        'hover:shadow-lg transition-shadow cursor-pointer border-l-4',
        isLive ? 'border-l-emerald-500' : isCompleted ? (userWon ? 'border-l-emerald-500' : 'border-l-red-500') : 'border-l-indigo-500'
      )}
      onClick={onClick}
    >
      <CardContent className="p-[var(--card-pad)]">
        <div className="flex items-center justify-between">
          {/* Match Info */}
          <div className="flex-1 min-w-0 [overflow-wrap:anywhere]">
            <div className="flex flex-wrap items-center gap-2 mb-2">
              <Badge variant="outline" className="text-xs">
                {match.league.name}
              </Badge>
              <Badge variant="outline" className="text-xs">
                Week {match.weekNumber}
              </Badge>
              {isLive && (
                <Badge className="bg-green-600 text-white animate-pulse">
                  <Clock className="h-3 w-3 mr-1" />
                  LIVE
                </Badge>
              )}
              {isCompleted && userWon && (
                <Badge className="bg-green-600 text-white">WON</Badge>
              )}
              {isCompleted && userLost && (
                <Badge className="bg-red-600 text-white">LOST</Badge>
              )}
            </div>

            <div className="grid grid-cols-3 gap-2 sm:gap-4 items-center">
              {/* Your Team */}
              <div className="text-right min-w-0">
                <p className="font-semibold text-sm sm:text-base text-slate-900 dark:text-white truncate">
                  {match.userTeam.name}
                </p>
                <p className="text-xs text-slate-500">Your Team</p>
              </div>

              {/* VS / Score */}
              <div className="text-center">
                {isCompleted ? (
                  <div className="text-3xl font-bold tracking-tight tabular-nums">
                    {matchScore(match)[match.isUserHome ? 0 : 1]}
                    {' - '}
                    {matchScore(match)[match.isUserHome ? 1 : 0]}
                  </div>
                ) : (
                  <div className="text-xl font-semibold text-slate-500">VS</div>
                )}
              </div>

              {/* Opponent Team */}
              <div className="text-left">
                <p className="font-semibold text-slate-900 dark:text-white">
                  {match.opponentTeam.name}
                </p>
                <p className="text-xs text-slate-500">Opponent</p>
              </div>
            </div>

            {/* Date/Time */}
            {match.scheduledDate && (
              <div className="mt-3 flex items-center gap-2 text-sm text-slate-600 dark:text-slate-400">
                <Calendar className="h-4 w-4" />
                {new Date(match.scheduledDate).toLocaleDateString('en-US', { dateStyle: 'full' })} • {new Date(match.scheduledDate).toLocaleTimeString('en-US', { timeStyle: 'short' })}
              </div>
            )}
          </div>

          {/* Arrow */}
          <div className="ml-4">
            <ArrowRight className="hidden sm:block h-6 w-6 text-slate-400" />
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
