'use client'

import { useState, useEffect, useCallback } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import type { Database } from '@/lib/supabase'
import type { DraftSettings } from '@/types/supabase-helpers'
import type { League, Match, Team } from '@/types'
import { LeagueService } from '@/lib/league-service'
import { leagueCommissionerId } from '@/lib/league-commissioner'
import { matchScore } from '@/lib/league-standings'
import { getFormatById } from '@/lib/formats'
import { Button } from '@/components/ui/button'
import { LoadingScreen } from '@/components/ui/loading-states'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Progress } from '@/components/ui/progress'
import {
  Plus, Users, Trophy, Swords, Shield,
  ChevronRight, Trash2, Eye, Clock, Crown
} from 'lucide-react'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle
} from '@/components/ui/alert-dialog'
import { friendlyError } from '@/lib/friendly-error'
import { notify } from '@/lib/notifications'
import Link from 'next/link'
import { SidebarLayout } from '@/components/layout/SidebarLayout'
import { useAuth } from '@/contexts/AuthContext'
import { getPokemonAnimatedUrl, advancePokemonImage } from '@/utils/pokemon'
import { createLogger } from '@/lib/logger'
import { SlotPreview } from '@/components/mock-draft/SlotPreview'
import { auctionNominatorTeamId, isDraftLive, isTournamentPlaceholder, snakeOrderForTurn } from '@/utils/draft'
import { motion } from 'framer-motion'
import { LaunchNotice } from '@/components/dashboard/LaunchNotice'
import { PausedDraftsNudge } from '@/components/dashboard/PausedDraftsNudge'
import { InviteShareButton } from '@/components/draft/InviteShareButton'
import { selectPausedHostedDrafts, type PausableDraft } from '@/lib/paused-drafts'

const log = createLogger('Dashboard')

type DraftRow = Database['public']['Tables']['drafts']['Row']

interface TeamWithDraft {
  id: string
  name: string
  owner_id: string | null
  budget_remaining: number
  draft_order: number
  drafts: DraftRow & { teams?: { count: number }[] }
}

interface DraftSummary {
  draft_id: string
  draft_name: string
  status: DraftRow['status']
  format: DraftRow['format']
  ruleset: string
  format_name?: string
  room_code: string
  host_id: string
  created_at: string
  updated_at: string
  max_teams: number
  teams_joined: number
  pokemon_per_team: number
  current_turn: number | null
  spectator_count: number
  user_team_id: string
  user_team_name: string
  is_host: boolean
  budget_remaining: number
  tiered: boolean
  draft_order: number
  picks_made: number
  progress_percent: number
}

interface UpcomingMatch {
  league: League
  match: Match & { homeTeam: Team; awayTeam: Team }
  userTeamId: string
  userTeamName: string
  opponentTeamId: string
  opponentTeamName: string
  userTeamPicks: { pokemonId: string; pokemonName: string }[]
  opponentTeamPicks: { pokemonId: string; pokemonName: string }[]
}

interface LeagueStanding {
  league: League
  userTeamId: string
  userTeamName: string
  wins: number
  losses: number
  draws: number
  rank: number | null
  currentStreak: string | null
}

interface TeamRoster {
  teamId: string
  teamName: string
  draftName: string
  draftStatus: string
  roomCode: string
  leagueId?: string
  leagueName?: string
  picks: { pokemonId: string; pokemonName: string }[]
}

function buildDraftSummaries(
  teams: TeamWithDraft[],
  pickCounts: Record<string, number>,
  userId: string
): DraftSummary[] {
  return teams.map((team) => {
    const draft = team.drafts
    const settings = (draft.settings ?? {}) as DraftSettings & { scoringSystem?: string }
    const pokemonPerTeam = settings.pokemonPerTeam ?? settings.maxPokemonPerTeam ?? 6
    const picksMade = pickCounts[team.id] ?? 0
    const progress = pokemonPerTeam > 0
      ? Math.min(100, Math.round((picksMade / pokemonPerTeam) * 100))
      : 0

    return {
      draft_id: draft.id,
      draft_name: draft.name,
      status: draft.status,
      format: draft.format,
      ruleset: draft.ruleset,
      format_name: settings.formatId ? getFormatById(settings.formatId)?.name : undefined,
      room_code: draft.room_code ?? '',
      host_id: draft.host_id,
      created_at: draft.created_at,
      updated_at: draft.updated_at,
      max_teams: draft.max_teams,
      teams_joined: draft.teams?.[0]?.count ?? 1, // the user's own team at least
      pokemon_per_team: pokemonPerTeam,
      current_turn: draft.current_turn,
      spectator_count: draft.spectator_count,
      user_team_id: team.id,
      user_team_name: team.name,
      is_host: draft.host_id === userId,
      budget_remaining: team.budget_remaining,
      tiered: settings.scoringSystem === 'tiered',
      draft_order: team.draft_order,
      picks_made: picksMade,
      progress_percent: progress,
    }
  })
}

/** A draft starts with 2 or more teams; the host does not have to fill every seat. */
const readyToStart = (d: DraftSummary) => d.status === 'setup' && d.is_host && d.teams_joined >= 2

/* ── Fade-in animation helpers ── */
const fadeUp = {
  hidden: { opacity: 0, y: 12 },
  visible: (i: number) => ({
    opacity: 1, y: 0,
    transition: { delay: i * 0.04, duration: 0.35, ease: [0.25, 0.1, 0.25, 1] as const },
  }),
}

