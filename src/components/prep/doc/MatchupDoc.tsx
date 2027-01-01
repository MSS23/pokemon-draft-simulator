'use client'

import { startTransition, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, Binoculars, Gauge, Grid3x3, NotebookPen, ShieldAlert, Swords, Users, Wrench, type LucideIcon } from 'lucide-react'
import { TeamChart, STAR_NOTE } from '@/components/league/prep/PrepTypesTab'
import { SpeedPanel } from '@/components/league/prep/PrepSpeedTab'
import { MyTeamCard } from '@/components/prep/MyTeamCard'
import { usePrepRules } from '@/components/prep/PrepRulesContext'
import { useScoutingBook } from '@/components/prep/useScoutingBook'
import type { ThreatBookState } from '@/components/prep/useThreatBook'
import { PokemonSprite } from '@/components/ui/pokemon-sprite'
import {
  APP_HEADER_PX, CollapsibleBlock, EmptyState, HQCard, LoadingLine, SECTION_NAV_PX, SectionHeader,
} from '@/components/team-hq/ui'
import { docTeamSummary, threatMap, weakSummary } from '@/lib/prep/matchup-doc'
import { seenUtility } from '@/lib/prep/scouting-book'
import type { PrepData, PrepMon } from '@/lib/prep/types'
import { cn } from '@/lib/utils'
import { getTeamColor } from '@/utils/team-colors'
import { DocNotes } from './DocNotes'
import { MonCard } from './MonCard'
import { OpponentScouting } from './OpponentScouting'
import { TheirMoveCard } from './TheirMoves'
import { ThreatMatrix } from './ThreatMatrix'
import { ThreatsGlance } from './ThreatsGlance'
import { UtilityMatrix } from './UtilityMatrix'

export interface DocTeam {
  id: string
  name: string
  /** Position in the league / draft team list: picks the team colour (getTeamColor). */
  colorIndex: number
}

export interface MatchupDocProps {
  myTeam: DocTeam
  opponent: DocTeam
  mine: PrepMon[]
  theirs: PrepMon[]
  /** pickId -> price paid; missing = no cost shown. */
  costs?: Map<string, number>
  /** Movepools; null while loading or after an error (rosters, types and speed still render). */
  data: PrepData | null
  prepError?: Error | null
  /** Prep storage prefix (prep:<league>:<user>); null keeps notes and toggles in memory. */
  storeKey: string | null
  /** My Build team in bring order: the My team card defaults to it. */
  chosen?: string[]
  /** League id: adds the Scouting section (the opponent's past results). */
  leagueId?: string
  /** Team name by id, for the opponent's past matches. */
  teamName?: (id: string) => string
  /** My private ratings, notes and pins for this matchup. */
  threats: ThreatBookState
  /** Opens the damage calc on one pair of the threat matrix. */
  onOpenCalc?: (minePick: string, theirPick: string) => void
}

const NO_NAME = () => ''

export const DOC_SECTIONS = [
  { id: 'doc-rosters', label: 'Rosters', title: 'Rosters', icon: Users },
  { id: 'doc-types', label: 'Types', title: 'Types', icon: ShieldAlert },
  { id: 'doc-speed', label: 'Speed', title: 'Speed', icon: Gauge },
  { id: 'doc-utility', label: 'Utility', title: 'Utility: you vs them', icon: Wrench },
  { id: 'doc-moves', label: 'Their moves', title: 'Their moves', icon: Swords },
  { id: 'doc-matrix', label: 'Matrix', title: 'Threat matrix', icon: Grid3x3 },
  { id: 'doc-threats', label: 'Threats', title: 'Threats at a glance', icon: AlertTriangle },
  { id: 'doc-scouting', label: 'Scouting', title: 'Scouting', icon: Binoculars },
  { id: 'doc-notes', label: 'Notes', title: 'Notes', icon: NotebookPen },
] as const satisfies readonly { id: string; label: string; title: string; icon: LucideIcon }[]

/** Gap above a section heading after a nav tap: the 0.75rem in html's scroll-padding-top. */
const SCROLL_GAP = 12

/**
 * Where the doc nav sticks: under the app header, or under the league's own sticky LeagueNav
 * tabs (`data-league-nav`, themselves under the app header) when the page has them (/league/[id]/prep).
 */
