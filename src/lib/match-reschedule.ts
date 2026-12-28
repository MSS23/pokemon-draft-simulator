/**
 * Two-sided match rescheduling (batch4 F3). A coach proposes up to 3 times, the
 * other coach accepts one, or the commissioner sets the time directly.
 *
 * State lives in matches.notes under `reschedule` (confirm_match_side merges
 * its own `submissions` key and keeps the rest). The reschedule_match RPC
 * (migration 20261227180000) is the authority; this module mirrors its rules
 * so the page shows only the actions that will succeed, and holds the tests.
 *
 * proposed -> accepted (other coach picks one time)
 *          -> superseded (either coach proposes again)
 *          -> set_by_commissioner (commissioner sets a time)
 */

export type ProposalStatus = 'proposed' | 'accepted' | 'superseded' | 'set_by_commissioner'

export interface RescheduleProposal {
  id: string
  byTeamId: string
  byUserId: string
  /** ISO instants, 1 to MAX_PROPOSED_TIMES. */
  times: string[]
  status: ProposalStatus
  acceptedTime?: string | null
  createdAt: string
  resolvedAt?: string | null
}

export interface RescheduleState {
  proposals: RescheduleProposal[]
}

export type RescheduleAction =
  | { kind: 'propose'; times: string[] }
  | { kind: 'accept'; proposalId: string; time: string }
  | { kind: 'set'; time: string | null }

export interface RescheduleContext {
  userId: string | null
  homeTeamId: string
  awayTeamId: string
  homeOwnerId: string | null
  awayOwnerId: string | null
  commissionerId: string | null
  matchStatus: string
  now: number
}

export type RescheduleResult =
  | { ok: true; state: RescheduleState; scheduledDate?: string | null }
  | { ok: false; error: string }

/** reschedule_match is not in the database yet (migration not applied): coaches cannot propose or accept. */
export class RescheduleUnavailableError extends Error {
  constructor() {
    super('Proposing times needs a database update that is not live yet. Ask the commissioner to set the time.')
    this.name = 'RescheduleUnavailableError'
  }
}

export const MAX_PROPOSED_TIMES = 3
/** Older proposals beyond this are dropped from the notes. */
export const MAX_KEPT_PROPOSALS = 10

export const RESCHEDULE_ERRORS = {
  signIn: 'Sign in to reschedule.',
  played: 'Only an unplayed match can be rescheduled.',
  notCoach: 'Only the two coaches can propose times.',
  count: `Propose 1 to ${MAX_PROPOSED_TIMES} times.`,
  past: 'Proposed times must be in the future.',
  notOpen: 'That proposal is no longer open.',
  own: 'You cannot accept your own proposal.',
  notOther: 'Only the other coach can accept.',
  notOffered: 'Pick one of the proposed times.',
  notCommissioner: 'Only the commissioner can set the time directly.',
} as const

const STATUSES: ProposalStatus[] = ['proposed', 'accepted', 'superseded', 'set_by_commissioner']

/** The reschedule state from parsed match notes; anything malformed is dropped. */
export function readReschedule(notes: Record<string, unknown> | null | undefined): RescheduleState {
  const raw = (notes?.reschedule as { proposals?: unknown } | undefined)?.proposals
  if (!Array.isArray(raw)) return { proposals: [] }
  const proposals = raw.flatMap((p): RescheduleProposal[] => {
    if (!p || typeof p !== 'object') return []
    const r = p as Record<string, unknown>
    const times = Array.isArray(r.times) ? r.times.filter((t): t is string => typeof t === 'string' && !Number.isNaN(Date.parse(t))) : []
    if (typeof r.id !== 'string' || typeof r.byTeamId !== 'string' || typeof r.byUserId !== 'string' || !times.length) return []
    if (!STATUSES.includes(r.status as ProposalStatus)) return []
    return [{
      id: r.id,
      byTeamId: r.byTeamId,
      byUserId: r.byUserId,
      times,
      status: r.status as ProposalStatus,
      acceptedTime: typeof r.acceptedTime === 'string' ? r.acceptedTime : null,
      createdAt: typeof r.createdAt === 'string' ? r.createdAt : '',
      resolvedAt: typeof r.resolvedAt === 'string' ? r.resolvedAt : null,
    }]
  })
  return { proposals }
}

/** The one proposal waiting for an answer, if any. */
export function openProposal(state: RescheduleState): RescheduleProposal | null {
  return [...state.proposals].reverse().find(p => p.status === 'proposed') ?? null
}

