'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { Award, ClipboardCopy, Hammer, Search, Swords, Tag, Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CollapsibleBlock, Eyebrow, HQCard, HQ_CHIP, LoadingLine, MonChip, SectionHeader, StatusPill, TypeChip } from '@/components/team-hq/ui'
import { ShareCard } from '@/components/league/ShareCard'
import { gradeCategories, gradeDraft, FAST, MID, TIER_WIDTH, type Gap, type Grade, type GradePick, type PoolEntry, type TeamGrade } from '@/lib/draft-grades'
import { filterByNeeds, gapNeed, parseNeeds } from '@/lib/free-agent-needs'
import { copyText } from '@/lib/copy-text'
import { notify } from '@/lib/notifications'
import { SHARED_WEAKNESS } from '@/lib/team-analysis/draft-needs'
import { rosterPaste } from '@/lib/post-draft-launchpad'
import { getPrepRules } from '@/lib/prep/format-rules'
import type { PrepData } from '@/lib/prep/types'
import type { RecapCard } from '@/lib/share-card'
import { cn } from '@/lib/utils'
import type { Pokemon } from '@/types'
import { formatPokemonName } from '@/utils/pokemon'
import { getTeamColor } from '@/utils/team-colors'

const GRADE_FILL: Record<Grade, string> = {
  A: 'bg-green-700 text-white', B: 'bg-sky-700 text-white', C: 'bg-amber-300 text-amber-950', D: 'bg-red-700 text-white',
}

/** Letter on its own colour; a dash when there is nothing to grade. */
export function GradeBadge({ grade, large = false }: { grade: Grade | null; large?: boolean }) {
  return (
    <span
      role="img"
      aria-label={grade ? `Grade ${grade}` : 'No grade'}
      className={cn('inline-grid shrink-0 place-items-center rounded-lg font-display font-bold leading-none', large ? 'h-16 w-16 text-4xl' : 'h-9 w-9 text-lg', grade ? GRADE_FILL[grade] : 'bg-muted text-muted-foreground')}
    >
      {grade ?? '–'}
    </span>
  )
}

export interface RecapTeam { id: string; name: string; coach?: string; picks: GradePick[] }

/** A drafted room links Build and Prep; a mock has no opponent or schedule, so it offers what works without them. */
export type RecapSteps =
  | { kind: 'room'; build: string; prep: string; prepLabel: string }
  | { kind: 'mock'; create: string; onCreate?: () => void }

export interface DraftRecapProps {
  draftName: string
  teams: RecapTeam[]
  /** The format's list prices; empty when they are not known, and value is then not graded. */
  pool: PoolEntry[]
  formatId?: string
  draftType: 'points' | 'tiered' | 'auction'
  /** Points per team; ignored in a tiered draft. */
  budget: number
  /** The team shown first as "your team"; null for a spectator. */
  viewerTeamId: string | null
  /** Movepools and whether they are still loading: grades wait for them, so a letter never changes on screen. */
  prepData: PrepData | null
  loading: boolean
  /** Set when the Pokemon catalogue did not load, so nothing can be graded. */
  retry?: (() => void) | null
  /** Set when the movepools did not load, so some roles could not be checked. */
  retryMovepools: (() => void) | null
  /** Next steps for the viewer's team; null hides them. */
  steps: RecapSteps | null
  /** Free Agents link for these gaps; null when there is no league to sign from. */
  freeAgentsHref: ((gaps: Gap[]) => string) | null
  /** Undrafted Pokemon a gap opens as a read-only list, for the demo league that has no free agency page. */
  previewAgents?: Pokemon[]
}

const points = (n: number) => `${n} ${n === 1 ? 'point' : 'points'}`