export function useDocNavTop(): number {
  const [top, setTop] = useState(APP_HEADER_PX)
  useEffect(() => {
    const el = document.querySelector<HTMLElement>('[data-league-nav]')
    if (!el) return
    const measure = () => setTop(APP_HEADER_PX + el.offsetHeight)
    // The observer reports the first size after layout; reading it here would force one (330 ms on a slow phone).
    if (typeof ResizeObserver === 'undefined') return measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return top
}

function Section({ id, title, icon, hint, children }: { id: string; title: string; icon: LucideIcon; hint?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} data-doc-section className="min-w-0 space-y-2 sm:space-y-3" style={{ scrollMarginTop: SECTION_NAV_PX }}>
      <SectionHeader id={`${id}-h`} as="h3" icon={icon} title={title} hint={hint} />
      {children}
    </section>
  )
}

function TeamBadge({ team, className }: { team: DocTeam; className?: string }) {
  return (
    <span className={cn('inline-block max-w-full rounded-lg px-2.5 py-0.5 align-middle text-sm font-semibold break-words', getTeamColor(team.colorIndex).badge, className)}>
      {team.name}
    </span>
  )
}

/** The section whose heading was passed last, given the nav's bottom edge; the first one before any. */
function useActiveSection(ids: readonly string[], offset: number): [string, (id: string) => void] {
  const [active, setActive] = useState<string>(ids[0])
  useEffect(() => {
    let frame = 0
    const onScroll = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        let current = ids[0]
        for (const id of ids) {
          const el = document.getElementById(id)
          if (el && el.getBoundingClientRect().top <= offset + 1) current = id
        }
        // At the very bottom the last short sections can never reach the line: pick the last.
        const doc = document.scrollingElement
        if (doc && doc.scrollTop > 0 && doc.scrollTop + window.innerHeight >= doc.scrollHeight - 2) current = ids[ids.length - 1]
        setActive(current)
      })
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => { window.removeEventListener('scroll', onScroll); cancelAnimationFrame(frame) }
  }, [ids, offset])
  return [active, setActive]
}

const COMPARISONS = [
  { key: 'avgSpeed', label: 'Avg Speed' },
  { key: 'avgBst', label: 'Avg BST' },
  { key: 'holes', label: 'Type holes' },
] as const

