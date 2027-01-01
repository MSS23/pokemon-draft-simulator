'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { CircleCheck, CircleDashed, Circle, ListChecks, Loader2, Swords, Trophy } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { HQCard, SectionHeader } from '@/components/team-hq/ui'
import type { SeasonStart } from '@/hooks/useSeasonStart'
import { copyText } from '@/lib/copy-text'
import { notify } from '@/lib/notifications'
import { readLeagueRules } from '@/lib/league-rules/schema'
import { captainWindow } from '@/lib/league-rules/tera-captains'
import { cn } from '@/lib/utils'
import {
  launchpadSections, rosterPaste,
  type LaunchpadSnapshot, type LaunchpadStep,
} from '@/lib/post-draft-launchpad'

type DiscordState = LaunchpadSnapshot['discord']

const LINK_LABEL: Record<LaunchpadStep['id'], (s: LaunchpadStep) => string> = {
  'review-rosters': () => 'View rosters',
  'create-season': s => (s.href?.startsWith('/tournament') ? 'Open bracket' : s.href?.endsWith('/admin') ? 'Generate schedule' : 'Open schedule'),
  'tera-declarations': () => 'League settings',
  'discord-results': s => (s.status === 'todo' ? 'Connect Discord' : 'Discord settings'),
  'copy-roster': () => 'Copy roster',
  'declare-captains': () => 'Open team page',
  'build-team': () => 'Open Build',
  'prep-next': s => (s.status === 'blocked' ? 'Prep a matchup' : s.title),
}

const deadlineText = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })

const firstTodo = (steps: LaunchpadStep[]) => steps.find(s => s.status === 'todo')

function StatusIcon({ status }: { status: LaunchpadStep['status'] }) {
  if (status === 'done') return <CircleCheck className="h-5 w-5 shrink-0 text-green-600 dark:text-green-500" aria-label="Done" />
  if (status === 'blocked') return <CircleDashed className="h-5 w-5 shrink-0 text-muted-foreground" aria-label="Waiting" />
  return <Circle className="h-5 w-5 shrink-0 text-primary" aria-label="To do" />
}

/**
 * Next steps after the last pick: a commissioner checklist (host or league
 * commissioner) and a coach checklist (owns a team). Guests and spectators
 * see nothing here. State is derived from real data each visit; the only
 * thing stored is this viewer's "Hide". Once the season is running it is one
 * summary line until opened.
 */