export function recapCard(draft: string, team: RecapTeam, index: number, graded: TeamGrade, budget: number | null): RecapCard | null {
  if (!graded.grade) return null
  return {
    kind: 'recap',
    draft,
    team: { name: team.name, color: getTeamColor(index).hex },
    grade: graded.grade,
    spent: budget === null ? '' : `${graded.spent} of ${budget} points`,
    reasons: gradeCategories(graded.reasons).map(c => ({ text: `${c.label}. ${c.reasons.map(r => r.text).join('. ')}`, good: c.reasons.every(r => r.tone !== 'bad') })),
    keyPicks: graded.keyPicks.map(p => ({ id: p.id, name: p.name, note: budget === null ? '' : points(p.cost) })),
  }
}

/** What a coach does next. The export here is the roster only: full sets export from Build. */
function NextSteps({ team, steps }: { team: RecapTeam; steps: RecapSteps }) {
  const copy = async () => {
    if (await copyText(rosterPaste(team.name, team.picks.map(p => p.name)), 'the roster')) {
      notify.success('Roster copied', 'Species only, without sets. Paste it into the Showdown teambuilder.')
    }
  }
  // Phones: the main action on its own row, the other two side by side.
  const row = 'grid grid-cols-2 gap-2 sm:grid-cols-3'
  const main = 'min-h-11 max-sm:col-span-2'
  const other = 'h-auto min-h-11 min-w-0 whitespace-normal px-2 py-1.5 text-center leading-tight'
  const exportRoster = <Button variant="outline" className={other} onClick={() => void copy()}><ClipboardCopy className="mr-2 h-4 w-4 shrink-0" aria-hidden />Export roster (species only)</Button>
  if (steps.kind === 'mock') {
    return (
      <nav aria-label="Next steps" className="space-y-2">
        <div className="grid gap-2 sm:grid-cols-2">
          <Button asChild className="min-h-11"><Link href={steps.create} onClick={steps.onCreate}><Users className="mr-2 h-4 w-4" aria-hidden />Run this draft with friends</Link></Button>
          {exportRoster}
        </div>
        <p className="text-sm text-muted-foreground">
          Build sets and Prep Week 1 need a real draft, because a mock has no opponent or schedule.{' '}
          <Link href="/demo/pallet-town/prep" className="font-medium text-primary underline-offset-4 hover:underline">Try them in the demo league</Link>
        </p>
      </nav>
    )
  }
  return (
    <nav aria-label="Next steps" className={row}>
      <Button asChild className={main}><Link href={steps.build}><Hammer className="mr-2 h-4 w-4" aria-hidden />Build sets</Link></Button>
      {exportRoster}
      <Button asChild variant="outline" className={other}><Link href={steps.prep}><Swords className="mr-2 h-4 w-4 shrink-0" aria-hidden />{steps.prepLabel}</Link></Button>
    </nav>
  )
}

function Reasons({ graded }: { graded: TeamGrade }) {
  return (
    <ul className="space-y-1.5">
      {gradeCategories(graded.reasons).map(c => (
        <li key={c.part} className="flex items-start gap-2 text-sm">
          <StatusPill tone={c.reasons.find(r => r.tone === 'bad')?.tone ?? c.reasons[0].tone} className="mt-0.5 min-w-[6rem] text-center tabular-nums">{c.label}</StatusPill>
          <span className="min-w-0 break-words">{c.reasons.map(r => r.text).join('. ')}</span>
        </li>
      ))}
    </ul>
  )
}

function HowGradesWork({ doubles }: { doubles: boolean }) {
  return (
    <details className="text-xs text-muted-foreground">
      <summary className="flex min-h-11 cursor-pointer items-center font-medium md:min-h-8">How grades work</summary>
      <div className="space-y-1.5 pb-1">
        <p className="text-foreground">A: 75 or more. B: 60 to 74. C: 45 to 59. D: under 45.</p>
        <p><strong>Roles (40):</strong> an equal share for each key {doubles ? 'doubles' : 'singles'} role the team covers.</p>
        <p><strong>Defence (20):</strong> loses 5 points for each type that {SHARED_WEAKNESS} or more of the team are weak to while fewer resist it.</p>
        <p>
          <strong>Value (40):</strong> what you paid against the average price of Pokémon within {TIER_WIDTH} base stat points.
          Paying the average scores 20, 10% less scores 40 and 10% more scores 0.
        </p>
        <p>Anything that cannot be checked is left out and the rest is scaled up to 100.</p>
      </div>
    </details>
  )
}