function TeamComparison({ myTeam, opponent, mine, theirs }: Pick<MatchupDocProps, 'myTeam' | 'opponent' | 'mine' | 'theirs'>) {
  const sides = [{ team: myTeam, mons: mine }, { team: opponent, mons: theirs }].map(({ team, mons }) => ({
    team,
    summary: docTeamSummary(mons),
    hasTypes: mons.some(m => m.types.length > 0),
  }))
  return (
    <table aria-label="Team comparison" className="w-full table-fixed text-center text-sm tabular-nums">
      <thead>
        <tr>
          <th scope="col" className="w-[26%] text-left sm:w-[30%]"><span className="sr-only">Stat</span></th>
          {sides.map(({ team }) => (
            <th key={team.id} scope="col" className="h-px px-1 pb-2 [overflow-wrap:anywhere]">
              <TeamBadge team={team} className="flex h-full items-center justify-center px-2 py-1 text-xs sm:text-sm" />
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {COMPARISONS.map(({ key, label }) => (
          <tr key={key} className="border-t">
            <th scope="row" className="py-1.5 text-left text-xs font-medium text-muted-foreground sm:text-sm">
              {key === 'avgBst' ? <abbr className="no-underline" title="Average base stat total">{label}</abbr> : label}
            </th>
            {sides.map(({ team, summary, hasTypes }) => {
              const value = key === 'holes' && !hasTypes ? null : summary[key]
              return (
                <td key={team.id} className={cn('py-1.5 font-semibold sm:text-base',
                  key === 'holes' && value !== null && (value >= 3
                    ? 'text-red-700 dark:text-red-400'
                    : value > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-green-700 dark:text-green-400'),
                )}>
                  {value ?? '–'}
                </td>
              )
            })}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** A team's sprites in one strip: the collapsed roster summary. */
function SpriteStrip({ mons }: { mons: PrepMon[] }) {
  return (
    <span className="mt-1 flex flex-wrap gap-0.5" aria-hidden>
      {mons.map(m => <PokemonSprite key={m.pickId} pokemonId={m.pokemonId} pokemonName={m.name} className="h-7 w-7 object-contain" />)}
    </span>
  )
}

/** The one-page Matchup doc: my team against one opponent, top to bottom, with a sticky section nav. */
export function MatchupDoc({ myTeam, opponent, mine, theirs, costs, data, prepError, storeKey, chosen = [], leagueId, teamName = NO_NAME, threats, onOpenCalc }: MatchupDocProps) {
  const rules = usePrepRules()
  const scouting = useScoutingBook(storeKey, myTeam.id, opponent.id)
  const applied = scouting.book.applied
  const seen = useMemo(() => seenUtility(applied), [applied])
  const both = mine.length > 0 && theirs.length > 0
  const map = useMemo(() => threatMap(mine, theirs, data), [mine, theirs, data])
  // Scouting reads league results: draft prep has no league, so no section.
  const sections = useMemo(() => DOC_SECTIONS.filter(s => s.id !== 'doc-scouting' || leagueId), [leagueId])
  const ids = useMemo(() => sections.map(s => s.id), [sections])
  const navTop = useDocNavTop()
  const scrollOffset = navTop + SECTION_NAV_PX + SCROLL_GAP
  const [active, setActive] = useActiveSection(ids, scrollOffset)
  const navList = useRef<HTMLUListElement>(null)
  // The sections below the type charts mount in a transition, so they never hold up the first screens.
  const [rest, setRest] = useState(false)
  useEffect(() => startTransition(() => setRest(true)), [])

  // Keep the active chip in view in the sideways-scrolling nav (phones), without moving the page.
  const shownChip = useRef(active)
  useEffect(() => {
    if (shownChip.current === active) return // the first chip is in view already; measuring would force a layout while the page opens
    shownChip.current = active
    const list = navList.current
    const chip = list?.querySelector<HTMLElement>(`[data-nav="${active}"]`)
    if (list && chip && list.scrollWidth > list.clientWidth) {
      list.scrollLeft = chip.offsetLeft - (list.clientWidth - chip.offsetWidth) / 2
    }
  }, [active])

  const needBoth = (
    <EmptyState
      icon={Users}
      text={!mine.length ? `${myTeam.name} has no drafted Pokémon yet.` : `${opponent.name} has no drafted Pokémon yet.`}
      hint="This part needs both teams."
    />
  )
  const section = (id: typeof DOC_SECTIONS[number]['id']) => DOC_SECTIONS.find(s => s.id === id)!

  return (
    <article data-matchup-doc className="min-w-0 space-y-4 sm:space-y-6">
      <HQCard as="header" className="space-y-2 sm:space-y-3">
        <h2 className="section-heading">Matchup overview</h2>
        <TeamComparison myTeam={myTeam} opponent={opponent} mine={mine} theirs={theirs} />
        <p className="text-xs text-muted-foreground">{rules.hints.summary}.</p>
      </HQCard>

      <MyTeamCard mine={mine} chosen={chosen} />

      <nav
        aria-label="Matchup doc sections"
        className="sticky z-40 -mx-4 h-11 border-b bg-background px-4 sm:mx-0 sm:px-0"
        style={{ top: navTop }}
      >
        <ul ref={navList} className="flex h-full items-center gap-0 sm:gap-1 overflow-x-auto snap-x [scrollbar-width:none] max-sm:pr-8 max-sm:[mask-image:linear-gradient(to_right,#000_calc(100%-2rem),transparent)]">
          {sections.map(s => (
            <li key={s.id} className="shrink-0 snap-start">
              <a
                href={`#${s.id}`}
                data-nav={s.id}
                aria-current={active === s.id ? 'location' : undefined}
                onClick={() => setActive(s.id)}
                className="group inline-flex h-11 items-center rounded-full focus-visible:outline-none"
              >
                <span className={cn(
                  'inline-flex h-8 items-center rounded-full px-1.5 text-xs font-medium transition-colors sm:px-3 sm:text-sm group-focus-visible:ring-2 group-focus-visible:ring-ring',
                  active === s.id ? 'bg-primary text-primary-foreground' : 'text-muted-foreground group-hover:bg-muted group-hover:text-foreground',
                )}>
                  {s.label}
                </span>
              </a>
            </li>
          ))}
        </ul>
      </nav>

      <Section {...section('doc-rosters')}>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-2 sm:gap-4 lg:grid-cols-2">
          {[{ team: myTeam, mons: mine }, { team: opponent, mons: theirs }].map(({ team, mons }) => (
            <HQCard key={team.id} data-roster={team.id} className="py-1 sm:py-2">
              <CollapsibleBlock
                title={<TeamBadge team={team} />}
                badge={<span className="shrink-0 text-xs text-muted-foreground tabular-nums">{mons.length} Pokémon</span>}
                summary={mons.length ? <SpriteStrip mons={mons} /> : undefined}
                defaultOpenDesktop
                headingLevel="h4"
                bodyClassName="pb-2"
              >
                {mons.length
                  ? <ul className="grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-2">{mons.map(m => <MonCard data={data} key={m.pickId} mon={m} cost={costs?.get(m.pickId)} />)}</ul>
                  : <EmptyState icon={Users} text={`${team.name} has no drafted Pokémon yet.`} />}
              </CollapsibleBlock>
            </HQCard>
          ))}
        </div>
      </Section>

      <Section {...section('doc-types')} hint={STAR_NOTE}>
        {both ? (
          <>
            <p data-weak-summary className="rounded-lg border bg-muted/40 px-3 py-2 text-sm">
              <span className="font-semibold">They are weak to: </span>{weakSummary(theirs)}
            </p>
            <div className="grid grid-cols-[minmax(0,1fr)] gap-2 sm:gap-4 xl:grid-cols-2">
              <TeamChart title={`${opponent.name}'s weaknesses`} side="them" mons={theirs} />
              <TeamChart title="Your weaknesses" side="you" mons={mine} collapsible />
            </div>
          </>
        ) : needBoth}
      </Section>

      {rest && <>
      <Section {...section('doc-speed')} hint={rules.hints.speed}>
        {both ? (
          <HQCard>
            <SpeedPanel mine={mine} theirs={theirs} storeKey={storeKey} teamId={myTeam.id} opponentId={opponent.id} scouted={applied} tintTheirs />
          </HQCard>
        ) : needBoth}
      </Section>

      <Section {...section('doc-utility')} hint={data ? undefined : prepError ? 'Abilities only: movepools did not load.' : 'Abilities only until movepools load.'}>
        {both ? <UtilityMatrix mine={mine} theirs={theirs} data={data} myName={myTeam.name} theirName={opponent.name} seen={seen} /> : needBoth}
      </Section>

      <Section {...section('doc-moves')}>
        {prepError
          ? <p role="status" className="text-sm text-muted-foreground">Movepools could not load, so moves are missing and the lines below use types only. Rosters, types and speed still work.</p>
          : !data && <LoadingLine text="Loading movepools…" />}
        {theirs.length ? (
          <ul className="grid grid-cols-[minmax(0,1fr)] gap-2 md:grid-cols-2 md:gap-3 xl:grid-cols-3">
            {theirs.map(m => <TheirMoveCard key={m.pickId} mon={m} mine={mine} data={data} />)}
          </ul>
        ) : <EmptyState icon={Users} text={`${opponent.name} has no drafted Pokémon yet.`} />}
      </Section>

      <Section {...section('doc-matrix')} hint="A starting hint for every pair. Change any of them to your own read.">
        {both ? <ThreatMatrix mine={mine} theirs={theirs} chosen={chosen} data={data} scouted={applied} threats={threats} onOpenCalc={onOpenCalc} /> : needBoth}
      </Section>

      <Section {...section('doc-threats')}>
        {both ? <ThreatsGlance mine={mine} theirs={theirs} map={map} /> : needBoth}
      </Section>

      {leagueId && (
        <Section {...section('doc-scouting')}>
          <OpponentScouting storeKey={storeKey} leagueId={leagueId} opponentTeamId={opponent.id} opponentName={opponent.name}
            theirs={theirs} scouting={scouting} data={data} teamName={teamName} />
        </Section>
      )}

      <Section {...section('doc-notes')}>
        <DocNotes storeKey={storeKey} myTeamId={myTeam.id} opponentId={opponent.id} theirs={theirs} />
      </Section>
      </>}
    </article>
  )
}
