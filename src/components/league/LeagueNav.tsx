'use client'

import Link from 'next/link'
import { useParams, usePathname } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { notify } from '@/lib/notifications'
import type { LeagueSettings } from '@/types'
import { ArrowLeftRight, BarChart3, Check, Copy, Eye, ListOrdered, Megaphone, Scale, Settings, ShieldCheck, SlidersHorizontal, Trophy } from 'lucide-react'
import { useState, useCallback, useEffect } from 'react'
import { useAuth } from '@/contexts/AuthContext'
import { LeagueService } from '@/lib/league-service'
import { countTradeOffers } from '@/lib/my-leagues'
import { useMeasuredHeight } from '@/hooks/useMeasuredHeight'
import { cn } from '@/lib/utils'

interface LeagueNavProps {
  leagueName: string
  currentWeek?: number
  totalWeeks?: number
  teamCount?: number
  /** Omit to let the nav look it up, so the commissioner menu
   *  shows on every league page, not only the ones that pass it. */
  isCommissioner?: boolean
  /** The viewer's own team in this league. Without one the nav is
   *  trimmed (no My team, no Moves) and shows a "Viewing only" pill. */
  myTeamId?: string | null
  settings?: LeagueSettings | null
  /** With `settings`: the commissioner lookup then reads at most the draft's host. */
  draftId?: string
  onSettingsClick?: () => void
}

type Section = 'home' | 'matches' | 'teams' | 'my-team' | 'moves'

/** First path segment after /league/<id> -> the tab it belongs to. Commissioner pages and the HEADER_LINKS pages belong to none. */
const SECTION_OF: Record<string, Section> = {
  '': 'home',
  schedule: 'matches', prep: 'matches', 'weekly-results': 'matches',
  teams: 'teams', team: 'teams',
  trades: 'moves', 'free-agents': 'moves',
}

/** What the page is, read after the league's name in the h1. Home is the league itself. */
const PAGE_TITLE: Record<string, string> = {
  schedule: 'Schedule', prep: 'Prep', 'weekly-results': 'Results', teams: 'Teams', team: 'Team',
  trades: 'Trades', 'free-agents': 'Free agency', stats: 'Stats', rankings: 'Power Rankings', admin: 'Commissioner tools',
}

/** For everyone who can open the league, in the header of every league page: the only links to these two. */
const HEADER_LINKS = [
  { label: 'Stats', path: 'stats', icon: BarChart3 },
  { label: 'Power Rankings', path: 'rankings', icon: ListOrdered },
]

const focusRing = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'

