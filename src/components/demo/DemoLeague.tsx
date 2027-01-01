'use client'

import { Suspense, useMemo, useState } from 'react'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ChevronRight, Eye, Trophy } from 'lucide-react'
import { DraftRecap } from '@/components/draft/DraftRecap'
import { PlayoffBracket } from '@/components/league/PlayoffBracket'
import { ShareCard } from '@/components/league/ShareCard'
import { TeamFixtureList } from '@/components/league/TeamFixtureList'
import { TeamIcon } from '@/components/league/TeamIcon'
import { StandingsRow, type StandingStat } from '@/components/team-hq/StandingsRow'
import { HQCard, LoadingLine, MonChip, SectionHeader } from '@/components/team-hq/ui'
import { Button } from '@/components/ui/button'
import { loadFailed } from '@/components/ui/load-failed'
import { ScrollStrip } from '@/components/ui/scroll-strip'
import { useDraftRecapData, type RecapInput } from '@/hooks/useDraftRecapData'
import {
  DEMO_BRACKET, DEMO_LEADERS, DEMO_LEAGUE, DEMO_MATCHES, DEMO_MY_TEAM, DEMO_SCHEDULE, DEMO_SECTIONS, DEMO_STANDINGS, DEMO_TEAMS,
  demoHref, demoPlayoffCard, demoPrepHref, demoStandingsCard, demoTeam, demoTeamIndex,
  type DemoSection, type DemoStanding,
} from '@/lib/demo-league'
import { prepTarget, teamFixtures } from '@/lib/league-schedule-view'
import { cn } from '@/lib/utils'
import { getTeamColor } from '@/utils/team-colors'

// The prep tools (damage calc included) load only when that section opens.
const PrepWorkspace = dynamic(() => import('@/components/prep/PrepWorkspace').then(m => m.PrepWorkspace, loadFailed), {
  loading: () => <div className="page-wide"><LoadingLine text="Loading matchup prep…" /></div>,
})

const SECTION_LABELS: Record<DemoSection, string> = {
  standings: 'Standings', schedule: 'Schedule', teams: 'Teams', prep: 'Prep', bracket: 'Bracket', recap: 'Draft recap',
}
const signed = (n: number) => `${n > 0 ? '+' : ''}${n}`
const signColour = (n: number) => (n > 0 ? 'text-green-700 dark:text-green-400' : n < 0 ? 'text-red-700 dark:text-red-400' : 'text-muted-foreground')
const GRID = 'grid-cols-[2rem_minmax(0,1fr)_2.5rem_2.5rem_3.5rem_4rem_1.75rem]'
const STANDINGS_CARD = demoStandingsCard()
const PLAYOFF_CARD = demoPlayoffCard()
const RECAP_TEAMS: RecapInput[] = DEMO_TEAMS.map(t => ({ id: t.id, name: t.name, coach: t.coach, picks: t.picks }))
const PREP_PICKS = DEMO_TEAMS.flatMap(t => t.picks.map(p => ({ id: p.id, teamId: t.id, pokemonId: p.pokemonId, pokemonName: p.name, cost: p.cost })))
const loadDemoPicks = async (teamId: string, opponentId: string) => PREP_PICKS.filter(p => p.teamId === teamId || p.teamId === opponentId)
const opponentsOf = (teamId: string) => DEMO_MATCHES.filter(m => m.homeTeamId === teamId || m.awayTeamId === teamId).map(m => (m.homeTeamId === teamId ? m.awayTeamId : m.homeTeamId))

const statsOf = ({ record }: DemoStanding): StandingStat[] => [
  { key: 'wl', label: 'W-L', value: `${record.wins}-${record.losses}`, title: 'Wins-Losses', desktop: false },
  { key: 'w', label: 'W', value: record.wins, title: 'Wins', mobile: false },
  { key: 'l', label: 'L', value: record.losses, title: 'Losses', mobile: false },
  { key: 'gd', label: 'GD', value: signed(record.gameDiff), className: signColour(record.gameDiff), title: `${record.gamesWon} games won, ${record.gamesLost} lost` },
  { key: 'ko', label: 'KO +/-', value: signed(record.koDiff), className: signColour(record.koDiff), title: 'KO difference' },
]

