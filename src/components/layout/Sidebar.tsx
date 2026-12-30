'use client'

import { Suspense, useEffect, useState } from 'react'
import {
  Plus,
  UserPlus,
  Globe,
  LayoutDashboard,
  History,
  Trophy,
  Settings,
  LogOut,
  Info,
  Swords,
  MessageSquareText,
  HelpCircle,
  ListChecks,
  BookOpen,
  UserRound,
} from 'lucide-react'
import { TOUR_OPEN_EVENT } from '@/components/tour/TourGuide'
import { SidebarSection } from './SidebarSection'
import { SidebarLink } from './SidebarLink'
import { supabase } from '@/lib/supabase'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Separator } from '@/components/ui/separator'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useAuth } from '@/contexts/AuthContext'

interface LeagueInfo {
  id: string
  name: string
  status: string
  leagueType: string | null
  currentWeek: number | null
  totalWeeks: number | null
}

function HomeLinks({ signedIn, view }: { signedIn: boolean; view: string | null }) {
  const onDashboard = usePathname() === '/dashboard'
  const leagues = onDashboard && view === 'leagues'
  return (
    <>
      <SidebarLink href={signedIn ? '/dashboard' : '/'} icon={LayoutDashboard} label={signedIn ? 'Dashboard' : 'Home'} active={onDashboard ? !leagues : undefined} />
      <SidebarLink href="/dashboard?view=leagues" icon={Trophy} label="Leagues" active={leagues} />
    </>
  )
}

/** Dashboard and Leagues are one page: ?view= says which is current. */
function HomeLinksByView({ signedIn }: { signedIn: boolean }) {
  return <HomeLinks signedIn={signedIn} view={useSearchParams().get('view')} />
}

