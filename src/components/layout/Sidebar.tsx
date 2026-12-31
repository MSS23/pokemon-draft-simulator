'use client'

import { Suspense, type ReactNode } from 'react'
import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import { useQuery } from '@tanstack/react-query'
import {
  BookOpen, Globe, HelpCircle, History, Home, Info, KeyRound, ListChecks, MessageSquareText, Plus, Swords, Trophy, UserRound,
} from 'lucide-react'
import { TOUR_OPEN_EVENT } from '@/components/tour/TourGuide'
import { teamInitials } from '@/components/league/TeamIcon'
import { useAuth } from '@/contexts/AuthContext'
import { fetchMyLeagues } from '@/lib/my-leagues'
import { cn } from '@/lib/utils'
import { SidebarLink } from './SidebarLink'

const MAX_LEAGUES = 5
/** The phone bottom bar already has these. Pages without that bar (draft, match and spectator rooms) keep them in the menu. */
const ON_PHONE_BAR = 'max-md:[body:has([data-app-nav])_&]:hidden'

function Section({ title, className, children }: { title: string; className?: string; children: ReactNode }) {
  return (
    <section className={cn('space-y-0.5', className)}>
      <h2 className="px-3 pb-1 font-sans text-xs font-semibold text-muted-foreground">{title}</h2>
      {children}
    </section>
  )
}

/** Leagues the signed-in user plays in: initials, name, what is next, and a red dot when it waits for them. */
function MyLeagues({ userId, children }: { userId: string; children: ReactNode }) {
  const pathname = usePathname() ?? ''
  const { data } = useQuery({ queryKey: ['my-leagues', userId], queryFn: () => fetchMyLeagues(userId), staleTime: 60_000 })
  const leagues = (data ?? []).slice(0, MAX_LEAGUES)
  // Without a league only All leagues is left, which phones have on the bar.
  return <Section title="My leagues" className={leagues.length ? undefined : ON_PHONE_BAR}>{leagues.map(league => {
    // A trade offer opens the trades page, so compare the league, not the link.
    const active = pathname.split('/')[2] === league.id
    return (
      <Link key={league.id} href={league.href} aria-current={active ? 'page' : undefined}
        className={cn('flex min-h-11 items-center gap-2.5 rounded-[10px] px-3 py-1.5 transition-colors', active ? 'bg-primary/10' : 'hover:bg-muted')}>
        <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-[var(--broadcast-bg-2)] font-display text-[11px] font-bold text-white">
          {teamInitials(league.name)}
        </span>
        <span className="min-w-0 flex-1">
          <span className={cn('block truncate text-sm font-semibold', active && 'text-primary')}>{league.name}</span>
          <span className="block truncate text-xs text-muted-foreground">{league.line}</span>
        </span>
        {league.needsAction && <span className="size-2 shrink-0 rounded-full bg-[var(--side-opponent)]"><span className="sr-only">Needs your action</span></span>}
      </Link>
    )
  })}
    {children}
  </Section>
}

function Links({ onClose, view }: { onClose?: () => void; view: string | null }) {
  const { user } = useAuth()
  const pathname = usePathname() ?? ''
  // Home and All leagues share the dashboard: ?view= says which is current.
  const onDashboard = pathname === '/dashboard'
  const allLeagues = onDashboard && view === 'leagues'
  const allLeaguesLink = <SidebarLink href="/dashboard?view=leagues" icon={Trophy} label="All leagues" active={allLeagues} className={ON_PHONE_BAR} />
  return (
    <>
      <nav aria-label="Main navigation" className="flex-1 space-y-5 overflow-y-auto px-2 py-4">
        <div className={cn('space-y-0.5', ON_PHONE_BAR)}>
          <SidebarLink href={user ? '/dashboard' : '/'} icon={Home} label="Home" active={user ? onDashboard && !allLeagues : pathname === '/'} />
          <SidebarLink href="/lobby" icon={Globe} label="Browse" />
        </div>
        {user ? <MyLeagues userId={user.id}>{allLeaguesLink}</MyLeagues> : <Section title="My leagues" className={ON_PHONE_BAR}>{allLeaguesLink}</Section>}
        <Section title="Start">
          <SidebarLink href="/start-league" icon={Plus} label="New draft or league" className={ON_PHONE_BAR} />
          {/* Watching a room is not joining it. */}
          {!/^\/spectate\/./.test(pathname) && <SidebarLink href="/join-draft" icon={KeyRound} label="Join with code" />}
          <SidebarLink href="/mock-draft" icon={ListChecks} label="Practice draft" />
        </Section>
        {/* The menu sheet also holds what the wide layout keeps in the top bar and the footer row. */}
        {onClose && (
          <Section title="More">
            <SidebarLink href="/create-tournament" icon={Swords} label="New tournament" />
            <SidebarLink href="/formats" icon={BookOpen} label="Formats" />
            <button type="button" className="flex min-h-11 w-full items-center gap-2.5 rounded-[10px] px-3 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
              onClick={() => {
                onClose()
                window.dispatchEvent(new CustomEvent(TOUR_OPEN_EVENT))
              }}>
              <HelpCircle className="h-4 w-4" />Tour guide
            </button>
            <SidebarLink href="/feedback" icon={MessageSquareText} label="Feedback" />
            <SidebarLink href="/about" icon={Info} label="About" />
          </Section>
        )}
      </nav>
      <div className="space-y-0.5 border-t px-2 py-2">
        <SidebarLink href="/history" icon={History} label="History" />
        {user && <SidebarLink href="/profile" icon={UserRound} label="Profile & settings" active={pathname === '/profile' || pathname === '/settings'} className={ON_PHONE_BAR} />}
      </div>
    </>
  )
}

function LinksByView({ onClose }: { onClose?: () => void }) {
  return <Links onClose={onClose} view={useSearchParams().get('view')} />
}

/** App navigation: one entry per destination. Pass onClose inside the menu sheet. */
export function Sidebar({ onClose }: { onClose?: () => void }) {
  return (
    <aside className="flex min-h-0 w-full flex-1 flex-col lg:h-full lg:w-[232px] lg:border-r lg:bg-card">
      {/* Static pages cannot read the query while they are built: they get the links without a view. */}
      <Suspense fallback={<Links onClose={onClose} view={null} />}><LinksByView onClose={onClose} /></Suspense>
    </aside>
  )
}
