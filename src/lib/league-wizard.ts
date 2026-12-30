/** "Start a league" wizard (/start-league): its choices, what is kept across a refresh, and the create request. Pure. */
import { DEFAULT_FORMAT, isFormatOffered } from '@/lib/formats'
import { BID_TIMER_PRESETS, PICK_TIMER_PRESETS } from '@/lib/draft-clock'
import { getPrepRules } from '@/lib/prep/format-rules'

/** A hidden format (HIDDEN_FORMAT_IDS) is never offered here either; its tile returns once its prices are fixed. */
export const WIZARD_FORMATS = [
  { id: DEFAULT_FORMAT, title: 'Pokémon Champions', text: 'Reg M-D doubles, level 50, Megas.' },
  { id: 'vgc-reg-h', title: 'VGC', text: 'Reg H doubles, Tera, no legendaries.' },
  { id: 'gen9-ou', title: 'Singles', text: 'Gen 9 OU singles, level 100, Tera.' },
].filter(f => isFormatOffered(f.id))
export const WIZARD_PLATFORMS = [
  { id: 'showdown', title: 'Pokémon Showdown', text: 'Replay links fill in results.' },
  { id: 'switch', title: 'Nintendo Switch', text: 'Tap in KOs, add a YouTube VOD.' },
] as const
export const WIZARD_DRAFT_TYPES = [
  { id: 'points', title: 'Snake', text: 'Take turns. Every Pokémon has a price.' },
  { id: 'auction', title: 'Auction', text: 'Nominate and bid from one budget.' },
] as const
const PICK_TIMERS = [{ value: 0, label: 'No limit' }, ...PICK_TIMER_PRESETS.filter(p => [60, 120, 300, 3600, 43200, 86400].includes(p.value))]
/** Timers on offer (seconds; 0 = no limit). An auction's timer is the bidding time of each lot, so only those the room can nominate with. */
export const wizardTimers = (draftType: WizardState['draftType']) => (draftType === 'auction' ? BID_TIMER_PRESETS : PICK_TIMERS)
/** Keeps a timer the draft type offers; any other becomes 1 minute. */
export const fitTimer = (timer: unknown, draftType: WizardState['draftType']): number =>
  wizardTimers(draftType).find(t => t.value === timer)?.value ?? 60
export const WIZARD_TEAMS = { min: 2, max: 16 } as const
/** Pokémon per team on offer; anything else in the bounds is typed. A snake draft needs 6. */
export const WIZARD_ROSTERS = [6, 8, 10, 12] as const
export const WIZARD_ROSTER = { min: 6, max: 15 } as const
export const WIZARD_BUDGET = { min: 10, max: 5000 } as const
export const WIZARD_NAME_MAX = 50

export type WizardStep = 1 | 2 | 3
export interface WizardState {
  step: WizardStep
  formatId: string
  platform: (typeof WIZARD_PLATFORMS)[number]['id']
  draftType: (typeof WIZARD_DRAFT_TYPES)[number]['id']
  teams: number
  /** Pokémon per team. null = the usual size for this format. */
  roster: number | null
  /** null = the suggested budget for this format and team count. */
  budget: number | null
  timer: number
  leagueName: string
  coachName: string
  teamName: string
  webhook: string
  /** Set once the room exists; the wizard then only shares it. */
  room: { code: string; draftId: string; /** Its Discord webhook is saved. */ discord?: true } | null
}

export const newWizard = (): WizardState => ({
  step: 1, formatId: DEFAULT_FORMAT, platform: 'showdown', draftType: 'points', teams: 8, roster: null, budget: null, timer: 60,
  leagueName: '', coachName: '', teamName: '', webhook: '', room: null,
})

const oneOf = <T extends string>(value: unknown, options: readonly { id: T }[], fallback: T): T =>
  options.find(o => o.id === value)?.id ?? fallback
const within = (value: unknown, { min, max }: { min: number; max: number }) => Number.isInteger(value) && (value as number) >= min && (value as number) <= max
const text = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : '')

/** Saved state (JSON), field by field: anything missing or out of range takes its default. */
export function readWizard(json: string | null): WizardState {
  const base = newWizard()
  let raw: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(json ?? 'null')
    if (!parsed || typeof parsed !== 'object') return base
    raw = parsed as Record<string, unknown>
  } catch {
    return base
  }
  const draftType = oneOf(raw.draftType, WIZARD_DRAFT_TYPES, base.draftType)
  const room = raw.room as { code?: unknown; draftId?: unknown; discord?: unknown } | null | undefined
  return {
    step: raw.step === 2 || raw.step === 3 ? raw.step : 1,
    formatId: oneOf<string>(raw.formatId, WIZARD_FORMATS, base.formatId),
    platform: oneOf(raw.platform, WIZARD_PLATFORMS, base.platform),
    draftType,
    teams: within(raw.teams, WIZARD_TEAMS) ? raw.teams as number : base.teams,
    roster: within(raw.roster, WIZARD_ROSTER) ? raw.roster as number : null,
    budget: within(raw.budget, { min: 0, max: 99999 }) ? raw.budget as number : null,
    timer: fitTimer(raw.timer, draftType),
    leagueName: text(raw.leagueName, WIZARD_NAME_MAX),
    coachName: text(raw.coachName, WIZARD_NAME_MAX),
    teamName: text(raw.teamName, WIZARD_NAME_MAX),
    webhook: text(raw.webhook, 300),
    room: typeof room?.code === 'string' && /^[A-Z0-9]{6}$/.test(room.code) && typeof room.draftId === 'string' ? { code: room.code, draftId: room.draftId, ...(room.discord === true && { discord: true }) } : null,
  }
}

/** Picks per team: the host's choice, else 8 in doubles and 10 in singles, as the format pages suggest. */
export const wizardRoster = ({ formatId, roster }: Pick<WizardState, 'formatId' | 'roster'>): number =>
  roster ?? (getPrepRules(formatId).doubles ? 8 : 10)

/** Body for POST /api/draft/create. The room is private: people join by the invite link. */
export function wizardRequest(s: WizardState, budget: number) {
  const coach = s.coachName.trim()
  return {
    name: s.leagueName.trim() || `${coach}'s League`,
    hostName: coach,
    teamName: s.teamName.trim(),
    isPublic: false,
    settings: {
      maxTeams: s.teams,
      draftType: s.draftType,
      timeLimit: s.timer,
      pokemonPerTeam: wizardRoster(s),
      budgetPerTeam: budget,
      formatId: s.formatId,
      scoringSystem: 'budget',
      createLeague: true,
      // One round robin.
      leagueWeeks: s.teams % 2 === 0 ? s.teams - 1 : s.teams,
      matchPlatform: s.platform,
    },
  }
}