export function PostDraftLaunchpad({ draftId, room, userId, isHost, league, leagueUnknown, season, myTeamId, teams, minRoster, draftSettings, myRoster, onCreateSeason }: {
  draftId: string
  room: string
  userId: string | null
  isHost: boolean
  league: { id: string; knockout: boolean; commissionerId: string | null } | null
  /** A season exists or may exist, but is not loaded. */
  leagueUnknown?: boolean
  /** From useSeasonStart. */
  season: SeasonStart | null
  myTeamId: string | null
  /** `pickIds`: the roster now. Without it a captain that left the team still counts as declared. */
  teams: { id: string; name: string; picks: number; pickIds?: string[] }[]
  minRoster: number
  draftSettings: unknown
  myRoster: { teamName: string; pokemonNames: string[] } | null
  onCreateSeason: (kind: 'league' | 'knockout') => void
}) {
  const isCommissioner = !!userId && league?.commissionerId === userId
  const canRun = isHost || isCommissioner
  const dismissKey = `launchpad:dismissed:${draftId}:${userId ?? 'guest'}`
  const [dismissed, setDismissed] = useState(false)
  const [discord, setDiscord] = useState<DiscordState>(null)
  const [copied, setCopied] = useState(false)
  const [built, setBuilt] = useState(false)
  const [posting, setPosting] = useState(false)
  const [opened, setOpened] = useState(false)

  useEffect(() => {
    try { setDismissed(localStorage.getItem(dismissKey) === '1') } catch { setDismissed(false) }
  }, [dismissKey])

  useEffect(() => {
    let active = true
    setDiscord(null)
    if (!canRun) return
    fetch(`/api/draft/${draftId}/discord`)
      .then(async res => {
        if (!res.ok) return
        const { settings } = await res.json() as { settings: { draftWebhook: string | null; leagueWebhook: string | null; events: Record<string, boolean>; draftResultsPosted?: boolean } }
        if (active) setDiscord({ connected: !!(settings.draftWebhook || settings.leagueWebhook), enabled: settings.events?.draftResults !== false, posted: !!settings.draftResultsPosted })
      })
      .catch(() => { /* Discord unavailable: the step is left out. */ })
    return () => { active = false }
  }, [canRun, draftId])

  useEffect(() => {
    if (!myTeamId || !userId) return
    const prefixes = [`prep:draft:${draftId}:${userId}:build:${myTeamId}:`, ...(league ? [`prep:${league.id}:${userId}:build:${myTeamId}:`] : [])]
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i)
        if (key && prefixes.some(p => key.startsWith(p))) { setBuilt(true); return }
      }
    } catch { /* storage blocked */ }
  }, [draftId, league, myTeamId, userId])

  const tera = useMemo(() => {
    const rules = readLeagueRules(draftSettings)
    const declared = Object.entries(rules.teraCaptainDeclarations).filter(([, d]) => d.pickIds.length > 0)
    const replaceTeamIds = declared.filter(([id, d]) => {
      const roster = teams.find(t => t.id === id)?.pickIds
      if (!roster) return false
      const { state, departed } = captainWindow(rules.teraCaptains, roster.map(pickId => ({ id: pickId })), d.pickIds, Date.now())
      return departed.length > 0 && state !== 'closed'
    }).map(([id]) => id)
    return {
      enabled: rules.teraCaptains.enabled,
      declaredTeamIds: declared.map(([id]) => id).filter(id => !replaceTeamIds.includes(id)),
      replaceTeamIds,
      deadline: rules.teraCaptains.declarationDeadline,
    }
  }, [draftSettings, teams])

  const sections = launchpadSections({
    viewer: { isHost, isCommissioner, teamId: myTeamId },
    room,
    minRoster,
    teams,
    league: league ? { id: league.id, knockout: league.knockout } : null,
    leagueUnknown,
    scheduleWeeks: league && !league.knockout ? season?.weeks ?? null : null,
    next: season?.next ?? null,
    tera,
    discord,
    copied,
    built,
    now: Date.now(),
  })
  if (!sections.length) return null

  const setHidden = (hidden: boolean) => {
    setDismissed(hidden)
    try { if (hidden) localStorage.setItem(dismissKey, '1'); else localStorage.removeItem(dismissKey) } catch { /* storage blocked */ }
  }

  if (dismissed) {
    return (
      <div id="next-steps" className="mb-4 flex scroll-mt-16 justify-end">
        <Button variant="outline" size="sm" className="min-h-11 sm:min-h-9" onClick={() => setHidden(false)}>
          <ListChecks className="mr-1.5 h-4 w-4" aria-hidden="true" />Show next steps
        </Button>
      </div>
    )
  }

  const copyRoster = async () => {
    if (!myRoster) return
    if (!await copyText(rosterPaste(myRoster.teamName, myRoster.pokemonNames), 'your roster')) return
    setCopied(true)
    notify.success('Roster copied', 'Species only, without sets. Paste it into the Showdown teambuilder.')
  }

  const postDiscord = async () => {
    setPosting(true)
    try {
      const res = await fetch(`/api/draft/${draftId}/discord`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'draftResults' }) })
      const body = await res.json().catch(() => ({})) as { ok?: boolean; alreadyPosted?: boolean; error?: string }
      if (!res.ok || !body.ok) throw new Error(body.error || 'Discord did not accept the post.')
      setDiscord(d => (d ? { ...d, posted: true } : d))
      notify.success(body.alreadyPosted ? 'Already posted' : 'Posted to Discord', body.alreadyPosted ? 'The draft results were posted earlier.' : 'Draft results are in your Discord channel.')
    } catch (err) {
      notify.error('Discord', err instanceof Error ? err.message : 'Something went wrong.')
    } finally {
      setPosting(false)
    }
  }

  const total = sections.reduce((n, s) => n + s.steps.length, 0)
  const done = sections.reduce((n, s) => n + s.done, 0)
  const rowButton = 'min-h-11 w-full sm:w-auto sm:min-h-9'

  // One filled button per checklist: the first thing left to do.
  const actionFor = (step: LaunchpadStep, primary: boolean) => {
    const variant = primary ? 'default' : 'outline'
    if (step.action === 'create-season') {
      return (
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
          <Button size="sm" variant={variant} className={rowButton} onClick={() => onCreateSeason('league')}><Trophy className="mr-1.5 h-4 w-4" aria-hidden="true" />League Season</Button>
          <Button size="sm" variant="outline" className={rowButton} onClick={() => onCreateSeason('knockout')}><Swords className="mr-1.5 h-4 w-4" aria-hidden="true" />Knockout Tournament</Button>
        </div>
      )
    }
    if (step.action === 'post-discord') {
      return <Button size="sm" variant={variant} className={rowButton} disabled={posting} onClick={() => void postDiscord()}>{posting && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" />}Post to Discord</Button>
    }
    if (step.action === 'copy-roster') {
      return <Button size="sm" variant={variant} className={rowButton} disabled={!myRoster?.pokemonNames.length} onClick={() => void copyRoster()}>{step.status === 'done' ? 'Copy again' : 'Copy roster'}</Button>
    }
    if (step.href) {
      return (
        <Button asChild size="sm" variant={variant} className={rowButton}>
          <Link href={step.href}>{LINK_LABEL[step.id](step)}</Link>
        </Button>
      )
    }
    return null
  }

  return (
    <HQCard id="next-steps" aria-labelledby="launchpad-title" className="mb-6">
      <SectionHeader
        as="h2"
        id="launchpad-title"
        icon={ListChecks}
        title="Next steps"
        hint={`${done} of ${total} done`}
        action={
          <span className="flex gap-1">
            {season?.started && <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" aria-expanded={opened} onClick={() => setOpened(!opened)}>{opened ? 'Show less' : 'Show checklist'}</Button>}
            <Button variant="ghost" size="sm" className="min-h-11 sm:min-h-8" onClick={() => setHidden(true)}>Hide</Button>
          </span>
        }
      />
      {(opened || !season?.started) && (
      <div className={cn('mt-3 grid gap-4', sections.length > 1 && 'lg:grid-cols-2')}>
        {sections.map(section => (
          <div key={section.role} className="min-w-0">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-sm font-semibold">{section.title}</h3>
              <span className="text-xs text-muted-foreground tabular-nums">{section.done} of {section.steps.length} done</span>
            </div>
            <ol className="mt-1 divide-y">
              {section.steps.map(step => (
                <li key={step.id} data-step={step.id} data-status={step.status} className="flex min-h-11 flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:gap-3">
                  <div className="flex min-w-0 flex-1 items-start gap-2">
                    <StatusIcon status={step.status} />
                    <div className="min-w-0">
                      <p className={cn('text-sm font-medium', step.status === 'done' && 'text-muted-foreground')}>{step.title}</p>
                      <p className="break-words text-xs text-muted-foreground">{step.detail}</p>
                      {step.deadline && <p className="text-xs text-muted-foreground">Deadline: {deadlineText(step.deadline)}</p>}
                    </div>
                  </div>
                  {actionFor(step, step === firstTodo(section.steps))}
                </li>
              ))}
            </ol>
          </div>
        ))}
      </div>
      )}
    </HQCard>
  )
}
