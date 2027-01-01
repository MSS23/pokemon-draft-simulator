/**
 * Post-Draft Launchpad (spec batch4 §2.1): the next-step checklists on the
 * results page. Every step's status is derived from one snapshot of real data
 * (rosters, league + schedule, Tera Captain declarations, the stored Discord
 * post key); nothing here is stored. Only the viewer's "hide" is kept, by the
 * component, in localStorage.
 */

import type { PrepTarget } from '@/lib/league-schedule-view'

export type StepStatus = 'done' | 'todo' | 'blocked'
export type StepAction = 'create-season' | 'post-discord' | 'copy-roster'
export type StepId =
  | 'review-rosters' | 'create-season' | 'tera-declarations' | 'discord-results'
  | 'copy-roster' | 'declare-captains' | 'build-team' | 'prep-next'

export interface LaunchpadStep {
  id: StepId
  title: string
  detail: string
  status: StepStatus
  /** Where the row leads (also for a blocked row with a fallback). */
  href?: string
  /** A button on the row instead of a link. */
  action?: StepAction
  /** ISO time the component shows in the viewer's time zone. */
  deadline?: string | null
}

export interface LaunchpadSection {
  role: 'commissioner' | 'coach'
  title: string
  steps: LaunchpadStep[]
  done: number
}

export interface LaunchpadSnapshot {
  viewer: { isHost: boolean; isCommissioner: boolean; teamId: string | null }
  room: string
  minRoster: number
  teams: { id: string; name: string; picks: number }[]
  league: { id: string; knockout: boolean } | null
  /** `league` is null but a season exists or may exist (still loading, or the read failed): never offer to create one. */
  leagueUnknown?: boolean
  /** Weeks with at least one match; null while loading. */
  scheduleWeeks: number | null
  /** What the viewer preps next (prepTarget). */
  next: PrepTarget | null
  /** `replaceTeamIds`: teams that declared, but a captain left since; they are not in `declaredTeamIds`. */
  tera: { enabled: boolean; declaredTeamIds: string[]; replaceTeamIds?: string[]; deadline: string | null }
  /** null = Discord settings not readable (not migrated, or still loading): the step is left out and not counted. */
  discord: { connected: boolean; enabled: boolean; posted: boolean } | null
  /** Roster copied during this visit (not stored). */
  copied: boolean
  /** A Build is saved on this device for the viewer's team. */
  built: boolean
  now: number
}

const SEASON_UNKNOWN = 'Your season is not loaded yet. See the note above.'

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** The viewer's prep links: league prep for a season, else the draft's own prep. */
export function prepHref(s: Pick<LaunchpadSnapshot, 'room' | 'league'> & { viewer: { teamId: string | null } }, opts: { opponent?: string; week?: number; tab?: 'build' } = {}): string {
  const team = s.viewer.teamId
  const base = s.league && !s.league.knockout ? `/league/${s.league.id}/prep` : `/draft/${s.room}/prep`
  const q = new URLSearchParams()
  if (team) q.set('team', team)
  if (opts.opponent) q.set('opponent', opts.opponent)
  if (opts.week) q.set('week', String(opts.week))
  if (opts.tab) q.set('tab', opts.tab)
  const qs = q.toString()
  return qs ? `${base}?${qs}` : base
}