/** The viewer's team in this match (home first if they own both), and whether they are the commissioner. */
export function viewerRole(ctx: RescheduleContext): { teamId: string | null; commissioner: boolean } {
  const teamId = !ctx.userId ? null
    : ctx.userId === ctx.homeOwnerId ? ctx.homeTeamId
    : ctx.userId === ctx.awayOwnerId ? ctx.awayTeamId
    : null
  return { teamId, commissioner: !!ctx.userId && ctx.userId === ctx.commissionerId }
}

const sameInstant = (a: string, b: string) => Date.parse(a) === Date.parse(b)

/** Apply one action, or say why it is refused. `newId` and the clock come from the caller. */
export function applyReschedule(state: RescheduleState, action: RescheduleAction, ctx: RescheduleContext, newId: () => string): RescheduleResult {
  if (!ctx.userId) return { ok: false, error: RESCHEDULE_ERRORS.signIn }
  if (ctx.matchStatus !== 'scheduled' && ctx.matchStatus !== 'in_progress') return { ok: false, error: RESCHEDULE_ERRORS.played }
  const { teamId, commissioner } = viewerRole(ctx)
  const nowIso = new Date(ctx.now).toISOString()
  const resolveOpen = (status: ProposalStatus) => state.proposals.map(p => (p.status === 'proposed' ? { ...p, status, resolvedAt: nowIso } : p))

  if (action.kind === 'propose') {
    if (!teamId) return { ok: false, error: RESCHEDULE_ERRORS.notCoach }
    const times = [...new Set(action.times.map(t => Date.parse(t)).filter(t => !Number.isNaN(t)))]
    if (times.length < 1 || times.length > MAX_PROPOSED_TIMES || times.length !== action.times.length) return { ok: false, error: RESCHEDULE_ERRORS.count }
    if (times.some(t => t <= ctx.now)) return { ok: false, error: RESCHEDULE_ERRORS.past }
    const proposal: RescheduleProposal = {
      id: newId(), byTeamId: teamId, byUserId: ctx.userId, times: times.sort((a, b) => a - b).map(t => new Date(t).toISOString()),
      status: 'proposed', acceptedTime: null, createdAt: nowIso, resolvedAt: null,
    }
    return { ok: true, state: { proposals: [...resolveOpen('superseded'), proposal].slice(-MAX_KEPT_PROPOSALS) } }
  }

  if (action.kind === 'accept') {
    const open = openProposal(state)
    if (!open || open.id !== action.proposalId) return { ok: false, error: RESCHEDULE_ERRORS.notOpen }
    if (open.byUserId === ctx.userId) return { ok: false, error: RESCHEDULE_ERRORS.own }
    const otherOwner = open.byTeamId === ctx.homeTeamId ? ctx.awayOwnerId : ctx.homeOwnerId
    if (ctx.userId !== otherOwner) return { ok: false, error: RESCHEDULE_ERRORS.notOther }
    const time = open.times.find(t => sameInstant(t, action.time))
    if (!time) return { ok: false, error: RESCHEDULE_ERRORS.notOffered }
    return {
      ok: true,
      state: { proposals: state.proposals.map(p => (p.id === open.id ? { ...p, status: 'accepted', acceptedTime: time, resolvedAt: nowIso } : p)) },
      scheduledDate: time,
    }
  }

  if (!commissioner) return { ok: false, error: RESCHEDULE_ERRORS.notCommissioner }
  const time = action.time === null ? null : Number.isNaN(Date.parse(action.time)) ? undefined : new Date(action.time).toISOString()
  if (time === undefined) return { ok: false, error: RESCHEDULE_ERRORS.count }
  return { ok: true, state: { proposals: resolveOpen('set_by_commissioner') }, scheduledDate: time }
}

/** What the viewer may do right now: drives which controls the page shows. */
export function rescheduleOptions(state: RescheduleState, ctx: RescheduleContext): { canPropose: boolean; canAccept: boolean; canSet: boolean; waitingOnOther: boolean } {
  const unplayed = ctx.matchStatus === 'scheduled' || ctx.matchStatus === 'in_progress'
  const { teamId, commissioner } = viewerRole(ctx)
  const open = openProposal(state)
  const otherOwner = open ? (open.byTeamId === ctx.homeTeamId ? ctx.awayOwnerId : ctx.homeOwnerId) : null
  return {
    canPropose: unplayed && !!teamId,
    canAccept: unplayed && !!open && !!ctx.userId && open.byUserId !== ctx.userId && ctx.userId === otherOwner,
    canSet: unplayed && commissioner,
    waitingOnOther: unplayed && !!open && open.byUserId === ctx.userId,
  }
}