const SHOWN_AGENTS = 6

/** Read-only answer to "who could fill this gap?" for a league without a free agency page. */
function AgentPreview({ gap, agents, prepData }: { gap: Gap; agents: Pokemon[]; prepData: PrepData | null }) {
  const found = filterByNeeds(agents, parseNeeds(gapNeed(gap)), prepData)
  return (
    <div role="status" className="space-y-2 rounded-lg border p-3 text-sm">
      <p className="font-medium">Free agents that fill &ldquo;{gapText(gap)}&rdquo;</p>
      {found.length ? (
        <ul className="flex flex-wrap gap-1.5">
          {found.slice(0, SHOWN_AGENTS).map(p => <li key={p.id} className="min-w-0"><MonChip id={p.id} name={p.name} tag={`${p.cost} pts`} /></li>)}
        </ul>
      ) : <p>No undrafted Pokémon fills it.</p>}
      <p className="text-xs text-muted-foreground">{found.length > SHOWN_AGENTS && `${found.length - SHOWN_AGENTS} more. `}Preview only. In your own league, this opens Free agency with the filter on.</p>
    </div>
  )
}

/** Roster, weaknesses, speed groups and roles of one team. */
function TeamDetails({ team, graded, showPoints }: { team: RecapTeam; graded: TeamGrade; showPoints: boolean }) {
  const holes = graded.gaps.flatMap(g => (g.kind === 'type' ? [g] : []))
  const speeds = [[`Fast, ${FAST}+`, graded.speed.fast], [`Middle, ${MID}-${FAST - 1}`, graded.speed.mid], [`Slow, under ${MID}`, graded.speed.slow]] as const
  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Eyebrow>Roster</Eyebrow>
        <ul className="flex flex-wrap gap-1.5">
          {team.picks.map(p => <li key={p.id} className="min-w-0"><MonChip id={p.id} name={p.name} tag={showPoints ? `${p.cost} pts` : undefined} /></li>)}
        </ul>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Eyebrow>Type weaknesses</Eyebrow>
          {holes.length ? (
            <ul className="space-y-1 text-sm">
              {holes.map(h => <li key={h.type} className="flex flex-wrap items-center gap-2"><TypeChip type={h.type} /><span>{h.weak} weak, {h.resist} resist</span></li>)}
            </ul>
          ) : <p className="text-sm">None shared. A type is listed when {SHARED_WEAKNESS} or more are weak to it and fewer resist it.</p>}
        </div>
        <div className="space-y-1.5">
          <Eyebrow>Roles</Eyebrow>
          <ul className="flex flex-wrap gap-1.5">
            {graded.roles.map(r => (
              <li key={r.id} title={r.have?.length ? r.have.map(formatPokemonName).join(', ') : undefined}>
                <StatusPill tone={r.have === null ? 'neutral' : r.have.length ? 'good' : 'bad'}>
                  {r.label}: {r.have === null ? 'not checked' : r.have.length || 'none'}
                </StatusPill>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <div className="space-y-1.5">
        <Eyebrow>Speed tiers (base Speed)</Eyebrow>
        <dl className="grid gap-2 sm:grid-cols-3">
          {speeds.map(([label, mons]) => (
            <div key={label} className="min-w-0 rounded-lg border p-2">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="break-words text-sm">{mons.length ? mons.map(m => `${formatPokemonName(m.name)} ${m.speed}`).join(', ') : 'None'}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  )
}

const gapText = (gap: Gap) => (gap.kind === 'role' ? `No ${gap.label}` : `${gap.weak} weak to ${gap.type.charAt(0).toUpperCase()}${gap.type.slice(1)}, ${gap.resist} resist`)

/** Grades, steals and gaps after a draft: real rooms, finished mock drafts and the demo league all use it. */
export function DraftRecap({ draftName, teams, pool, formatId, draftType, budget, viewerTeamId, prepData, loading, retry, retryMovepools, steps, freeAgentsHref, previewAgents }: DraftRecapProps) {
  const [openGap, setOpenGap] = useState<string | null>(null)
  const { doubles } = getPrepRules(formatId)
  const { teams: graded, steals } = useMemo(() => gradeDraft(teams, { pool, prepData, doubles, draftType }), [teams, pool, prepData, doubles, draftType])
  const shownBudget = draftType === 'tiered' ? null : budget
  const rows = teams.map((team, index) => ({ team, index, graded: graded[index] }))
  const mine = rows.find(r => r.team.id === viewerTeamId && r.team.picks.length > 0) ?? null
  const ranked = [...rows].sort((a, b) => b.graded.score - a.graded.score || a.index - b.index)
  const teamName = (id: string) => teams.find(t => t.id === id)?.name ?? ''
  const unchecked = mine?.graded.roles.filter(r => r.have === null).map(r => r.label) ?? []
  const card = mine && recapCard(draftName, mine.team, mine.index, mine.graded, shownBudget)

  // The next steps need no grades, so they show while the data loads and when it does not.
  const nextSteps = mine && steps && <NextSteps team={mine.team} steps={steps} />

  if (loading || retry) {
    return (
      // The recap is taller than the screen: hold that space, or everything below it jumps down when it arrives.
      <div className={cn('mb-6 space-y-4', loading && 'min-h-dvh')}>
        {nextSteps}
        {loading || !retry ? <HQCard aria-label="Draft recap"><LoadingLine text="Grading the draft…" /></HQCard> : (
          <HQCard aria-label="Draft recap" role="alert" className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm">Pokémon data did not load, so this draft is not graded yet.</p>
            <Button variant="outline" className="min-h-11" onClick={retry}>Try again</Button>
          </HQCard>
        )}
      </div>
    )
  }

  return (
    <section aria-label="Draft recap" data-draft-recap className="mb-6 space-y-4">
      <div className={cn('grid items-start gap-4', mine && 'lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]')}>
        {mine && (
          <HQCard aria-labelledby="recap-mine" className="space-y-4">
            <div className="flex items-center gap-4">
              <GradeBadge grade={mine.graded.grade} large />
              <div className="min-w-0">
                <h2 id="recap-mine" className="section-heading break-words">{mine.team.name}</h2>
                <p className="text-sm text-muted-foreground tabular-nums">
                  {mine.graded.score} of 100{shownBudget !== null && <> · {mine.graded.spent} of {shownBudget} points spent</>}
                </p>
              </div>
            </div>
            <Reasons graded={mine.graded} />
            {nextSteps}
            <HowGradesWork doubles={doubles} />
            <TeamDetails team={mine.team} graded={mine.graded} showPoints={shownBudget !== null} />
          </HQCard>
        )}
        <div className={cn('grid min-w-0 gap-4', !mine && 'lg:grid-cols-2')}>
          {mine && (
            <HQCard aria-labelledby="recap-gaps" className="space-y-3">
              <SectionHeader as="h2" id="recap-gaps" icon={Search} title="Your team's gaps" />
              {mine.graded.gaps.length ? (
                <>
                  <ul className="flex flex-wrap gap-1.5">
                    {mine.graded.gaps.map(gap => {
                      const text = gapText(gap)
                      return (
                        <li key={text}>
                          {freeAgentsHref
                            ? <Link href={freeAgentsHref([gap])} aria-label={`${text}: find free agents`} className={cn(HQ_CHIP, 'min-h-11 px-3 hover:bg-muted md:min-h-8')}>{text}</Link>
                            : previewAgents
                              ? <button type="button" aria-expanded={openGap === text} onClick={() => setOpenGap(openGap === text ? null : text)} className={cn(HQ_CHIP, 'min-h-11 px-3 hover:bg-muted md:min-h-8', openGap === text && 'border-primary')}>{text}</button>
                              : <span className={HQ_CHIP}>{text}</span>}
                        </li>
                      )
                    })}
                  </ul>
                  {freeAgentsHref
                    ? <Button asChild className="min-h-11 w-full"><Link href={freeAgentsHref(mine.graded.gaps)}>Find free agents for these gaps</Link></Button>
                    : previewAgents
                      ? mine.graded.gaps.filter(g => gapText(g) === openGap).map(g => <AgentPreview key={openGap} gap={g} agents={previewAgents} prepData={prepData} />)
                      : <p className="text-xs text-muted-foreground">In a league, each gap links to the free agents that fill it.</p>}
                  {!freeAgentsHref && previewAgents && !openGap && <p className="text-xs text-muted-foreground">Open a gap to see free agents that fill it.</p>}
                </>
              ) : <p className="text-sm">{unchecked.length ? 'No gaps in what could be checked.' : 'No gaps found. Every key role is covered.'}</p>}
              {unchecked.length > 0 && (
                <div role="status" className="space-y-2 rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 text-sm">
                  <p>Not checked: {unchecked.join(', ')}. Movepools did not load, so these roles may still be missing.</p>
                  {retryMovepools && <Button variant="outline" className="min-h-11" onClick={retryMovepools}>Try again</Button>}
                </div>
              )}
            </HQCard>
          )}
          {draftType !== 'tiered' && (
            <HQCard aria-labelledby="recap-steals" className="space-y-3">
              <SectionHeader as="h2" id="recap-steals" icon={Tag} title="Steals of the draft" hint="Price paid against Pokémon of similar base stats" />
              {steals.length ? (
                <ol className="divide-y">
                  {steals.map(s => (
                    <li key={s.teamId + s.pick.id} className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0">
                      <div className="min-w-0">
                        <MonChip id={s.pick.id} name={s.pick.name} className="border-0 bg-transparent px-0 text-sm font-semibold" />
                        <p className="break-words text-xs text-muted-foreground">{teamName(s.teamId)}</p>
                      </div>
                      <p className="shrink-0 text-right text-xs tabular-nums">
                        <StatusPill tone="good">{s.delta} under</StatusPill>
                        <span className="mt-0.5 block text-muted-foreground">paid {s.pick.cost}, going rate {s.expected}</span>
                      </p>
                    </li>
                  ))}
                </ol>
              ) : <p className="text-sm text-muted-foreground">{pool.length ? 'No pick went for a point or more under its going rate.' : 'List prices could not be loaded, so value was not graded.'}</p>}
            </HQCard>
          )}
        </div>
      </div>

      {card && <ShareCard card={card} title="Draft recap card" summary="Your grade and key picks as a PNG to share" defaultOpenDesktop />}

      <HQCard aria-labelledby="recap-teams">
        <SectionHeader as="h2" id="recap-teams" icon={mine ? Users : Award} title="Every team's grade" hint="Open a team for its roster, weaknesses, speed and roles" />
        <ul className="mt-2 divide-y">
          {ranked.map(({ team, graded: g }) => (
            <li key={team.id} className="flex items-start gap-3 py-2">
              <div className="pt-1"><GradeBadge grade={g.grade} /></div>
              <CollapsibleBlock
                headingLevel="h3"
                className="flex-1"
                title={<>{team.name}{team.id === viewerTeamId && <span className="font-normal text-muted-foreground"> (you)</span>}</>}
                summary={[team.coach, shownBudget === null ? '' : `${g.spent} of ${shownBudget} points`, g.reasons.find(r => r.tone === 'bad')?.text ?? g.reasons[0].text].filter(Boolean).join(' · ')}
                bodyClassName="space-y-4 pb-2"
              >
                <Reasons graded={g} />
                {team.picks.length > 0 && <TeamDetails team={team} graded={g} showPoints={shownBudget !== null} />}
              </CollapsibleBlock>
            </li>
          ))}
        </ul>
        {!mine && <div className="mt-2 border-t pt-2"><HowGradesWork doubles={doubles} /></div>}
      </HQCard>
    </section>
  )
}