function commissionerSteps(s: LaunchpadSnapshot): LaunchpadStep[] {
  const steps: LaunchpadStep[] = []
  // Short rosters are the page's one commissioner alert (shortRosters), not a second warning here.
  if (!shortRosters(s.teams, s.minRoster)) {
    steps.push({ id: 'review-rosters', title: 'Review rosters', status: 'done', detail: `All ${plural(s.teams.length, 'roster')} have ${s.minRoster} or more`, href: '#team-rosters' })
  }

  if (s.leagueUnknown) {
    steps.push({ id: 'create-season', title: 'Create the season', status: 'blocked', detail: SEASON_UNKNOWN })
  } else if (!s.league) {
    steps.push({ id: 'create-season', title: 'Create the season', status: 'todo', detail: 'Choose a League Season or a Knockout Tournament.', action: 'create-season' })
  } else if (s.league.knockout) {
    steps.push({ id: 'create-season', title: 'Create the season', status: 'done', detail: 'Knockout bracket created', href: `/tournament/${s.league.id}` })
  } else if (s.scheduleWeeks === null) {
    steps.push({ id: 'create-season', title: 'Create the season', status: 'todo', detail: 'Checking the schedule…', href: `/league/${s.league.id}/schedule` })
  } else if (s.scheduleWeeks > 0) {
    steps.push({ id: 'create-season', title: 'Create the season', status: 'done', detail: `Schedule ready: ${plural(s.scheduleWeeks, 'week')}`, href: `/league/${s.league.id}/schedule` })
  } else {
    steps.push({ id: 'create-season', title: 'Create the season', status: 'todo', detail: 'League created. Generate the schedule.', href: `/league/${s.league.id}/admin` })
  }

  if (s.tera.enabled) {
    const declared = s.teams.filter(t => s.tera.declaredTeamIds.includes(t.id)).length
    const replacing = s.teams.filter(t => s.tera.replaceTeamIds?.includes(t.id)).length
    const count = `${declared} of ${plural(s.teams.length, 'team')} declared${replacing ? `, ${replacing} to replace a captain` : ''}`
    steps.push(!s.league
      ? { id: 'tera-declarations', title: 'Open Tera Captain declarations', status: 'blocked', detail: s.leagueUnknown ? SEASON_UNKNOWN : 'Create the season first. Coaches declare on their team pages.' }
      : {
        id: 'tera-declarations',
        title: 'Open Tera Captain declarations',
        status: declared >= s.teams.length && s.teams.length > 0 ? 'done' : 'todo',
        detail: s.tera.deadline ? count : `${count}. Set a deadline in league settings.`,
        deadline: s.tera.deadline,
        href: `/league/${s.league.id}/admin`,
      })
  }

  const discordHref = `/draft/${s.room}/discord`
  const d = s.discord
  if (d) steps.push(
    d.posted ? { id: 'discord-results', title: 'Post draft results to Discord', status: 'done', detail: 'Posted to Discord', href: discordHref }
    : !d.connected ? { id: 'discord-results', title: 'Connect Discord to post results', status: 'todo', detail: 'Add a channel webhook, then post every roster in one tap.', href: discordHref }
    : !d.enabled ? { id: 'discord-results', title: 'Post draft results to Discord', status: 'blocked', detail: 'Draft results posts are turned off in Discord settings.', href: discordHref }
    : { id: 'discord-results', title: 'Post draft results to Discord', status: 'todo', detail: 'One message per team roster, posted once.', action: 'post-discord' },
  )
  return steps
}