export function Sidebar({ onClose }: { onClose?: () => void }) {
  const router = useRouter()
  const { user, signOut } = useAuth()
  // Watching a room is not joining it.
  const spectating = /^\/spectate\/./.test(usePathname() ?? '')
  const [leagues, setLeagues] = useState<LeagueInfo[]>([])

  useEffect(() => {
    if (user?.id) {
      loadUserLeagues(user.id)
    } else {
      setLeagues([])
    }
  }, [user?.id])

  async function loadUserLeagues(userId: string) {
    if (!supabase) return

    type LeagueTeamJoin = {
      id: string
      team_id: string
      league_id: string
      teams: { id: string; name: string; owner_id: string | null } | null
      leagues: { id: string; name: string; status: string; league_type: string | null; current_week: number | null; total_weeks: number | null } | null
    }

    const leagueTeamsResponse = await supabase
      .from('league_teams')
      .select(`
        id,
        team_id,
        league_id,
        teams!inner (
          id,
          name,
          owner_id
        ),
        leagues!inner (
          id,
          name,
          status,
          league_type,
          current_week,
          total_weeks
        )
      `)
      .eq('teams.owner_id', userId) as unknown as { data: LeagueTeamJoin[] | null; error: unknown }

    if (leagueTeamsResponse?.data) {
      const userLeagues = leagueTeamsResponse.data
        .filter((item) => item.leagues && (item.leagues.status === 'active' || item.leagues.status === 'upcoming' || item.leagues.status === 'scheduled'))
        .map((item) => ({
          id: item.leagues!.id,
          name: item.leagues!.name,
          status: item.leagues!.status,
          leagueType: item.leagues!.league_type,
          currentWeek: item.leagues!.current_week,
          totalWeeks: item.leagues!.total_weeks,
        }))
      // Deduplicate by league id
      const unique = Array.from(new Map(userLeagues.map(l => [l.id, l])).values())
      setLeagues(unique)
    }
  }

  async function handleSignOut() {
    await signOut()
    router.push('/')
  }

  const displayName = user?.user_metadata?.display_name || user?.email?.split('@')[0] || 'User'

  return (
    <aside className="w-full md:w-56 bg-card/50 backdrop-blur-sm md:border-r border-border/50 flex flex-col flex-1 min-h-0 md:h-full max-md:overflow-y-auto">
      {/* User. Signed out, the header holds the only Sign In button. */}
      {user && (
        <div className="px-3 py-3 border-b border-border/50">
          <div className="flex items-center gap-2.5">
            <Avatar className="h-8 w-8 ring-2 ring-primary/20">
              <AvatarImage src={user.user_metadata?.avatar_url} />
              <AvatarFallback className="bg-primary/10 text-primary text-[11px] font-bold">
                {displayName[0]?.toUpperCase()}
              </AvatarFallback>
            </Avatar>
            <div className="flex-1 min-w-0">
              <div className="font-semibold text-sm truncate">{displayName}</div>
              <div className="text-[11px] text-muted-foreground/70 truncate">{user.email}</div>
            </div>
          </div>
        </div>
      )}

      {/* Nav */}
      <nav role="navigation" aria-label="Main navigation" className="md:flex-1 md:overflow-y-auto px-2 py-3 space-y-0.5">
        {/* Static pages cannot read the query while they are built: they get the links without a view. */}
        <Suspense fallback={<HomeLinks signedIn={!!user} view={null} />}><HomeLinksByView signedIn={!!user} /></Suspense>
        <SidebarLink href="/lobby" icon={Globe} label="Browse" />
        <SidebarLink href="/history" icon={History} label="History" />

        <Separator className="my-2.5 opacity-50" />

        {/* Quick actions */}
        <SidebarSection title="Play">
          <SidebarLink href="/create-draft" icon={Plus} label="New Draft" />
          {!spectating && <SidebarLink href="/join-draft" icon={UserPlus} label="Join Draft" />}
          <SidebarLink href="/mock-draft" icon={ListChecks} label="Practice Draft" />
          <SidebarLink href="/formats" icon={BookOpen} label="Formats" />
          <SidebarLink href="/create-tournament" icon={Swords} label="New Tournament" />
          <SidebarLink href="/join-tournament" icon={UserPlus} label="Join Tournament" />
        </SidebarSection>

        {/* Active leagues — the most important section */}
        {leagues.length > 0 && (
          <>
            <Separator className="my-2.5 opacity-50" />
            <SidebarSection title="My competitions">
              {leagues.map((league) => (
                <SidebarLink
                  key={league.id}
                  href={`/${league.leagueType === 'knockout' ? 'tournament' : 'league'}/${league.id}`}
                  icon={Trophy}
                  label={league.name}
                  badge={league.leagueType !== 'knockout' && league.currentWeek && league.totalWeeks
                    ? `W${league.currentWeek}`
                    : undefined
                  }
                />
              ))}
            </SidebarSection>
          </>
        )}
      </nav>

      {/* Bottom */}
      <div className="px-2 py-2.5 max-md:mt-auto border-t border-border/50 space-y-0.5">
        {onClose && (
          <button type="button" className="flex items-center gap-2.5 px-3 min-h-11 text-sm w-full rounded-xl hover:bg-muted"
            onClick={() => {
              onClose()
              window.dispatchEvent(new CustomEvent(TOUR_OPEN_EVENT))
            }}>
            <HelpCircle className="h-4 w-4" />Tour guide
          </button>
        )}
        <SidebarLink href="/feedback" icon={MessageSquareText} label="Feedback" />
        <SidebarLink href="/about" icon={Info} label="About" />
        {user && (
          <>
            <SidebarLink href="/profile" icon={UserRound} label="Profile" />
            <SidebarLink href="/settings" icon={Settings} label="Settings" />
            <button
              onClick={handleSignOut}
              className="flex items-center gap-2.5 px-3 py-2 rounded-xl text-[13px] max-md:min-h-11 max-md:text-sm w-full text-muted-foreground hover:bg-destructive/10 hover:text-destructive transition-all duration-150"
            >
              <LogOut className="h-4 w-4" />
              <span>Sign Out</span>
            </button>
          </>
        )}
      </div>

    </aside>
  )
}