function Standings() {
  const router = useRouter()
  const [open, setOpen] = useState<string | null>(DEMO_MY_TEAM)
  return (
    <>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <HQCard aria-label="Standings" className="overflow-hidden p-0 sm:p-0">
          <div className={cn('hidden items-center gap-3 border-b border-l-[3px] border-l-transparent px-4 py-2 text-xs font-medium text-muted-foreground sm:grid', GRID)}>
            <span className="text-center">#</span><span>Team</span>
            {statsOf(DEMO_STANDINGS[0]).filter(s => s.desktop !== false).map(s => <span key={s.key} title={s.title} className="text-right">{s.label}</span>)}
          </div>
          {DEMO_STANDINGS.map((entry, i) => {
            const { teamId, team } = entry.row
            return (
              <StandingsRow
                key={teamId}
                rank={i + 1}
                name={team.name}
                icon={<TeamIcon teamName={team.name} teamIndex={demoTeamIndex(teamId)} size="md" />}
                borderClass={getTeamColor(demoTeamIndex(teamId)).border}
                gridClass={GRID}
                stats={statsOf(entry)}
                scheduleOpen={open === teamId}
                onOpen={() => router.push(`${demoHref('teams')}#${teamId}`)}
                onToggleSchedule={() => setOpen(open === teamId ? null : teamId)}
                isLast={i === DEMO_STANDINGS.length - 1}
              >
                <div className="border-t bg-muted/20">
                  <TeamFixtureList hrefFor={f => `${demoHref('schedule')}#${f.matchId}`} fixtures={teamFixtures(DEMO_SCHEDULE, teamId)} currentWeek={DEMO_LEAGUE.weeks} />
                </div>
              </StandingsRow>
            )
          })}
        </HQCard>
        <HQCard aria-label="KO leaders" className="space-y-2">
          <SectionHeader as="h2" title="KO leaders" hint="From match reports" />
          <ol className="divide-y">
            {DEMO_LEADERS.slice(0, 8).map(({ pick, kos, faints }) => (
              <li key={pick.id} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <MonChip id={pick.pokemonId} name={pick.name} className="border-0 bg-transparent px-0 text-sm font-semibold" />
                  <p className="break-words text-xs text-muted-foreground">{demoTeam(pick.teamId).name}</p>
                </div>
                <p className="shrink-0 text-right text-sm font-semibold tabular-nums">{kos} KOs<span className="block text-xs font-normal text-muted-foreground">fainted {faints}</span></p>
              </li>
            ))}
          </ol>
        </HQCard>
      </div>
      <ShareCard card={STANDINGS_CARD} title="Standings card" summary="The table and KO leaders as a PNG to share" />
    </>
  )
}

