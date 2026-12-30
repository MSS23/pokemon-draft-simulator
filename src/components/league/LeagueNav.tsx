'use client'

import { useParams, usePathname, useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { notify } from '@/lib/notifications'
import type { LeagueSettings } from '@/types'
import {
  LayoutDashboard, CalendarDays, BarChart3, ArrowLeftRight,
  UserPlus, ShieldCheck, Trophy, TrendingUp, Copy, Check, Settings, Eye, Crosshair, ChevronDown,
} from 'lucide-react'
import { useState, useCallback, useEffect } from 'react'
import { useAuth } from '@/contexts/AuthContext'
import { LeagueService } from '@/lib/league-service'
import { useMeasuredHeight } from '@/hooks/useMeasuredHeight'

interface LeagueNavProps {
  leagueName: string
  currentWeek?: number
  totalWeeks?: number
  teamCount?: number
  /** Omit to let the nav look it up, so the Admin tab and settings gear
   *  show on every league page, not only the ones that pass it. */
  isCommissioner?: boolean
  /** True when the viewer owns a team in this league. Non-members see a
   *  trimmed nav (no Trades, no Free Agents) and a "Viewing only" pill. */
  isMember?: boolean
  settings?: LeagueSettings | null
  hasMatchResults?: boolean
  onSettingsClick?: () => void
}

// Base tabs (trades conditionally added based on settings)
const ALWAYS_TABS = [
  { id: 'overview', label: 'Overview', path: '', icon: TrendingUp },
  { id: 'schedule', label: 'Schedule', path: '/schedule', icon: CalendarDays },
]

const TRADE_TAB = { id: 'trades', label: 'Trades', path: '/trades', icon: ArrowLeftRight }

// Matchup Prep: coaches and the commissioner prep their next match.
const PREP_TAB = { id: 'prep', label: 'Prep', path: '/prep', icon: Crosshair }

// Tabs that only appear once matches have been played
const MATCH_TABS = [
  { id: 'rankings', label: 'Power rankings', path: '/rankings', icon: Trophy },
  { id: 'stats', label: 'Stats', path: '/stats', icon: BarChart3 },
]

export function LeagueNav({
  leagueName,
  currentWeek,
  totalWeeks,
  teamCount,
  isCommissioner: isCommissionerProp,
  isMember = false,
  settings,
  hasMatchResults: hasMatchResultsProp,
  onSettingsClick,
}: LeagueNavProps) {
  const params = useParams()
  const pathname = usePathname()
  const router = useRouter()
  const leagueId = params.id as string
  const [copied, setCopied] = useState(false)
  const { user } = useAuth()
  const measureRef = useMeasuredHeight('--league-nav-height')
  const [resolvedCommissioner, setResolvedCommissioner] = useState(false)
  const userId = user?.id

  useEffect(() => {
    if (isCommissionerProp !== undefined || !userId || !leagueId) return
    let cancelled = false
    LeagueService.isLeagueCommissioner(leagueId, userId)
      .then((result) => { if (!cancelled) setResolvedCommissioner(result) })
      .catch(() => { /* not a commissioner as far as the nav can tell */ })
    return () => { cancelled = true }
  }, [isCommissionerProp, userId, leagueId])

  const isCommissioner = isCommissionerProp ?? resolvedCommissioner

  // Only the hub knows the standings; every other league page asks once, so
  // Rankings and Stats do not vanish from the nav when you leave the hub.
  const [resolvedHasResults, setResolvedHasResults] = useState(false)
  useEffect(() => {
    if (hasMatchResultsProp !== undefined || !leagueId) return
    let cancelled = false
    LeagueService.hasCompletedMatch(leagueId)
      .then((result) => { if (!cancelled) setResolvedHasResults(result) })
      .catch(() => { /* tabs stay hidden */ })
    return () => { cancelled = true }
  }, [hasMatchResultsProp, leagueId])
  const hasMatchResults = hasMatchResultsProp ?? resolvedHasResults

  const basePath = `/league/${leagueId}`

  // Participation-only tabs — guests don't see Trades or Free Agents
  const showParticipantTabs = isMember || isCommissioner

  // Build tab list based on league state — hide trades & free agents when trades are banned
  const enableTrades = settings?.enableTrades !== false
  const enableWaivers = settings?.enableWaivers !== false
  const allTabs = [
    ...ALWAYS_TABS,
    ...(showParticipantTabs ? [PREP_TAB] : []),
    ...(enableTrades && showParticipantTabs ? [TRADE_TAB] : []),
    ...(hasMatchResults ? MATCH_TABS : []),
    ...(enableTrades && enableWaivers && showParticipantTabs ? [{ id: 'free-agents', label: 'Free agency', path: '/free-agents', icon: UserPlus }] : []),
    ...(isCommissioner ? [{ id: 'admin', label: 'Admin', path: '/admin', icon: ShieldCheck }] : []),
  ]

  const activeTab = pathname.slice(basePath.length).split('/')[1] || 'overview'
  const moreTabs = allTabs.length > 4 ? allTabs.slice(3) : []
  const activeMoreTab = moreTabs.find(tab => tab.id === activeTab)
  const copyLabel = copied ? 'Copied!' : showParticipantTabs ? 'Copy invite link' : 'Copy share link'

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
        <div className="flex items-center gap-1 sm:gap-3 min-h-14 py-1.5 sm:py-3">
          <div className="flex-1 min-w-0">
            <div className="flex flex-wrap sm:flex-nowrap items-center gap-x-2 min-w-0">
              <h1 title={leagueName} className="page-title break-words max-sm:line-clamp-2 max-sm:leading-tight sm:truncate">{leagueName}</h1>
              {!isMember && !isCommissioner && (
                <span
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-medium bg-muted text-muted-foreground border shrink-0"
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
          <div className="flex items-center gap-1 shrink-0">
            {/* Here, not before the title: the title shares its left edge with the page's cards. */}
            <Button variant="ghost" size="icon" className="h-11 w-11 sm:h-8 sm:w-8" title="Back to dashboard" aria-label="Back to dashboard" onClick={() => router.push('/dashboard')}>
              <LayoutDashboard className="h-4 w-4" />
            </Button>
            {isCommissioner && (
              <Button
                variant="ghost"
                size="icon"
                className="h-11 w-11 sm:h-8 sm:w-8"
                // The settings modal lives on the overview page; other pages open it there.
                onClick={onSettingsClick ?? (() => router.push(`${basePath}?settings=1`))}
                title="League Settings"
                aria-label="League Settings"
              >
                <Settings className="h-4 w-4" />
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon"
              className="h-11 w-11 sm:h-8 sm:w-8"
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
        <nav aria-label="League" className="mx-auto max-w-[1216px] px-2 sm:px-6 flex items-stretch gap-0.5 overflow-x-auto">
          {allTabs.map((tab) => (
            <button
              key={tab.id}
              aria-current={activeTab === tab.id ? 'page' : undefined}
              onClick={() => router.push(`${basePath}${tab.path}`)}
              className={`${moreTabs.includes(tab) ? 'hidden lg:flex' : 'flex'} flex-auto lg:flex-none items-center justify-center gap-1.5 min-h-11 lg:min-h-0 px-1 lg:px-3 py-2 text-xs sm:text-sm font-medium whitespace-nowrap border-b-2 transition-colors ${
                activeTab === tab.id
                  ? 'border-primary text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground hover:border-muted-foreground/30'
              }`}
            >
              <tab.icon className="hidden sm:block h-3.5 w-3.5" />
              {tab.label}
            </button>
          ))}
          {moreTabs.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger className={`flex lg:hidden flex-auto items-center justify-center gap-1 px-1 min-h-11 text-xs sm:text-sm font-medium border-b-2 ${
                activeMoreTab ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground'
              }`}>
                {activeMoreTab?.label ?? 'More'}
                <ChevronDown className="h-4 w-4 shrink-0" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52 max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto">
                {moreTabs.map(tab => (
                  <DropdownMenuItem
                    key={tab.id}
                    aria-current={activeTab === tab.id ? 'page' : undefined}
                    onSelect={() => router.push(`${basePath}${tab.path}`)}
                    className="min-h-11 gap-3"
                  >
                    <tab.icon className="h-4 w-4" />
                    {tab.label}
                    {activeTab === tab.id && <Check className="ml-auto h-4 w-4 text-primary" />}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </nav>
      </div>
    </>
  )
}