function coachSteps(s: LaunchpadSnapshot, teamId: string): LaunchpadStep[] {
  const steps: LaunchpadStep[] = []
  const mine = s.teams.find(t => t.id === teamId)
  steps.push({
    id: 'copy-roster',
    title: 'Copy my roster',
    status: s.copied ? 'done' : 'todo',
    detail: s.copied ? 'Copied. Paste it into the Showdown teambuilder.' : `Your ${mine?.picks ?? 0} Pokémon, species only. Full sets export from Build.`,
    action: 'copy-roster',
  })

  if (s.tera.enabled) {
    const declared = s.tera.declaredTeamIds.includes(teamId)
    const closed = !!s.tera.deadline && Date.parse(s.tera.deadline) <= s.now
    steps.push(!s.league
      ? { id: 'declare-captains', title: 'Declare Tera Captains', status: 'blocked', detail: s.leagueUnknown ? SEASON_UNKNOWN : 'Opens once the season is created.' }
      : declared
        ? { id: 'declare-captains', title: 'Declare Tera Captains', status: 'done', detail: 'Captains declared', href: `/league/${s.league.id}/team/${teamId}`, deadline: s.tera.deadline }
        : s.tera.replaceTeamIds?.includes(teamId)
        ? { id: 'declare-captains', title: 'Replace a Tera Captain', status: 'todo', detail: 'A captain left your team. Name a replacement on your team page.', href: `/league/${s.league.id}/team/${teamId}` }
        : closed
          ? { id: 'declare-captains', title: 'Declare Tera Captains', status: 'blocked', detail: 'Declarations are closed. Ask the commissioner.', href: `/league/${s.league.id}/team/${teamId}`, deadline: s.tera.deadline }
          : { id: 'declare-captains', title: 'Declare Tera Captains', status: 'todo', detail: 'Pick your captains on your team page.', href: `/league/${s.league.id}/team/${teamId}`, deadline: s.tera.deadline })
  }

  steps.push({
    id: 'build-team',
    title: 'Build my team',
    status: s.built ? 'done' : 'todo',
    detail: s.built ? 'Build saved on this device' : 'Sets, items and moves for your team.',
    href: prepHref(s, s.next?.kind === 'match' ? { opponent: s.next.opponentId, week: s.next.week, tab: 'build' } : { tab: 'build' }),
  })

  steps.push(s.next
    ? { id: 'prep-next', title: s.next.label, status: s.next.kind === 'finished' ? 'done' : 'todo', detail: s.next.detail, href: nextHref(s, s.next) }
    : {
      id: 'prep-next',
      title: s.league || s.leagueUnknown ? 'Prep your next match' : 'Prep Week 1',
      status: 'blocked',
      detail: s.leagueUnknown ? SEASON_UNKNOWN : s.league && !s.league.knockout && s.scheduleWeeks === null ? 'Checking the schedule…' : 'Your opponent shows once the schedule is made. Prep any opponent meanwhile.',
      href: prepHref(s),
    })
  return steps
}

/** The checklists this viewer sees: commissioner (host or league commissioner), coach (owns a team), both, or none (guests, spectators). */
export function launchpadSections(s: LaunchpadSnapshot): LaunchpadSection[] {
  const sections: LaunchpadSection[] = []
  const section = (role: LaunchpadSection['role'], title: string, steps: LaunchpadStep[]) =>
    sections.push({ role, title, steps, done: steps.filter(x => x.status === 'done').length })
  if (s.viewer.isHost || s.viewer.isCommissioner) section('commissioner', 'Commissioner checklist', commissionerSteps(s))
  if (s.viewer.teamId) section('coach', 'Coach checklist', coachSteps(s, s.viewer.teamId))
  return sections
}

/** Where the shared prep action leads: league prep for that match, or the standings when the season is over for this team. */
export function nextHref(s: Parameters<typeof prepHref>[0], next: PrepTarget | null): string {
  if (next?.kind === 'finished' && s.league) return `/league/${s.league.id}`
  return prepHref(s, next?.kind === 'match' ? { opponent: next.opponentId, week: next.week } : {})
}

/** The recap's links for a coach. They name the opponent, because prep otherwise opens on the one it last saved. */
export function recapSteps(room: string, league: LaunchpadSnapshot['league'], teamId: string, next: PrepTarget | null) {
  const to = { room, league, viewer: { teamId } }
  return {
    kind: 'room' as const,
    build: prepHref(to, next?.kind === 'match' ? { opponent: next.opponentId, week: next.week, tab: 'build' } : { tab: 'build' }),
    prep: nextHref(to, next),
    prepLabel: next?.label ?? 'Prep a matchup',
  }
}

/** The one roster warning a commissioner sees; null when every roster is full. */
export function shortRosters(teams: LaunchpadSnapshot['teams'], minRoster: number): string | null {
  const short = teams.filter(t => t.picks < minRoster)
  if (!short.length) return null
  return `${short.length} of ${plural(teams.length, 'roster')} short of ${minRoster}: ${short.map(t => `${t.name} (${t.picks})`).join(', ')}`
}

/** Species-only Showdown paste of a roster (one tap from the launchpad). Names are the picks' title-cased slugs. */
export function rosterPaste(teamName: string, pokemonNames: string[]): string {
  return `=== ${teamName} ===\n\n${pokemonNames.join('\n\n')}\n`
}