function Schedule() {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {DEMO_SCHEDULE.map(week => (
        <HQCard key={week.weekNumber} aria-label={`Week ${week.weekNumber}`} className="space-y-1">
          <SectionHeader as="h2" title={`Week ${week.weekNumber}`} hint="Best of 3, games won" />
          <ul className="divide-y">
            {week.matches.map(m => (
              <li key={m.id} id={m.id} className="flex scroll-mt-28 items-center gap-3 rounded-md py-2 target:bg-primary/10">
                <div className="min-w-0 flex-1 space-y-1 text-sm">
                  {([[m.homeTeamId, m.homeTeam.name, m.homeGames], [m.awayTeamId, m.awayTeam.name, m.awayGames]] as const).map(([id, name, games]) => (
                    <p key={id} className={cn('flex items-center justify-between gap-2', id === m.winnerTeamId ? 'font-semibold' : 'text-muted-foreground')}>
                      <span className="min-w-0 break-words">{name}</span>
                      <span className="flex shrink-0 items-center gap-1 tabular-nums">
                        {id === m.winnerTeamId && <Trophy className="h-3.5 w-3.5 text-yellow-700 dark:text-yellow-400" aria-label="Winner" />}{games}
                      </span>
                    </p>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </HQCard>
      ))}
    </div>
  )
}

function Teams() {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {DEMO_TEAMS.map((team, i) => {
        const standing = DEMO_STANDINGS.findIndex(s => s.row.teamId === team.id)
        const { record } = DEMO_STANDINGS[standing]
        const last = teamFixtures(DEMO_SCHEDULE, team.id).at(-1)!
        return (
          <HQCard key={team.id} id={team.id} aria-label={team.name} className={cn('scroll-mt-28 space-y-3 border-l-[3px] target:ring-2 target:ring-ring', getTeamColor(i).border)}>
            <div className="flex items-center gap-3">
              <TeamIcon teamName={team.name} teamIndex={i} size="md" />
              <div className="min-w-0 flex-1">
                <h2 className="section-heading break-words">{team.name}</h2>
                <p className="text-xs text-muted-foreground tabular-nums">
                  Coach {team.coach} · {record.wins}-{record.losses}, place {standing + 1} · {team.picks.reduce((n, p) => n + p.cost, 0)} of {DEMO_LEAGUE.budget} points
                </p>
              </div>
            </div>
            <ul className="flex flex-wrap gap-1.5">
              {team.picks.map(p => <li key={p.id} className="min-w-0"><MonChip id={p.pokemonId} name={p.name} tag={`${p.cost} pts`} /></li>)}
            </ul>
            <Button asChild variant="outline" size="sm" className="min-h-11 md:min-h-8">
              <Link href={`${demoHref('schedule')}#${last.matchId}`}><Trophy className="mr-1.5 h-4 w-4" aria-hidden />Week {last.weekNumber} result vs {last.opponentName}</Link>
            </Button>
          </HQCard>
        )
      })}
    </div>
  )
}

function Bracket() {
  return (
    <>
      <h2 className="sr-only">Playoff bracket</h2>
      <PlayoffBracket tournament={DEMO_BRACKET} />
      <ShareCard card={PLAYOFF_CARD} title="Champion card" summary="The finished bracket as a PNG to share" defaultOpenDesktop />
    </>
  )
}

function Recap() {
  const data = useDraftRecapData(RECAP_TEAMS, DEMO_LEAGUE.formatId)
  const next = prepTarget(DEMO_SCHEDULE, DEMO_MY_TEAM)
  const { mons } = data
  const undrafted = useMemo(() => {
    const drafted = new Set(PREP_PICKS.map(p => p.pokemonId))
    return mons?.filter(p => !drafted.has(p.id))
  }, [mons])
  return (
    <DraftRecap
      {...data}
      draftName={DEMO_LEAGUE.name}
      formatId={DEMO_LEAGUE.formatId}
      draftType="points"
      budget={DEMO_LEAGUE.budget}
      viewerTeamId={DEMO_MY_TEAM}
      steps={{
        kind: 'room',
        build: `${demoPrepHref(DEMO_MY_TEAM, opponentsOf(DEMO_MY_TEAM)[0])}&tab=build`,
        prep: next?.kind === 'match' ? demoPrepHref(DEMO_MY_TEAM, next.opponentId) : demoHref('standings'),
        prepLabel: next?.label ?? 'View final standings',
      }}
      freeAgentsHref={null}
      previewAgents={undrafted}
    />
  )
}

/** "Pallet Town": a finished season anyone can look around. Nothing here reads or writes the database. */
export function DemoLeague({ section }: { section: DemoSection }) {
  return (
    <div className="min-h-screen bg-background">
      <div role="note" className="border-b bg-primary/10">
        <div className="mx-auto flex w-full max-w-7xl flex-col justify-between gap-x-4 gap-y-1 px-4 py-1.5 text-sm sm:flex-row sm:items-center sm:px-6">
          <p className="flex min-w-0 items-center gap-2"><Eye className="h-4 w-4 shrink-0" aria-hidden /><span><strong>Demo league</strong> · Read-only</span></p>
          <div className="flex gap-2">
            <Button asChild size="sm" className="min-h-11 max-sm:flex-1 max-sm:px-2 md:min-h-8"><Link href="/start-league">Start your own league</Link></Button>
            <Button asChild size="sm" variant="outline" className="min-h-11 max-sm:flex-1 max-sm:px-2 md:min-h-8"><Link href="/mock-draft?quick=1">Try a mock draft</Link></Button>
          </div>
        </div>
      </div>

      <div className={cn('page-wide', section === 'prep' ? 'pb-0 sm:pb-0' : 'space-y-4')}>
        <div>
          <h1 className="page-title">{DEMO_LEAGUE.name}<span className="sr-only">: {SECTION_LABELS[section]}</span></h1>
          <p className="text-sm text-muted-foreground">{DEMO_LEAGUE.formatName} · {DEMO_TEAMS.length} teams · season complete · you are viewing as {demoTeam(DEMO_MY_TEAM).name}</p>
        </div>
        <div className="relative mt-3">
          <ScrollStrip as="nav" activeKey={section} aria-label="Demo league" className="peer gap-1 rounded-xl bg-muted/60 p-1 scroll-pr-16">
            {DEMO_SECTIONS.map(s => (
              <Link
                key={s}
                data-strip-key={s}
                href={demoHref(s)}
                aria-current={s === section ? 'page' : undefined}
                className={cn('flex min-h-11 shrink-0 items-center rounded-lg px-4 text-sm font-medium', s === section ? 'bg-background shadow-sm' : 'text-muted-foreground hover:text-foreground')}
              >
                {SECTION_LABELS[s]}
              </Link>
            ))}
          </ScrollStrip>
          {/* A 24 px fade, then a solid 32 px strip: labels go out before they reach the chevron. */}
          <div aria-hidden data-testid="more-tabs" className="pointer-events-none absolute inset-y-0 right-0 hidden peer-data-[more-right]:flex">
            <div className="w-6 bg-gradient-to-l from-background to-transparent" />
            <div data-solid className="grid w-8 place-items-center bg-background"><ChevronRight className="h-5 w-5" /></div>
          </div>
        </div>
        {section === 'standings' && <Standings />}
        {section === 'schedule' && <Schedule />}
        {section === 'teams' && <Teams />}
        {section === 'bracket' && <Bracket />}
        {section === 'recap' && <Recap />}
      </div>
      {section === 'prep' && (
        <Suspense>
          <PrepWorkspace
            formatId={DEMO_LEAGUE.formatId}
            teams={DEMO_TEAMS}
            myTeamId={DEMO_MY_TEAM}
            storeKey={null}
            defaultOpponent={id => opponentsOf(id)[0]}
            loadPicks={loadDemoPicks}
            basePath={demoHref('prep')}
            needTeamsText=""
          />
        </Suspense>
      )}
    </div>
  )
}