export default function DashboardPage() {
  const router = useRouter()
  const { user, loading: authLoading } = useAuth()
  const [loading, setLoading] = useState(true)
  const [reload, setReload] = useState(0)
  const [loadError, setLoadError] = useState(false)
  const [drafts, setDrafts] = useState<DraftSummary[]>([])
  // The list below stops at 50; the headline counts every draft, like /profile.
  const [totalDrafts, setTotalDrafts] = useState<number | null>(null)
  const [teamRosters, setTeamRosters] = useState<TeamRoster[]>([])
  const [spectatedDrafts, setSpectatedDrafts] = useState<{ draft_id: string; draft_name: string; status: string; room_code: string }[]>([])
  const [upcomingMatches, setUpcomingMatches] = useState<UpcomingMatch[]>([])
  const [leagueStandings, setLeagueStandings] = useState<LeagueStanding[]>([])
  const [draftHosts, setDraftHosts] = useState<Record<string, string>>({})
  const [fetchError, setFetchError] = useState<string | null>(null)
  const [trades, setTrades] = useState<string[]>([])
  const [turns, setTurns] = useState<string[]>([])
  const [openingTurns, setOpeningTurns] = useState<Record<string, 'mine' | 'waiting'>>({})
  const [pausedHosted, setPausedHosted] = useState<PausableDraft[]>([])
  const [deletingLeagueId, setDeletingLeagueId] = useState<string | null>(null)
  const [deletingDraftId, setDeletingDraftId] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState<'active' | 'completed' | 'all'>('active')
  // In the URL, so the sidebar's Leagues link opens that tab.
  const view = useSearchParams().get('view')
  const dashboardView = view === 'leagues' || view === 'tournaments' ? view : 'drafts'

  const handleDeleteLeague = useCallback(async (leagueId: string) => {
    if (!user) return
    try {
      await LeagueService.deleteLeague(leagueId, user.id)
      // The draft goes too, unless a sister conference still uses it: reload rather than guess.
      setReload(value => value + 1)
      notify.success('League Deleted', 'The league has been removed.')
    } catch (err) {
      notify.error('Failed to Delete', friendlyError(err, 'Could not delete league'))
    } finally {
      setDeletingLeagueId(null)
    }
  }, [user])

  const handleDeleteDraft = useCallback(async (draftId: string, roomCode: string) => {
    if (!user) return
    try {
      const { DraftService } = await import('@/lib/draft-service')
      await DraftService.deleteDraft(roomCode.toLowerCase(), user.id)
      setDrafts(prev => prev.filter(d => d.draft_id !== draftId))
      notify.success('Draft Deleted', 'The draft has been removed.')
    } catch (err) {
      notify.error('Failed to Delete', friendlyError(err, 'Could not delete draft'))
    } finally {
      setDeletingDraftId(null)
    }
  }, [user])

  useEffect(() => {
    const loadDashboardData = async () => {
      if (authLoading) return
      if (!user) { setLoading(false); return }

      setLoading(true)
      setLoadError(false)
      setFetchError(null)
      try {
        if (!supabase) throw new Error('Unavailable')

        const { data: userTeams, error: teamsError } = await supabase
          .from('teams')
          .select(`
            id, name, owner_id, budget_remaining, draft_order,
            drafts!inner(id, name, status, format, ruleset, room_code, host_id,
              created_at, updated_at, max_teams, current_turn, spectator_count, settings, deleted_at, teams(count))
          `)
          .eq('owner_id', user.id)
          .is('drafts.deleted_at', null)
          .order('drafts(updated_at)', { ascending: false })
          .limit(50)

        if (teamsError) throw teamsError

        const teams = ((userTeams ?? []) as unknown as TeamWithDraft[])
          .filter(t => !isTournamentPlaceholder(t.drafts?.settings))
        const teamIds = teams.map(t => t.id)
        let pickCounts: Record<string, number> = {}

        if (teamIds.length > 0) {
          const { data: picks, error: picksError } = await supabase
            .from('picks').select('team_id, pokemon_id, pokemon_name, pick_order').in('team_id', teamIds)
          if (picksError) throw picksError
          if (picks) {
            pickCounts = picks.reduce<Record<string, number>>((acc, pick) => {
              acc[pick.team_id] = (acc[pick.team_id] ?? 0) + 1
              return acc
            }, {})

            // Build team rosters grouped by team
            const picksByTeam = picks.reduce<Record<string, { pokemonId: string; pokemonName: string; pickOrder: number }[]>>((acc, pick) => {
              if (!acc[pick.team_id]) acc[pick.team_id] = []
              acc[pick.team_id].push({ pokemonId: pick.pokemon_id, pokemonName: pick.pokemon_name, pickOrder: pick.pick_order })
              return acc
            }, {})

            const rosters: TeamRoster[] = teams
              .filter(t => (picksByTeam[t.id]?.length ?? 0) > 0)
              .map(t => ({
                teamId: t.id,
                teamName: t.name,
                draftName: t.drafts.name,
                draftStatus: t.drafts.status,
                roomCode: t.drafts.room_code ?? '',
                picks: (picksByTeam[t.id] ?? [])
                  .sort((a, b) => a.pickOrder - b.pickOrder)
                  .map(p => ({ pokemonId: p.pokemonId, pokemonName: p.pokemonName })),
              }))
            setTeamRosters(rosters)
          }
        }

        setFetchError(null)
        const draftSummaries = buildDraftSummaries(teams, pickCounts, user.id)
        setDrafts(draftSummaries)
        if ((userTeams ?? []).length < 50) setTotalDrafts(null)
        else {
          const { data: all } = await supabase
            .from('teams').select('id, drafts!inner(settings)').eq('owner_id', user.id).is('drafts.deleted_at', null)
          setTotalDrafts(all ? (all as unknown as { drafts: { settings: unknown } }[]).filter(t => !isTournamentPlaceholder(t.drafts?.settings)).length : null)
        }

        // Paused drafts this user hosts (in-app nudge). Separate query: a host may not own a team.
        const { data: pausedRows, error: pausedError } = await supabase
          .from('drafts')
          .select('id, name, status, host_id, room_code, updated_at')
          .eq('host_id', user.id)
          .eq('status', 'paused')
          .is('deleted_at', null)
          .limit(50)
        if (pausedError) log.error('Failed to load paused drafts:', pausedError)
        setPausedHosted((pausedRows ?? []) as PausableDraft[])

        // Spectated drafts
        const participantDraftIds = new Set(draftSummaries.map(d => d.draft_id))
        const { data: spectatorRows } = await supabase
          .from('participants')
          .select('draft_id, drafts!inner(id, name, status, room_code, deleted_at)')
          .eq('user_id', user.id)
          .is('team_id', null)
          .is('drafts.deleted_at', null)

        if (spectatorRows) {
          const unique = spectatorRows
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            .map((r: any) => ({
              draft_id: r.drafts.id as string,
              draft_name: r.drafts.name as string,
              status: r.drafts.status as string,
              room_code: r.drafts.room_code as string,
            }))
            .filter(d => !participantDraftIds.has(d.draft_id))
          setSpectatedDrafts(unique)
        }

        // League data
        try {
          const [matches, standings] = await Promise.all([
            LeagueService.getUpcomingMatches(user.id),
            LeagueService.getUserLeagueStandings(user.id),
          ])
          setUpcomingMatches(matches)
          setLeagueStandings(standings)
          if (standings.length) {
            const { data: hosts, error: hostsError } = await supabase
              .from('drafts').select('id, host_id').in('id', standings.map(s => s.league.draftId))
            if (hostsError) log.error('Failed to load league hosts:', hostsError)
            setDraftHosts(Object.fromEntries((hosts ?? []).map(d => [d.id, d.host_id])))
          }
          if (teamIds.length && supabase) {
            const { data, error } = await supabase.from('trades' as never)
              .select('league_id').in('team_b_id', teamIds).eq('status', 'proposed')
            if (error) setFetchError('Trade inbox unavailable. Open your league to check offers.')
            setTrades((data ?? []).map((row: { league_id: string }) => row.league_id))
          }
        } catch (err) {
          setFetchError('Could not load your leagues and matches.')
          // The drafts above did load: keep them on the page next to the notice.
          log.error('Failed to load league data:', err)
        }
      } catch {
        setLoadError(true)
        setFetchError('An unexpected error occurred. Please try again.')
        setDrafts([])
      } finally {
        setLoading(false)
      }
    }

    loadDashboardData()
  }, [authLoading, user, reload])

  useEffect(() => {
    const client = supabase
    const ids = drafts.filter(d => (d.format === 'snake' || d.format === 'auction') && d.status === 'active').map(d => d.draft_id)
    setTurns([])
    setOpeningTurns({})
    const viewer = user?.id
    if (!client || !ids.length || !viewer) return
    let generation = 0
    let stopped = false
    async function refresh() {
      if (!client || document.hidden) return
      const request = ++generation
      const [rooms, teams] = await Promise.all([
        client.from('drafts').select('id,current_turn,status,format').in('id', ids).is('deleted_at', null),
        client.from('teams').select('draft_id,id,draft_order,owner_id').in('draft_id', ids),
      ])
      if (stopped || request !== generation) return
      const opening = (rooms.data ?? []).filter(r => r.status === 'active' && r.current_turn === 1).map(r => r.id)
      // A viewer's empty roster alone doesn't establish that the entire room is empty.
      const auctionIds = (rooms.data ?? []).filter(r => opening.includes(r.id) && r.format === 'auction').map(r => r.id)
      const [picks, auctions] = await Promise.all([
        opening.length ? client.from('picks').select('draft_id').in('draft_id', opening) : null,
        auctionIds.length ? client.from('auctions').select('draft_id').eq('status', 'active').in('draft_id', auctionIds) : null,
      ])
      if (stopped || request !== generation) return
      const first: Record<string, 'mine' | 'waiting'> = {}
      const mine: string[] = []
      for (const d of drafts) {
        if (!ids.includes(d.draft_id) || !d.room_code || rooms.error || teams.error) continue
        const room = rooms.data?.find(r => r.id === d.draft_id)
        if (room?.status !== 'active' || room.format !== d.format || !room.current_turn) continue
        const members = teams.data?.filter(t => t.draft_id === d.draft_id) ?? []
        const me = members.find(t => t.id === d.user_team_id && t.owner_id === viewer)
        if (!me || room.current_turn > members.length * d.pokemon_per_team) continue
        let isMine: boolean
        if (room.format === 'auction') {
          if (room.current_turn !== 1 || !auctions?.data || auctions.error || auctions.data.some(a => a.draft_id === room.id)) continue
          if (members.some(t => t.draft_order == null) || new Set(members.map(t => t.draft_order)).size !== members.length) continue
          isMine = auctionNominatorTeamId(1, members.map(t => ({ id: t.id, draftOrder: t.draft_order }))) === me.id
        } else {
          const order = snakeOrderForTurn(room.current_turn, members.length)
          const current = members.filter(t => t.draft_order === order)
          if (order == null || current.length !== 1) continue
          isMine = current[0].id === me.id
        }
        if (room.current_turn === 1) {
          if (!picks?.data || picks.error || picks.data.some(p => p.draft_id === room.id)) continue
          first[d.draft_id] = isMine ? 'mine' : 'waiting'
        }
        if (isMine) mine.push(d.draft_id)
      }
      setTurns(mine)
      setOpeningTurns(first)
    }
    void refresh()
    const timer = setInterval(refresh, 15000)
    window.addEventListener('focus', refresh)
    return () => { stopped = true; clearInterval(timer); window.removeEventListener('focus', refresh) }
  }, [drafts, user?.id])

  /* ── Loading ── */
  if (authLoading || loading) {
    return (
      <SidebarLayout>
        <LoadingScreen title="Loading..." waitingForSignIn={authLoading} />
      </SidebarLayout>
    )
  }

  /* ── Not authenticated ── */
  if (!user) {
    return (
      <SidebarLayout>
        <div className="min-h-[60vh] flex items-center justify-center p-4">
          <Card className="max-w-sm w-full text-center">
            <CardContent className="p-[var(--card-pad)] space-y-4">
              <div className="mx-auto w-12 h-12 rounded-full bg-primary/10 flex items-center justify-center">
                <Trophy className="h-6 w-6 text-primary" />
              </div>
              <div>
                <h2 className="section-heading">Sign in to continue</h2>
                <p className="text-sm text-muted-foreground mt-1">View your drafts and league activity.</p>
              </div>
              <Button asChild variant="brand" className="w-full">
                <Link href="/sign-in">Sign In</Link>
              </Button>
            </CardContent>
          </Card>
        </div>
      </SidebarLayout>
    )
  }

  if (loadError) {
    return (
      <SidebarLayout>
        <div role="alert" className="max-w-lg mx-auto p-8 space-y-4">
          <h1 className="page-title">Could not load your dashboard</h1>
          <p>Your saved records are unavailable right now. Please try again.</p>
          <Button onClick={() => setReload(value => value + 1)}>Retry</Button>
        </div>
      </SidebarLayout>
    )
  }

  const displayName = user.user_metadata?.display_name || user.email?.split('@')[0] || 'Trainer'
  const activeDrafts = drafts.filter(d => d.status === 'active' || d.status === 'setup' || d.status === 'paused')
  const liveDrafts = activeDrafts.filter(d => isDraftLive(d.status, d.updated_at))
  const myTurn = liveDrafts.find(d => d.room_code && turns.includes(d.draft_id))
  const stalledOpeners = activeDrafts.filter(d =>
    !isDraftLive(d.status, d.updated_at) && openingTurns[d.draft_id] === 'mine'
  )
  const trade = leagueStandings.find(s => trades.includes(s.league.id))
  const nextMatch = upcomingMatches
    .filter(m => m.match.status === 'scheduled' || m.match.status === 'in_progress')
    .sort((a,b) => Number(b.match.status === 'in_progress') - Number(a.match.status === 'in_progress') ||
      (a.match.scheduledDate ?? '~').localeCompare(b.match.scheduledDate ?? '~'))[0]
  const featuredRoom = myTurn ?? (trade || nextMatch ? undefined : liveDrafts.find(d => d.room_code) ??
    activeDrafts.find(d => readyToStart(d) && d.room_code) ??
    activeDrafts.find(d => d.status === 'setup' && d.is_host && d.room_code))
  const roomLabel = featuredRoom?.status === 'setup' ? 'setup' : 'live'
  const nomination = myTurn?.format === 'auction'
  const auctionHint = 'Select a Pokémon from the pool, review the starting bid and tap Start Auction to open bidding.'
  const roomAction = nomination ? 'Nominate first' : myTurn ? 'Make your pick' : roomLabel === 'setup' ? 'Open draft room' : 'Return to draft'
  const featuredPicks = teamRosters.find(t => t.teamId === featuredRoom?.user_team_id)?.picks
  const pausedNudge = selectPausedHostedDrafts(pausedHosted, user.id)
  const completedDrafts = drafts.filter(d => d.status === 'completed')
  const totalWins = leagueStandings.reduce((sum, s) => sum + s.wins, 0)
  const totalLosses = leagueStandings.reduce((sum, s) => sum + s.losses, 0)
  const activeCompetitionCount = leagueStandings.filter(s => s.league.status === 'active').length
  const winRate = totalWins + totalLosses > 0
    ? Math.round((totalWins / (totalWins + totalLosses)) * 100)
    : null

  /* ── Status badge helper ── */
  const statusBadge = (status: string) => {
    const map: Record<string, { label: string; variant: 'default' | 'secondary' | 'outline' | 'success' | 'live' }> = {
      setup: { label: 'Setup', variant: 'outline' },
      active: { label: 'Active', variant: 'secondary' },
      live: { label: 'Live', variant: 'live' },
      idle: { label: 'Idle', variant: 'outline' },
      completed: { label: 'Completed', variant: 'secondary' },
      paused: { label: 'Paused', variant: 'outline' },
      scheduled: { label: 'Scheduled', variant: 'outline' },
      in_progress: { label: 'In Progress', variant: 'live' },
    }
    const c = map[status] || map.setup
    return <Badge variant={c.variant} size="sm">{c.label}</Badge>
  }

  /* ── Pokemon sprite row ── */
  const SpriteRow = ({ picks, max = 6 }: { picks: { pokemonId: string; pokemonName: string }[]; max?: number }) => (
    <div className="flex items-center gap-0.5">
      {picks.slice(0, max).map((p) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={p.pokemonId}
          src={getPokemonAnimatedUrl(p.pokemonId, p.pokemonName)}
          alt={p.pokemonName}
          className="w-7 h-7 pixelated"
          loading="lazy"
          onError={(e) => { advancePokemonImage(e.currentTarget, p.pokemonId, p.pokemonName) }}
        />
      ))}
    </div>
  )

  return (
    <SidebarLayout>
      <div className="page-container space-y-4 sm:space-y-6">

        {/* Header */}
        <motion.div
          className="flex flex-col sm:flex-row sm:items-end justify-between gap-4"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.3 }}
        >
          <div>
            <p className="text-xs text-muted-foreground mb-1">Welcome back, {displayName}</p>
            <h1 className="page-title [overflow-wrap:anywhere]">Today</h1>
          </div>
          <div className="flex flex-wrap gap-2 [&_a]:h-11">
            {dashboardView !== 'tournaments' && (
              <>
                <Button size="sm" variant="outline" className="text-xs" asChild>
                  <Link href="/join-draft">Join Draft</Link>
                </Button>
                <Button size="sm" className="text-xs" asChild>
                  <Link href="/create-draft">
                    <Plus className="h-3.5 w-3.5 mr-1" />
                    New Draft
                  </Link>
                </Button>
              </>
            )}
            {dashboardView === 'tournaments' && (
              <>
                <Button size="sm" variant="outline" className="text-xs" asChild>
                  <Link href="/join-tournament">Join Tournament</Link>
                </Button>
                <Button size="sm" className="text-xs" asChild>
                  <Link href="/create-tournament">
                    <Swords className="h-3.5 w-3.5 mr-1" />
                    New Tournament
                  </Link>
                </Button>
              </>
            )}
          </div>
        </motion.div>

        {/* ═══════════════════ Error ═══════════════════ */}
        {fetchError && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-2 p-3 bg-destructive/10 border border-destructive/20 rounded-lg text-sm text-destructive">
            {fetchError}
            <Button variant="outline" size="sm" className="min-h-11 text-foreground sm:min-h-9" onClick={() => setReload(value => value + 1)}>Retry</Button>
          </div>
        )}

        {/* ═══════════════════ Paused draft nudge ═══════════════════ */}
        <PausedDraftsNudge drafts={pausedNudge.shown} hiddenCount={pausedNudge.hiddenCount} />

        {!myTurn && stalledOpeners.map(d => (
          <section key={d.draft_id} aria-label={d.format === 'auction' ? 'First nomination reminder' : 'Opening pick reminder'} className="flex flex-col gap-3 rounded-xl border border-l-4 border-l-primary bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 [overflow-wrap:anywhere]">
              <h2 className="section-heading">You {d.format === 'auction' ? 'nominate' : 'pick'} first in {d.draft_name}</h2>
              <p className="text-sm text-muted-foreground">{d.format === 'auction' ? auctionHint : 'No picks yet. Select a Pokémon from the pool and confirm your pick to pass the turn.'}</p>
            </div>
            <Button asChild className="h-11 shrink-0">
              <Link href={'/draft/' + d.room_code.toLowerCase()}>{d.format === 'auction' ? 'Nominate first' : 'Make the first pick'}</Link>
            </Button>
          </section>
        ))}

        {(featuredRoom || trade || nextMatch) && (
          <section aria-label="Up next" className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-xl bg-[#102239] text-white [&_.text-muted-foreground]:text-slate-300 [&_a]:bg-[#ff7596] [&_a]:text-[#240811] p-4 sm:p-5 [overflow-wrap:anywhere]">
            {featuredRoom ? (
              <>
                <div className="min-w-0 space-y-2">
                  <div className="flex items-center flex-wrap gap-2 text-sm">
                    {myTurn ? <strong className="text-[#ff92ac]">{nomination ? 'Your nomination' : 'Your pick'}</strong> : statusBadge(roomLabel)}
                    <span className="text-muted-foreground">{featuredRoom.format_name ?? featuredRoom.ruleset}</span>
                  </div>
                  <h2 className="text-xl font-bold tracking-tight break-words">{featuredRoom.draft_name}</h2>
                  <p className="text-sm break-words">
                    {featuredRoom.user_team_name} · {featuredRoom.status === 'setup'
                      ? `${featuredRoom.teams_joined}/${featuredRoom.max_teams} joined${readyToStart(featuredRoom) ? ' · Ready to start' : ''}`
                      : `${featuredRoom.picks_made}/${featuredRoom.pokemon_per_team} picks`}
                    {featuredRoom.status !== 'setup' && !featuredRoom.tiered && ` · ${featuredRoom.budget_remaining} pts left`}
                  </p>
                  {myTurn && openingTurns[myTurn.draft_id] === 'mine' && (
                    <p className="text-sm">{nomination ? auctionHint : 'You pick first. Select a Pokémon from the pool and confirm your pick to start the draft.'}</p>
                  )}
                  {featuredPicks && <SpriteRow picks={featuredPicks} />}

                </div>
                <Button asChild className="shrink-0 h-11">
                  <Link href={`/draft/${featuredRoom.room_code.toLowerCase()}`}>
                    {roomAction}
                  </Link>
                </Button>
              </>
            ) : trade ? (
              <>
                <div><p className="text-sm text-slate-300">Incoming trade</p>
                  <h2 className="text-xl font-bold">{trade.league.name}</h2></div>
                <Button asChild className="h-11"><Link href={'/league/' + trade.league.id + '/trades'}>Review offer</Link></Button>
              </>
            ) : nextMatch && (
              <>
                <div className="min-w-0 space-y-2">
                  <p className="text-sm text-muted-foreground break-words">{nextMatch.league.name} · Week {nextMatch.match.weekNumber}</p>
                  <h2 className="text-xl font-bold tracking-tight break-words">{nextMatch.userTeamName} vs {nextMatch.opponentTeamName}</h2>
                  <SpriteRow picks={nextMatch.opponentTeamPicks} />
                </div>
                <Button asChild className="shrink-0 h-11">
                  <Link href={nextMatch.league.leagueType === 'knockout' ? '/tournament/' + nextMatch.league.id : nextMatch.match.status === 'in_progress' ? '/league/' + nextMatch.league.id : `/league/${nextMatch.league.id}/prep?team=${nextMatch.userTeamId}&opponent=${nextMatch.opponentTeamId}`}>
                    {nextMatch.league.leagueType === 'knockout' ? 'View bracket' : nextMatch.match.status === 'in_progress' ? 'View match' : 'Prep matchup'}
                  </Link>
                </Button>
              </>
            )}
          </section>
        )}

        {myTurn && trade && <Link className="block rounded-xl border bg-card p-4 font-semibold" href={'/league/' + trade.league.id + '/trades'}>Review trade · {trade.league.name} →</Link>}
        <LaunchNotice userId={user.id} />
        <details><summary className="cursor-pointer py-2 text-sm text-muted-foreground">Season &amp; career stats</summary>
        <dl id="tour-stats" className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-2 border-y py-3 sm:py-4">
          {[
            { label: 'Total Drafts', value: totalDrafts ?? drafts.length },
            { label: 'Live drafts', value: liveDrafts.length },
            { label: 'Active competitions', value: activeCompetitionCount },
            { label: 'Win rate', value: winRate === null ? '—' : `${winRate}%`,
              record: winRate === null ? null : `${totalWins}W ${totalLosses}L` },
          ].map(stat => (
            <div key={stat.label} className="max-sm:flex max-sm:items-center max-sm:justify-between gap-1">
              <dt className="text-xs text-muted-foreground">{stat.label}</dt>
              <dd className="font-bold text-base sm:text-xl tabular-nums">
                {stat.value}
                {stat.record && <span className="hidden sm:inline ml-2 text-xs font-normal text-muted-foreground">{stat.record}</span>}
              </dd>
            </div>
          ))}
        </dl></details>

        {/* ═══════════════════ View Tabs ═══════════════════ */}
        <Tabs id="tour-view-tabs" value={dashboardView} onValueChange={(v) => window.history.replaceState(null, '', `/dashboard?view=${v}`)}>
          <TabsList className="max-sm:grid max-sm:grid-cols-[1fr_1fr_1.4fr] max-sm:h-auto max-sm:[&>button]:h-11 max-sm:[&>button]:px-1">
            <TabsTrigger value="drafts" className="gap-1 sm:gap-1.5 max-sm:[&>svg]:hidden">
              <Trophy className="h-3.5 w-3.5" />
              Drafts
              {drafts.length > 0 && <Badge variant="secondary" size="sm" className="hidden sm:inline-flex ml-1 text-[10px] px-1.5">{drafts.length}</Badge>}
            </TabsTrigger>
            <TabsTrigger value="leagues" className="gap-1 sm:gap-1.5 max-sm:[&>svg]:hidden">
              <Shield className="h-3.5 w-3.5" />
              Leagues
              {leagueStandings.filter(s => s.league.leagueType !== 'knockout').length > 0 && (
                <Badge variant="secondary" size="sm" className="hidden sm:inline-flex ml-1 text-[10px] px-1.5">
                  {leagueStandings.filter(s => s.league.leagueType !== 'knockout').length}
                </Badge>
              )}
            </TabsTrigger>
            <TabsTrigger value="tournaments" className="gap-1 sm:gap-1.5 max-sm:[&>svg]:hidden">
              <Swords className="h-3.5 w-3.5" />
              Tournaments
              {leagueStandings.filter(s => s.league.leagueType === 'knockout').length > 0 && (
                <Badge variant="secondary" size="sm" className="hidden sm:inline-flex ml-1 text-[10px] px-1.5">
                  {leagueStandings.filter(s => s.league.leagueType === 'knockout').length}
                </Badge>
              )}
            </TabsTrigger>
          </TabsList>

          {/* ═══════════════════ DRAFTS TAB ═══════════════════ */}
          <TabsContent value="drafts" className="mt-4 space-y-6">
            {/* My Drafts */}
            <div className="space-y-1 sm:space-y-3" id="tour-drafts">
              <div className="flex items-center justify-between">
                <h2 className="section-heading">My Drafts</h2>
                {drafts.length > 0 && (
                  <Link className="ml-auto sm:mr-3 inline-flex items-center min-h-10 text-sm text-primary font-medium hover:underline" href="/mock-draft">Practice draft</Link>
                )}
                {drafts.length > 0 && (
                  <span className="hidden sm:inline text-[11px] font-medium text-muted-foreground tabular-nums">{drafts.length} total</span>
                )}
              </div>

              {drafts.length === 0 ? (
                <div className="grid lg:grid-cols-2 gap-6 items-center">
                  <div className="space-y-3">
                    <h3 className="font-bold text-xl tracking-tight">Ready for your first draft?</h3>
                    <p className="text-sm text-muted-foreground max-w-sm">
                      Pick a public room or try a practice draft. In a snake draft the order reverses every round.
                    </p>
                    <Button variant="outline" asChild><Link href="/lobby">Browse public rooms</Link></Button>
                  </div>
                  <SlotPreview />
                </div>
              ) : (
                <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as typeof activeTab)}>
                  <TabsList className="max-sm:grid max-sm:grid-cols-[1fr_1fr_0.65fr] max-sm:h-auto max-sm:bg-transparent max-sm:p-0 max-sm:[&>button]:h-11 max-sm:[&>button]:px-0 max-sm:[&>button]:whitespace-normal max-sm:[&>button]:shadow-none max-sm:[&>button]:rounded-none max-sm:[&>button]:border-b-2 max-sm:[&>button]:border-transparent max-sm:[&>button[aria-selected=true]]:border-primary">
                    <TabsTrigger value="active">Unfinished ({activeDrafts.length})</TabsTrigger>
                    <TabsTrigger value="completed">Completed ({completedDrafts.length})</TabsTrigger>
                    <TabsTrigger value="all">All ({drafts.length})</TabsTrigger>
                  </TabsList>

                  {(['active', 'completed', 'all'] as const).map(tab => {
                    const list = tab === 'active' ? activeDrafts : tab === 'completed' ? completedDrafts : drafts
                    return (
                      <TabsContent key={tab} value={tab} className="mt-3">
                        {list.length === 0 ? (
                          <p className="text-center py-8 text-sm text-muted-foreground">
                            No {tab === 'active' ? 'unfinished' : tab === 'completed' ? 'completed' : ''} drafts.
                          </p>
                        ) : (
                          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                            {list.map((draft, i) => (
                              <motion.div key={draft.draft_id} custom={i} variants={fadeUp} initial="hidden" animate="visible">
                                <Card
                                  className="card-interactive group relative"
                                >
                                  <CardContent className="p-4 space-y-3">
                                    {/* Title row */}
                                    <div className="flex items-start justify-between gap-2">
                                      <div className="min-w-0">
                                        <div className="flex items-center gap-1.5">
                                          <Link href={`/draft/${draft.room_code.toLowerCase()}`}
                                            className="font-semibold text-sm truncate after:absolute after:inset-0 focus-visible:underline">
                                            {draft.draft_name}
                                          </Link>
                                          {draft.is_host && <Badge variant="host" size="sm" className="shrink-0">Host</Badge>}
                                        </div>
                                        <p className="text-xs text-muted-foreground mt-0.5 [overflow-wrap:anywhere]">
                                          <span className="font-mono slashed-zero">{draft.room_code}</span>
                                          <span className="mx-1">&middot;</span>
                                          {draft.user_team_name}
                                        </p>
                                      </div>
                                      <div className="flex items-center gap-1 shrink-0">
                                        {statusBadge(draft.status !== 'active' ? draft.status :
                                          isDraftLive(draft.status, draft.updated_at) ? 'live' : 'idle')}
                                        {draft.is_host && (
                                          <button
                                            className="relative p-1 rounded hover:bg-destructive/10 text-muted-foreground hover:text-destructive focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
                                            title="Delete draft"
                                            onClick={(e) => { e.stopPropagation(); setDeletingDraftId(draft.draft_id) }}
                                          >
                                            <Trash2 className="h-3.5 w-3.5" />
                                          </button>
                                        )}
                                      </div>
                                    </div>

                                    {openingTurns[draft.draft_id] === 'waiting' && (
                                      <p className="text-sm text-muted-foreground">{draft.format === 'auction' ? 'Waiting for the first nomination. Open the room to follow bidding.' : 'Waiting for the first pick. Open the room to build your queue.'}</p>
                                    )}
                                    {myTurn && myTurn.draft_id !== draft.draft_id && openingTurns[draft.draft_id] === 'mine' && (
                                      <p className="text-sm font-semibold text-primary">You {draft.format === 'auction' ? 'nominate' : 'pick'} first. Open the room to choose a Pokémon.</p>
                                    )}

                                    {/* Progress bar */}
                                    {draft.status !== 'setup' && (
                                      <div className="space-y-1">
                                        <div className="flex items-center justify-between text-xs">
                                          <span className="text-muted-foreground">
                                            {draft.picks_made}/{draft.pokemon_per_team} picks
                                          </span>
                                          <span className="font-medium tabular-nums">{draft.progress_percent}%</span>
                                        </div>
                                        <Progress value={draft.progress_percent} className="h-1.5" />
                                      </div>
                                    )}

                                    {readyToStart(draft) && (
                                      <div className="flex items-center justify-between gap-2">
                                        <p className="text-sm font-semibold">Ready to start</p>
                                        <Button asChild size="sm" className="relative min-h-11 sm:min-h-9">
                                          <Link href={`/draft/${draft.room_code.toLowerCase()}`} aria-label={`Open ${draft.draft_name}`}>Open</Link>
                                        </Button>
                                      </div>
                                    )}

                                    {draft.is_host && draft.status === 'setup' && draft.room_code && draft.teams_joined < draft.max_teams && (
                                      <div className="relative w-fit max-w-full">
                                        <InviteShareButton
                                          draftId={draft.draft_id}
                                          roomCode={draft.room_code}
                                          formatName={draft.format_name}
                                          draftType={draft.format}
                                          maxTeams={draft.max_teams}
                                          seatsFilled={draft.teams_joined}
                                        />
                                      </div>
                                    )}

                                    {/* Stats row */}
                                    <div className="flex items-center gap-4 text-xs">
                                      <div className="flex items-center gap-1 text-muted-foreground">
                                        <Clock className="h-3 w-3" />
                                        <span className="capitalize">{draft.format}</span>
                                      </div>
                                      <div className="flex items-center gap-1 text-muted-foreground">
                                        <Users className="h-3 w-3" />
                                        <span>{draft.status === 'setup' ? `${draft.teams_joined}/${draft.max_teams} joined` : `${draft.max_teams} teams`}</span>
                                      </div>
                                      <div className="flex-1" />
                                      <span className="font-medium tabular-nums text-foreground">
                                        {draft.tiered ? 'Tiered' : `${draft.budget_remaining} pts`}
                                      </span>
                                    </div>
                                  </CardContent>
                                </Card>
                              </motion.div>
                            ))}
                          </div>
                        )}
                      </TabsContent>
                    )
                  })}
                </Tabs>
              )}
            </div>

            {/* My Teams */}
            {teamRosters.length > 0 && (
              <div className="space-y-3">
                <h2 className="section-heading flex items-center gap-2">
                  <Users className="h-4 w-4 text-primary" />
                  My Teams
                </h2>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                  {teamRosters.map(roster => (
                    <Card
                      key={roster.teamId}
                      className="card-interactive group"
                      onClick={() => router.push(`/draft/${roster.roomCode.toLowerCase()}`)}
                    >
                      <CardContent className="p-4 space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-semibold text-sm truncate">{roster.teamName}</p>
                            <p className="text-xs text-muted-foreground mt-0.5">
                              {roster.draftName}
                              <span className="mx-1">&middot;</span>
                              {roster.picks.length} {roster.picks.length === 1 ? 'pick' : 'picks'}
                            </p>
                          </div>
                          {statusBadge(roster.draftStatus)}
                        </div>
                        <div className="flex items-center gap-1 flex-wrap">
                          {roster.picks.map((p) => (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              key={p.pokemonId}
                              src={getPokemonAnimatedUrl(p.pokemonId, p.pokemonName)}
                              alt={p.pokemonName}
                              title={p.pokemonName.charAt(0).toUpperCase() + p.pokemonName.slice(1)}
                              className="w-10 h-10 pixelated"
                              loading="lazy"
                              onError={(e) => { advancePokemonImage(e.currentTarget, p.pokemonId, p.pokemonName) }}
                            />
                          ))}
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              </div>
            )}

            {/* Spectating */}
            {spectatedDrafts.filter(d => d.status !== 'completed').length > 0 && (
              <div className="space-y-3">
                <h2 className="section-heading flex items-center gap-2">
                  <Eye className="h-4 w-4 text-primary" />
                  Spectating
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {spectatedDrafts.filter(d => d.status !== 'completed').map(d => (
                    <Card
                      key={d.draft_id}
                      className="card-interactive"
                      onClick={() => router.push(`/draft/${d.room_code.toLowerCase()}?spectator=true`)}
                    >
                      <CardContent className="p-4 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-medium text-sm truncate">{d.draft_name}</p>
                          <p className="text-xs text-muted-foreground font-mono slashed-zero mt-0.5">{d.room_code}</p>
                        </div>
                        {statusBadge(d.status)}
                      </CardContent>
                    </Card>
                  ))}
                </div>
              </div>
            )}
          </TabsContent>

          {/* ═══════════════════ LEAGUES TAB ═══════════════════ */}
          <TabsContent value="leagues" className="mt-4 space-y-6">
            {/* Upcoming Matches */}
            {upcomingMatches.length > 0 && (
              <div className="space-y-3" id="tour-matches">
                <div className="flex items-center justify-between">
                  <h2 className="section-heading flex items-center gap-2">
                    <Swords className="h-4 w-4 text-primary" />
                    This Week
                  </h2>
                  <Badge variant="outline" size="sm" className="font-semibold tabular-nums">
                    {upcomingMatches.length} {upcomingMatches.length === 1 ? 'match' : 'matches'}
                  </Badge>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                  {upcomingMatches.map(matchup => {
                    const isHome = matchup.match.homeTeamId === matchup.userTeamId
                    const userScore = matchScore(matchup.match)[isHome ? 0 : 1]
                    const opponentScore = matchScore(matchup.match)[isHome ? 1 : 0]

                    return (
                      <Card
                        key={matchup.match.id}
                        className="card-interactive group"
                        onClick={() => router.push(`/league/${matchup.league.id}/team/${matchup.opponentTeamId}`)}
                      >
                        <CardContent className="p-4 space-y-3">
                          <div className="flex items-center justify-between">
                            <p className="text-xs text-muted-foreground truncate max-w-[60%]">
                              {matchup.league.name} &middot; Week {matchup.league.currentWeek}
                            </p>
                            {statusBadge(matchup.match.status)}
                          </div>

                          {/* VS layout */}
                          <div className="flex items-center gap-3">
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-semibold truncate">{matchup.userTeamName}</p>
                              <SpriteRow picks={matchup.userTeamPicks} />
                            </div>

                            {matchup.match.status === 'completed' ? (
                              <div className="shrink-0 flex items-center gap-1 bg-muted/50 rounded-lg px-3 py-1.5">
                                <span className="text-xl font-bold tabular-nums tracking-tight">{userScore}</span>
                                <span className="text-muted-foreground/40 text-xs font-bold mx-0.5">-</span>
                                <span className="text-xl font-bold tabular-nums tracking-tight">{opponentScore}</span>
                              </div>
                            ) : (
                              <div className="shrink-0 px-3">
                                <span className="text-[10px] font-bold text-muted-foreground/50 uppercase tracking-wider">vs</span>
                              </div>
                            )}

                            <div className="flex-1 min-w-0 text-right">
                              <p className="text-sm font-semibold truncate">{matchup.opponentTeamName}</p>
                              <div className="flex justify-end">
                                <SpriteRow picks={matchup.opponentTeamPicks} />
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center justify-end text-xs text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity">
                            View matchup <ChevronRight className="h-3 w-3 ml-0.5" />
                          </div>
                        </CardContent>
                      </Card>
                    )
                  })}
                </div>
              </div>
            )}

            {/* League Standings */}
            {leagueStandings.filter(s => s.league.leagueType !== 'knockout').length > 0 ? (
              <div className="space-y-3" id="tour-leagues">
                <h2 className="section-heading flex items-center gap-2">
                  <Shield className="h-4 w-4 text-primary" />
                  My Leagues
                </h2>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                  {leagueStandings.filter(s => s.league.leagueType !== 'knockout').map(standing => {
                    const isCommissioner = !!user && leagueCommissionerId(standing.league.settings, draftHosts[standing.league.draftId]) === user.id
                    const totalGames = standing.wins + standing.losses + standing.draws
                    const wPct = totalGames > 0 ? Math.round((standing.wins / totalGames) * 100) : 0
                    const leagueUrl = `/league/${standing.league.id}`

                    return (
                      <Card
                        key={standing.league.id}
                        className="card-interactive group"
                        onClick={() => router.push(leagueUrl)}
                      >
                        <CardContent className="p-4 space-y-3">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <p className="font-semibold text-sm truncate">{standing.league.name}</p>
                                {isCommissioner && (
                                  <Crown className="h-3 w-3 text-amber-500 shrink-0" />
                                )}
                              </div>
                              <p className="text-xs text-muted-foreground mt-0.5">
                                {standing.userTeamName} &middot; Week {standing.league.currentWeek}/{standing.league.totalWeeks}
                              </p>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              {statusBadge(standing.league.status)}
                              {/* Only the draft host may delete a league (deleteLeague and RLS). */}
                              {!!user && draftHosts[standing.league.draftId] === user.id && (
                                <button
                                  className="p-1 rounded hover:bg-destructive/10 text-muted-foreground hover:text-destructive transition-colors opacity-0 group-hover:opacity-100"
                                  title="Delete league"
                                  onClick={(e) => { e.stopPropagation(); setDeletingLeagueId(standing.league.id) }}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-4">
                            <span className="text-2xl font-bold tabular-nums tracking-tight">
                              {standing.wins}-{standing.losses}
                              {standing.draws > 0 && <span className="text-lg">-{standing.draws}</span>}
                            </span>

                            {standing.rank && (
                              <Badge variant="outline" size="sm" className="tabular-nums">
                                #{standing.rank}
                              </Badge>
                            )}

                            {standing.currentStreak && (
                              <span className={`text-xs font-semibold ${
                                standing.currentStreak.startsWith('W') ? 'text-green-600 dark:text-green-400' :
                                standing.currentStreak.startsWith('L') ? 'text-red-500 dark:text-red-400' :
                                'text-muted-foreground'
                              }`}>
                                {standing.currentStreak}
                              </span>
                            )}

                            <div className="flex-1" />
                            <span className="text-xs text-muted-foreground tabular-nums">{wPct}% WR</span>
                          </div>

                          <Progress
                            value={Math.round((standing.league.currentWeek / standing.league.totalWeeks) * 100)}
                            className="h-1"
                          />
                        </CardContent>
                      </Card>
                    )
                  })}
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center py-8 text-center">
                <div className="w-12 h-12 rounded-full bg-muted flex items-center justify-center mb-4">
                  <Trophy className="h-6 w-6 text-muted-foreground" />
                </div>
                <p className="font-semibold text-base">No leagues yet</p>
                <p className="text-sm text-muted-foreground mt-1 max-w-sm">
                  Complete a draft to start a league with your group.
                </p>
              </div>
            )}
          </TabsContent>

          {/* ═══════════════════ TOURNAMENTS TAB ═══════════════════ */}
          <TabsContent value="tournaments" className="mt-4 space-y-6">
            {leagueStandings.filter(s => s.league.leagueType === 'knockout').length > 0 ? (
              <div className="space-y-3">
                <h2 className="section-heading flex items-center gap-2">
                  <Swords className="h-4 w-4 text-red-500" />
                  My Tournaments
                </h2>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                  {leagueStandings.filter(s => s.league.leagueType === 'knockout').map(standing => {
                    const isCommissioner = !!user && leagueCommissionerId(standing.league.settings, draftHosts[standing.league.draftId]) === user.id
                    const leagueUrl = `/tournament/${standing.league.id}`
                    const formatId = (standing.league.settings as Record<string, unknown>)?.formatId as string | undefined
                    const format = formatId ? getFormatById(formatId) : null
                    return (
                      <Card key={standing.league.id} className="card-interactive group" onClick={() => router.push(leagueUrl)}>
                        <CardContent className="p-4 space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <p className="font-semibold text-sm truncate">{standing.league.name}</p>
                                {isCommissioner && <Crown className="h-3 w-3 text-amber-500 shrink-0" />}
                              </div>
                              <div className="flex items-center gap-1.5 mt-0.5">
                                {format && <Badge variant="outline" size="sm" className="text-[10px]">{format.shortName}</Badge>}
                                <span className="text-xs text-muted-foreground">
                                  Round {standing.league.currentWeek}/{standing.league.totalWeeks}
                                </span>
                              </div>
                            </div>
                            {statusBadge(standing.league.status)}
                          </div>
                          <div className="flex items-center gap-3">
                            <span className="text-lg font-bold tabular-nums">{standing.wins}W-{standing.losses}L</span>
                            {standing.league.status === 'completed' && standing.wins > standing.losses && (
                              <Trophy className="h-4 w-4 text-yellow-500" />
                            )}
                          </div>
                        </CardContent>
                      </Card>
                    )
                  })}
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center py-8 text-center">
                <div className="w-12 h-12 rounded-full bg-muted flex items-center justify-center mb-4">
                  <Swords className="h-6 w-6 text-muted-foreground" />
                </div>
                <p className="font-semibold text-base">No tournaments yet</p>
                <p className="text-sm text-muted-foreground mt-1 max-w-sm">
                  Create a knockout tournament and invite players.
                </p>
                <Button className="mt-4" variant="outline" onClick={() => router.push('/create-tournament')}>
                  <Plus className="h-4 w-4 mr-2" />
                  Create Tournament
                </Button>
              </div>
            )}
          </TabsContent>
        </Tabs>

        {/* ═══════════════════ Delete Dialogs ═══════════════════ */}
        <AlertDialog open={!!deletingLeagueId} onOpenChange={() => setDeletingLeagueId(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete League?</AlertDialogTitle>
              <AlertDialogDescription>
                This permanently deletes the league with its matches, standings and trade history. The draft it was made from is deleted too, with every team and pick, unless another conference&apos;s league still uses that draft. This cannot be undone.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                onClick={() => deletingLeagueId && handleDeleteLeague(deletingLeagueId)}
              >
                Delete League
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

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
                  const draft = drafts.find(d => d.draft_id === deletingDraftId)
                  if (draft) handleDeleteDraft(draft.draft_id, draft.room_code)
                }}
              >
                Delete Draft
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </SidebarLayout>
  )
}