export function LeagueNav({
  leagueName,
  currentWeek,
  totalWeeks,
  teamCount,
  isCommissioner: isCommissionerProp,
  myTeamId,
  settings,
  draftId,
  onSettingsClick,
}: LeagueNavProps) {
  const params = useParams()
  const pathname = usePathname()
  const leagueId = params.id as string
  const [copied, setCopied] = useState(false)
  const { user } = useAuth()
  const measureRef = useMeasuredHeight('--league-nav-height')
  const [resolvedCommissioner, setResolvedCommissioner] = useState(false)
  const userId = user?.id

  useEffect(() => {
    if (isCommissionerProp !== undefined || !userId || !leagueId) return
    let cancelled = false
    LeagueService.isLeagueCommissioner(leagueId, userId, draftId ? { draftId, settings } : undefined)
      .then((result) => { if (!cancelled) setResolvedCommissioner(result) })
      .catch(() => { /* not a commissioner as far as the nav can tell */ })
    return () => { cancelled = true }
  }, [isCommissionerProp, userId, leagueId, draftId, settings])

  const isCommissioner = isCommissionerProp ?? resolvedCommissioner

  const isParticipant = !!myTeamId || isCommissioner
  const showMoves = isParticipant && settings?.enableTrades !== false

  const [offers, setOffers] = useState(0)
  useEffect(() => {
    setOffers(0)
    if (!myTeamId || !showMoves) return
    let cancelled = false
    countTradeOffers(leagueId, myTeamId)
      .then((count) => { if (!cancelled) setOffers(count) })
      .catch(() => { /* no badge */ })
    return () => { cancelled = true }
    // The page is part of the key: answering an offer on Trades shows on the next page.
  }, [leagueId, myTeamId, showMoves, pathname])

  const base = `/league/${leagueId}`
  const [page = '', pageId] = pathname.slice(base.length).split('/').slice(1)
  const section = page === 'team' && pageId === myTeamId ? 'my-team' : SECTION_OF[page]

  const pageTitle = section === 'my-team' ? 'My team' : PAGE_TITLE[page]

  const tabs: { id: Section; label: string; path: string }[] = [
    { id: 'home', label: 'Home', path: '' },
    { id: 'matches', label: 'Matches', path: '/schedule' },
    { id: 'teams', label: 'Teams', path: '/teams' },
    ...(myTeamId ? [{ id: 'my-team' as const, label: 'My team', path: `/team/${myTeamId}` }] : []),
    ...(showMoves ? [{ id: 'moves' as const, label: 'Moves', path: '/trades' }] : []),
  ]
  const subLinks = section === 'matches' ? [
    { label: 'Schedule', path: 'schedule' },
    ...(isParticipant ? [{ label: 'Prep', path: 'prep' }] : []),
    { label: 'Results', path: 'weekly-results' },
  ] : section === 'moves' && settings?.enableWaivers !== false ? [
    { label: 'Trades', path: 'trades' },
    { label: 'Free agency', path: 'free-agents' },
  ] : []
  const commissionerLinks = [
    { label: 'Results, week and schedule', path: '/admin', icon: ShieldCheck },
    { label: 'Trade reviews', path: '/admin?tab=trades', icon: ArrowLeftRight },
    { label: 'Announcements', path: '/admin?tab=announcements', icon: Megaphone },
    { label: 'Power rules and imports', path: '/admin?tab=settings', icon: Scale },
    { label: 'Playoffs', path: '#playoffs', icon: Trophy },
  ]

  const copyLabel = copied ? 'Copied!' : isParticipant ? 'Copy invite link' : 'Copy share link'
  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/league/${leagueId}`)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      notify.error('Could not copy the link', 'Open the league overview and copy the address from your browser.')
    }
  }, [leagueId])

  return (
    <>
      <div className="mx-auto w-full px-4 sm:px-6 max-w-[1216px]">
        {/* Header row */}
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-x-1 gap-y-1.5 sm:gap-x-3 min-h-14 py-1.5 sm:py-3">
          <div className="flex-1 min-w-0">
            <div className="flex flex-wrap sm:flex-nowrap items-center gap-x-2 min-w-0">
              <h1 title={leagueName} className="page-title relative break-words max-sm:line-clamp-2 max-sm:leading-tight sm:truncate">
                {leagueName}{pageTitle && <span className="sr-only">: {pageTitle}</span>}
              </h1>
              {!isParticipant && (
                <span
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-muted text-muted-foreground border shrink-0"
                  title="You're not a member of this league — you're viewing in read-only mode."
                >
                  <Eye className="h-3 w-3" />
                  Viewing only
                </span>
              )}
            </div>
            {(currentWeek || teamCount) && (
              <p className="text-xs text-muted-foreground">
                {currentWeek && totalWeeks && `Week ${currentWeek}/${totalWeeks}`}
                {currentWeek && teamCount && ' · '}
                {teamCount && `${teamCount} teams`}
              </p>
            )}
          </div>
          {/* Phones: a row of its own under the name. */}
          <nav aria-label="League stats" className="flex gap-2 max-sm:order-last max-sm:w-full">
            {HEADER_LINKS.map(({ label, path, icon: Icon }) => (
              <Link
                key={path}
                href={`${base}/${path}`}
                aria-current={page === path ? 'page' : undefined}
                className={cn('inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full border px-3 text-sm whitespace-nowrap transition-colors hover:bg-muted hover:text-foreground max-sm:flex-1', focusRing,
                  page === path ? 'border-primary bg-muted font-semibold text-foreground' : 'font-medium text-muted-foreground')}
              >
                <Icon aria-hidden className="h-4 w-4" />{label}
              </Link>
            ))}
          </nav>
          <div className="flex items-center gap-1 shrink-0">
            {isCommissioner && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" className="h-11 w-11" title="Commissioner menu" aria-label="Commissioner menu">
                    <Settings className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-64 max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto">
                  <DropdownMenuLabel>Commissioner</DropdownMenuLabel>
                  {/* The settings modal lives on the home page; other pages open it there. */}
                  {onSettingsClick ? (
                    <DropdownMenuItem className="min-h-11 gap-3" onSelect={onSettingsClick}><SlidersHorizontal className="h-4 w-4" />League settings</DropdownMenuItem>
                  ) : (
                    <DropdownMenuItem asChild className="min-h-11 gap-3"><Link href={`${base}?settings=1`}><SlidersHorizontal className="h-4 w-4" />League settings</Link></DropdownMenuItem>
                  )}
                  {commissionerLinks.map(({ label, path, icon: Icon }) => (
                    <DropdownMenuItem key={path} asChild className="min-h-11 gap-3"><Link href={base + path}><Icon className="h-4 w-4" />{label}</Link></DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            <Button
              variant="ghost"
              size="icon"
              className="h-11 w-11"
              onClick={handleCopy}
              title={copyLabel}
              aria-label={copyLabel}
            >
              {copied ? <Check className="h-4 w-4 text-green-500" /> : <Copy className="h-4 w-4" />}
            </Button>
          </div>
        </div>
      </div>

      {/* Only the tabs stick, under the app header. data-league-nav: the Matchup doc's section nav sticks below this bar.
          The fade below it (md+) softens rows scrolling under the bar; it takes no space and no clicks.
          It starts below the 1px border: over the border it hid the bar's edge, and faded rows looked like they were behind the tabs. */}
      <div data-league-nav ref={measureRef} className="sticky top-[var(--app-header-height)] z-30 border-b bg-background md:after:pointer-events-none md:after:absolute md:after:inset-x-0 md:after:top-[calc(100%+1px)] md:after:h-4 md:after:bg-gradient-to-b md:after:from-background md:after:from-25% md:after:to-transparent md:after:content-['']">
        <nav aria-label="League" className="mx-auto max-w-[1216px] px-1 sm:px-4 flex">
          {tabs.map(tab => (
            <Link
              key={tab.id}
              href={base + tab.path}
              aria-current={section === tab.id ? 'page' : undefined}
              className={cn(
                'flex flex-auto sm:flex-none items-center justify-center gap-1.5 min-h-11 px-1 sm:px-4 text-sm font-semibold whitespace-nowrap border-b-2 transition-colors', focusRing,
                section === tab.id
                  ? 'border-primary text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground hover:border-muted-foreground/30',
              )}
            >
              {tab.label}
              {tab.id === 'moves' && offers > 0 && (
                <span className="rounded-full bg-primary px-1.5 text-xs font-bold leading-5 text-primary-foreground tabular-nums">
                  {offers}<span className="sr-only"> {offers === 1 ? 'offer' : 'offers'} to answer</span>
                </span>
              )}
            </Link>
          ))}
        </nav>
      </div>

      {subLinks.length > 0 && (
        <nav aria-label={section === 'moves' ? 'Moves' : 'Matches'} className="mx-auto flex w-full max-w-[1216px] flex-wrap gap-x-1 px-2 pt-2 sm:px-6">
          {subLinks.map(link => (
            <Link
              key={link.path}
              href={`${base}/${link.path}`}
              aria-current={page === link.path ? 'page' : undefined}
              className={cn(
                'inline-flex min-h-11 items-center rounded-full px-2.5 text-sm font-medium whitespace-nowrap transition-colors sm:px-4', focusRing,
                page === link.path ? 'bg-muted font-semibold text-foreground' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {link.label}
            </Link>
          ))}
        </nav>
      )}
    </>
  )
}
